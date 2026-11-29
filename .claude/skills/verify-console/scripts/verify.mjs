#!/usr/bin/env node
// verify-console: 실제 control-plane(리포 bin, --console-dir) + 가짜 엔진 에이전트로 Cycle 을 채우고, 헤드리스 Chrome 으로 Console 화면(목록·Cycle·케이스·탐색·플릿·Issue·안정성)을 연다.
// 화면마다 렌더된 DOM 에 기대 문구가 있는지 보고, 스크린샷을 .e2e/verify-console/ 에, 판정을 .scratch/console/evidence/verify-console-latest.json 에 남긴다.
//   node .claude/skills/verify-console/scripts/verify.mjs [--no-build]
// Chrome: CHROME 환경변수, 없으면 macOS 기본 경로. 없으면 건너뛴다(종료 코드 3).
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(chrome)) { console.log(`건너뜀: Chrome 이 없음(${chrome}) — CHROME 환경변수로 지정`); process.exit(3); }
const shots = path.join(repo, '.e2e', 'verify-console');
const evidence = path.join(repo, '.scratch', 'console', 'evidence', 'verify-console-latest.json');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(path.dirname(evidence), { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-console-'));

if (!process.argv.includes('--no-build')) {
  const b = spawnSync('pnpm', ['--filter', '@sinclair/console', 'build'], { cwd: repo, encoding: 'utf8' });
  if (b.status !== 0) { console.error(b.stdout, b.stderr); process.exit(1); }
}

// 1) control-plane. 노드 TTL(= lease TTL)을 줄여 끊긴 노드(verify-gone)를 몇 초 안에 만든다
const NODE_TTL_MS = 8000;
const fakeDevice = { id: 'FAKE00001234', platform: 'android', model: 'FakeEngine', osVersion: '0', connection: 'device', helper: 'ready', locked: false };
const cp = spawn(process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory', '--lease-ttl-ms', String(NODE_TTL_MS), '--console-dir', path.join(repo, 'apps/console/dist')], { stdio: ['ignore', 'pipe', 'pipe'] });
let cpOut = '';
cp.stdout.on('data', (d) => { cpOut += d; }); cp.stderr.on('data', (d) => { cpOut += d; });
const results = [];
// Chrome 을 execFileSync 로 부르는 동안 이 프로세스의 이벤트 루프가 멈춰, 서버가 닫은 유휴 keep-alive 소켓의 FIN 을 못 본 채 다음 요청이 그 소켓에 실린다(ECONNRESET).
// 그 경우 요청은 서버에 닿지 않았으므로 한 번 다시 보낸다
const http = (url, init) => fetch(url, init).catch((err) => (err?.cause?.code === 'ECONNRESET' ? fetch(url, init) : Promise.reject(err)));
try {
  // 기동 대기도 try 안: 실패해도 아래 finally 가 서버·임시 디렉터리를 정리한다. 일찍 죽으면 30초를 기다리지 않는다
  const port = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`control-plane READY 대기 초과: ${cpOut}`)), 30_000);
    cp.on('exit', (code) => { clearTimeout(t); reject(new Error(`control-plane 이 READY 전에 종료(code ${code}): ${cpOut}`)); });
    const check = () => { const m = /READY .*port=(\d+)/.exec(cpOut); if (m) { clearTimeout(t); resolve(Number(m[1])); } };
    cp.stdout.on('data', check);
  });
  const base = `http://127.0.0.1:${port}`;
  // 2) Cycle + 가짜 에이전트 run(통과 1·실패 1) + 노드 보고
  const cycleId = `verify-${Date.now()}`;
  const goneAt = Date.now();
  await fetch(`${base}/fleet/nodes/verify-gone`, { method: 'PUT', body: JSON.stringify({ devices: [] }) }); // 곧 끊길 노드
  await fetch(`${base}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId, build: 'verify-1.0', targets: ['android'] }) });
  // 탐색 Run 은 끝난 Cycle 에 등록되지 않으므로 테스트 Run 보다 먼저(탐색 Run 은 Cycle 상태에 들지 않아 에이전트 run 이 끝나면 Cycle 도 끝난다)
  const exploreRunId = `${cycleId}-explore`;
  const exploreGoal = '처음 쓰는 사용자처럼 설정을 둘러본다. 결제 전에 멈춘다';
  const exploreReg = await http(`${base}/cycles/${cycleId}/runs`, { method: 'POST', body: JSON.stringify({ targetId: 'android', runId: exploreRunId, kind: 'explore', explore: { goal: exploreGoal, budget: { maxTurns: 10, timeoutMs: 60_000 } } }) });
  if (!exploreReg.ok) throw new Error(`탐색 Run 등록 ${exploreReg.status}: ${await exploreReg.text()}`);
  const agent = spawnSync(process.execPath, [path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs'), 'run', '--control-plane', base, '--cycle', cycleId, '--target', 'android', '--tests', path.join(repo, 'apps/runner-agent/test/fixtures'), '--engine', 'fake', '--timeout', '300', '--spool', path.join(tmp, 'spool'), '--agent', 'verify-node'], { encoding: 'utf8' });
  if (agent.status !== 1) throw new Error(`에이전트 종료 코드 ${agent.status}(실패 1개라 1 이어야 함): ${agent.stdout}${agent.stderr}`);
  await new Promise((r) => setTimeout(r, Math.max(0, goneAt + NODE_TTL_MS + 200 - Date.now()))); // verify-gone 이 끊길 때까지
  const reportNode = () => http(`${base}/fleet/nodes/verify-node`, { method: 'PUT', body: JSON.stringify({ devices: [fakeDevice] }) });
  await reportNode();
  const view = await (await fetch(`${base}/cycles/${cycleId}`)).json();
  const failing = Object.keys(view.matrix).find((t) => view.matrix[t].android?.verdict === 'failed');
  if (!failing) throw new Error(`실패 케이스가 매트릭스에 없음: ${JSON.stringify(view.matrix)}`);
  const testRunId = view.runs.find((r) => r.kind !== 'explore').runId;
  // 에이전트가 실패 스냅샷을 올렸다(기본 켜짐): 스크린샷 바이트를 서버가 준다
  const runView = await (await fetch(`${base}/runs/${testRunId}`)).json();
  // 트레이스(console-trace 04): 에이전트 기본 --trace on-failure 라 실패한 시도의 trace.json·스텝 화면이 올라와 있다
  const failedAttempt = runView.attempts.find((a) => a.result === 'failed');
  const traceKey = `${failedAttempt?.attemptId}.trace.json`;
  const traceRes = await fetch(`${base}/artifacts/${testRunId}/${traceKey}`);
  const traceShots = (failedAttempt?.artifacts ?? []).filter((a) => a.kind === 'trace' && a.key.endsWith('.png')).length;
  results.push({ page: 'trace-upload', path: '/artifacts/<run>/<attempt>.trace.json', ok: traceRes.status === 200 && traceShots > 0, checks: [{ text: '실패한 시도의 trace.json 업로드', found: traceRes.status === 200 }, { text: `스텝 화면 ${traceShots}개 신고`, found: traceShots > 0 }] });
  const shotKey = runView.attempts.flatMap((a) => a.artifacts).find((a) => a.kind === 'screenshot')?.key;
  const shotRes = shotKey ? await fetch(`${base}/artifacts/${testRunId}/${shotKey}`) : undefined;
  results.push({ page: 'artifact', path: '/artifacts/<run>/<key>', ok: shotRes?.status === 200 && shotRes.headers.get('content-type') === 'image/png', checks: [{ text: 'screenshot 업로드·서빙', found: shotRes?.status === 200 }] });

  // 탐색 Run(spec 0003 티켓 07): 등록 → 탐색 이벤트(발견 issue·warning, 끝 평가) → 발견의 근거 업로드. 모델 없이 Console 표면만 보므로 이벤트를 직접 보낸다
  // (탐색 실행 경로는 runner-agent 테스트와 버그 배시 실기 종단이 본다). 기기 id 는 원시 시리얼 모양으로 두고 화면에 없는지 본다
  const ev = (i, e) => ({ schema: 1, eventId: `${exploreRunId}-${i}`, runId: exploreRunId, at: new Date(Date.now() + i).toISOString(), ...e });
  const issueFinding = { findingId: 'f1', kind: 'issue', severity: 'high', summary: '밝기 값이 155189248 로 보인다', expected: '0~100 사이 값', steps: ['scroll list down', 'tap button "디스플레이"'], screen: 'com.android.settings', artifacts: [{ kind: 'screenshot', key: 'f1.screenshot.png' }, { kind: 'screen-tree', key: 'f1.screen-tree.json' }] };
  const ingest = await http(`${base}/ingest`, { method: 'POST', body: JSON.stringify([
    ev(0, { type: 'run.started', cycleId, targetId: 'android', kind: 'explore', deviceId: 'EXPLORE0005678', agentId: 'verify-node' }),
    ev(1, { type: 'finding.recorded', finding: issueFinding }),
    ev(2, { type: 'finding.recorded', finding: { findingId: 'f2', kind: 'warning', severity: 'low', summary: '버튼 문구가 잘림', expected: '"저장" 이 다 보인다', steps: ['tap button "디스플레이"'] } }),
    ev(3, { type: 'explore.finished', endedBy: 'budget-turns', assessment: '디스플레이·소리를 덮음, 계정은 못 봄', usage: { inputTokens: 12345, outputTokens: 678 }, actions: ['scroll list down', 'tap button "디스플레이"', 'back'] }),
    ev(4, { type: 'run.finished', state: 'finished' }),
  ]) });
  const png = shotKey ? new Uint8Array(await (await http(`${base}/artifacts/${testRunId}/${shotKey}`)).arrayBuffer()) : new Uint8Array();
  const upShot = await http(`${base}/artifacts/${exploreRunId}/f1.screenshot.png`, { method: 'PUT', body: png });
  const upTree = await http(`${base}/artifacts/${exploreRunId}/f1.screen-tree.json`, { method: 'PUT', body: JSON.stringify({ role: 'root' }) });
  const upUndeclared = await http(`${base}/artifacts/${exploreRunId}/other.png`, { method: 'PUT', body: png });
  const exploreChecks = [{ text: '탐색 이벤트 Ingest 200', found: ingest.status === 200 }, { text: '발견 근거 업로드(스크린샷·트리)', found: upShot.ok && upTree.ok }, { text: '신고 안 된 키 거부', found: !upUndeclared.ok }];
  results.push({ page: 'explore-ingest', path: 'POST /ingest + PUT /artifacts/<explore>/<key>', ok: exploreChecks.every((c) => c.found), checks: exploreChecks });

  const issueId = (await (await http(`${base}/issues`)).json())[0]?.id;
  if (!issueId) throw new Error('Issue 가 없음(실패 1개가 묶여야 함)');
  // 3) 화면들: 렌더된 DOM(가상 시간 예산 동안 fetch·렌더가 끝난다)과 스크린샷
  const pages = [
    { name: 'cycles', path: '/console/', expect: ['verify-1.0', '끝남'] },
    // 셀 클래스로 판정한다(머리말·범례의 '실패'·'통과' 글자는 매트릭스가 비어도 늘 있다)
    { name: 'cycle', path: `/console/cycles/${cycleId}`, expect: ['class="cell cell-failed"><a', 'class="cell cell-passed"><a', 'verify-node', '…fake', 'aria-label="탐색"', `href="/console/cycles/${cycleId}/explores/${encodeURIComponent(exploreRunId)}"`, exploreGoal, '턴 예산 다 씀', 'explore-issues has-issues', '계정은 못 봄', '…5678'], absent: ['EXPLORE0005678'] },
    // 탐색 상세: issue 먼저, 재현 단계·기대·근거(그림·트리 링크)·평가·사용량
    { name: 'explore', path: `/console/cycles/${cycleId}/explores/${encodeURIComponent(exploreRunId)}`, expect: [exploreGoal, 'aria-label="발견 f1"', '밝기 값이 155189248 로 보인다', '0~100 사이 값', '<code>scroll list down</code>', 'alt="발견 f1 의 화면"', 'f1.screen-tree.json</a>', '계정은 못 봄', '12,345', '…5678', '실행한 액션 3개'], absent: ['EXPLORE0005678'] },
    { name: 'case', path: `/console/cycles/${cycleId}/cases/${encodeURIComponent(failing)}/android`, expect: ['시도 1', 'not-found', 'locator', '→ 실패', '이 테스트의 이력', 'alt="시도 1 의 마지막 화면"', '.screen-tree.json</a>', 'href="/console/issues#', '같은 원인의 Issue', '>Studio 에서 열기</button>', `href="/console/runs/${testRunId}/attempts/${failedAttempt?.attemptId}/trace"`, '트레이스 보기'], absent: ['.trace.json'] },
    // 트레이스 화면(console-trace 03): 타임라인·실패 스텝이 골라져 그 뒤 화면·사유
    { name: 'trace', path: `/console/runs/${testRunId}/attempts/${failedAttempt?.attemptId}/trace`, expect: ['aria-label="타임라인"', 'aria-pressed="true"', 'step-failed', '뒤 화면', 'class="error"', failing] },
    // 원시 시리얼은 화면에 없다. 끊긴 노드에만 지우기 버튼(온라인 노드는 바로 앞에 다시 보고해 TTL 안에 둔다)
    { name: 'fleet', path: '/console/fleet', before: reportNode, expect: ['verify-node', '온라인', '…1234', '쓸 수 있음', 'verify-gone', '끊김', '>지우기</button>'], absent: ['FAKE00001234'] },
    // 케이스 상세의 링크처럼 #<id> 로 열면 그 행이 강조된다
    { name: 'issues', path: `/console/issues#${issueId}`, expect: ['not-found', failing, 'aria-label="분류"', '미분류', `id="issue-${issueId}" class="issue-target"`] },
    { name: 'tests', path: '/console/tests', expect: [failing, 'spark cell-failed', 'spark cell-passed'] },
  ];
  for (const p of pages) {
    await p.before?.();
    const url = `${base}${p.path}`;
    const common = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(tmp, `chrome-${p.name}`)}`, '--virtual-time-budget=8000', '--window-size=1280,900'];
    const dom = execFileSync(chrome, [...common, '--dump-dom', url], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const shot = path.join(shots, `${p.name}.png`);
    execFileSync(chrome, [...common, `--screenshot=${shot}`, url], { timeout: 60_000, stdio: 'ignore' });
    const checks = [...p.expect.map((text) => ({ text, found: dom.includes(text) })), ...(p.absent ?? []).map((text) => ({ text: `없음: ${text}`, found: !dom.includes(text) }))];
    const error = /role="alert"[^>]*>([^<]*)/.exec(dom)?.[1];
    results.push({ page: p.name, path: p.path.replaceAll(cycleId, '<cycle>').replace(issueId, '<issue>').replaceAll(testRunId, '<run>').replace(String(failedAttempt?.attemptId), '<attempt>'), ok: checks.every((c) => c.found) && !error, checks, ...(error ? { error } : {}), screenshot: path.relative(repo, shot), screenshotBytes: fs.statSync(shot).size });
  }
  // 4) 지우기 버튼이 부르는 API: 끊긴 노드는 204 로 지워져 플릿에서 빠지고, 온라인 노드는 409
  await reportNode();
  const delOnline = await http(`${base}/fleet/nodes/verify-node`, { method: 'DELETE' });
  const delGone = await http(`${base}/fleet/nodes/verify-gone`, { method: 'DELETE' });
  const after = (await (await fetch(`${base}/fleet`)).json()).nodes.map((n) => n.agentId);
  const delChecks = [{ text: '온라인 노드 DELETE 409', found: delOnline.status === 409 }, { text: '끊긴 노드 DELETE 204', found: delGone.status === 204 }, { text: '지운 뒤 플릿에 verify-node 만', found: JSON.stringify(after) === '["verify-node"]' }];
  results.push({ page: 'fleet-delete', path: 'DELETE /fleet/nodes/:agentId', ok: delChecks.every((c) => c.found), checks: delChecks });
} finally {
  cp.kill('SIGTERM');
  fs.rmSync(tmp, { recursive: true, force: true });
}
const ok = results.length === 12 && results.every((r) => r.ok);
fs.writeFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), ok, chrome: path.basename(chrome), pages: results }, null, 2) + '\n');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.page} ${r.checks.map((c) => `${c.found ? '✓' : '✗'}${c.text}`).join(' ')}${r.error ? ` 오류: ${r.error}` : ''}`);
console.log(ok ? 'verify-console: PASS' : 'verify-console: FAIL', `→ ${path.relative(repo, evidence)}`);
process.exit(ok ? 0 : 1);
