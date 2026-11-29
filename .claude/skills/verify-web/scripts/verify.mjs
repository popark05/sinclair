#!/usr/bin/env node
// verify-web(spec 0004 티켓 07): 실제 control-plane(리포 bin, Console 서빙) + 실제 데몬(bin, --engine web, 브라우저 슬롯·워커) + Chromium 으로
// 샘플 웹 상점 Cycle 을 끝까지 돌리고, 같은 Cycle 을 다시 돌려 자연어 act 가 녹화 재생(모델 0회)인지, 결함판 Cycle 이 결함으로 실패하는지,
// Console(매트릭스·케이스 상세·플릿)이 웹 열·브라우저 슬롯을 그리는지 본다.
//   set -a; . ~/.config/sinclair/env; set +a      # 모델 키(없으면 자연어 테스트·재생 확인을 건너뛴다)
//   node .claude/skills/verify-web/scripts/verify.mjs [--no-build] [--no-model]
// 판정 .scratch/web-engine/evidence/verify-web-latest.json, 스크린샷 .e2e/verify-web/ (git-ignore). 화면 글자는 샘플 상점의 것뿐.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(chrome)) { console.log(`건너뜀: Chrome 이 없음(${chrome}) — CHROME 환경변수로 지정`); process.exit(3); }
const useModel = !process.argv.includes('--no-model') && !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const shots = path.join(repo, '.e2e', 'verify-web');
const evidence = path.join(repo, '.scratch', 'web-engine', 'evidence', 'verify-web-latest.json');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(path.dirname(evidence), { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-web-'));
const AGENT = path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs');
const sample = path.join(repo, 'samples/web-shop');

if (!process.argv.includes('--no-build')) {
  const b = spawnSync('pnpm', ['--filter', '@sinclair/console', 'build'], { cwd: repo, encoding: 'utf8' });
  if (b.status !== 0) { console.error(b.stdout, b.stderr); process.exit(1); }
}

// 스위트: 정답 테스트(결정적 7개) + (모델이 있으면) 자연어 테스트 1개. 결함판 Cycle 은 정답 테스트만
const suite = path.join(tmp, 'suite');
const answerOnly = path.join(tmp, 'answer');
fs.mkdirSync(suite); fs.mkdirSync(answerOnly);
fs.copyFileSync(path.join(sample, 'tests/answer-key.sinclair.ts'), path.join(suite, 'answer-key.sinclair.ts'));
fs.copyFileSync(path.join(sample, 'tests/answer-key.sinclair.ts'), path.join(answerOnly, 'answer-key.sinclair.ts'));
if (useModel) fs.copyFileSync(path.join(sample, 'tests-agent/shop-agent.sinclair.ts'), path.join(suite, 'shop-agent.sinclair.ts'));

/** READY 줄을 기다리는 자식 프로세스 */
function launch(name, cmd, args, ready) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const value = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${name} READY 대기 초과: ${out.slice(-1000)}`)), 30_000);
    child.on('exit', (code) => { clearTimeout(t); reject(new Error(`${name} 이 READY 전에 종료(code ${code}): ${out.slice(-1000)}`)); });
    child.stdout.on('data', () => { const m = ready.exec(out); if (m) { clearTimeout(t); resolve(m[1]); } });
  });
  return { child, value, out: () => out };
}

const procs = [];
const results = [];
const check = (name, checks, extra = {}) => results.push({ name, ok: checks.every((c) => c.found), checks, ...extra });
// Chrome 을 동기로 부르는 동안 유휴 keep-alive 소켓이 닫히면 다음 요청이 ECONNRESET 난다(verify-console 과 같은 이유) — 한 번 다시 보낸다
const http = (url, init) => fetch(url, init).catch((err) => (err?.cause?.code === 'ECONNRESET' ? fetch(url, init) : Promise.reject(err)));
const until = async (cond, limitMs) => { const t = Date.now(); while (Date.now() - t < limitMs) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 1000)); } return false; };
let browserLine = '';
try {
  const shop = launch('상점', process.execPath, ['--experimental-transform-types', '--no-warnings', path.join(sample, 'scripts/serve.ts'), '--port', '0'], /READY (\S+)/);
  const cp = launch('control-plane', process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory', '--console-dir', path.join(repo, 'apps/console/dist')], /READY .*port=(\d+)/);
  procs.push(shop.child, cp.child);
  const shopUrl = await shop.value;
  const base = `http://127.0.0.1:${await cp.value}`;
  const post = (p, body) => http(`${base}${p}`, { method: 'POST', body: JSON.stringify(body) });
  const view = async (id) => (await http(`${base}/cycles/${id}`)).json();
  const target = [{ id: 'chromium', platform: 'web' }];

  // 1) 데몬: 브라우저 슬롯 2개를 Fleet 에 보고하고 웹 조건 타깃 Run 을 워커에서 돌린다(시작 URL 은 수정판)
  const daemon = launch('데몬', process.execPath, [AGENT, 'daemon', '--control-plane', base, '--engine', 'web', '--app', `${shopUrl}/fixed/`, '--tests', suite, '--cache', 'read-write', '--agent', 'verify-web', '--spool', path.join(tmp, 'spool-d'), '--poll', '500'], /(fleet 보고: 기기 \d+대)/);
  procs.push(daemon.child);
  await daemon.value;
  const stamp = Date.now();
  const runCycle = async (cycleId) => {
    await post('/cycles', { cycleId, build: 'web-shop-fixed', targets: target, suite: { tests: suite } });
    await post(`/cycles/${cycleId}/runs`, { targetId: 'chromium' });
    await until(async () => (await view(cycleId)).state === 'finished', 240_000);
    const v = await view(cycleId);
    const run = await (await http(`${base}/runs/${v.runs[0].runId}`)).json();
    return { v, run };
  };
  const first = await runCycle(`web-1-${stamp}`);
  const second = await runCycle(`web-2-${stamp}`);
  const actOf = (r) => r.attempts.filter((a) => a.testId.includes('자연어')).at(-1)?.steps.find((s) => s.kind === 'act');
  const cells = (v) => Object.values(v.matrix).map((c) => c.chromium?.verdict);
  const expected = useModel ? 8 : 7;
  check('cycle-1', [
    { text: `verified, 케이스 ${expected}개 통과`, found: first.v.verdict === 'verified' && cells(first.v).length === expected && cells(first.v).every((x) => x === 'passed') },
    { text: '기기 lease 가 브라우저 슬롯', found: first.v.runs[0].lease?.deviceId === 'verify-web:web-chromium-1' },
    ...(useModel ? [{ text: '자연어 act 는 live(모델 호출)', found: actOf(first.run)?.cache === 'live' && actOf(first.run).modelCalls > 0 }] : []),
  ], { act: actOf(first.run) && { cache: actOf(first.run).cache, modelCalls: actOf(first.run).modelCalls } });
  check('cycle-2-replay', [
    { text: 'verified', found: second.v.verdict === 'verified' && cells(second.v).every((x) => x === 'passed') },
    ...(useModel ? [{ text: '자연어 act 재생 모델 0회', found: actOf(second.run)?.cache === 'replayed' && actOf(second.run).modelCalls === 0 }] : []),
  ], { act: actOf(second.run) && { cache: actOf(second.run).cache, modelCalls: actOf(second.run).modelCalls } });

  // 2) 결함판: 같은 노드에서 run 하나로(시작 URL 이 노드 설정이라 데몬 대신 run 명령) — W1~W5 실패, 대조 통과
  const defectsId = `web-defects-${stamp}`;
  await post('/cycles', { cycleId: defectsId, build: 'web-shop-defects', targets: target });
  const d = spawnSync(process.execPath, [AGENT, 'run', '--control-plane', base, '--cycle', defectsId, '--target', 'chromium', '--tests', answerOnly, '--engine', 'web', '--app', `${shopUrl}/defects/`, '--cache', 'off', '--spool', path.join(tmp, 'spool-r'), '--agent', 'verify-web-run'], { encoding: 'utf8' });
  browserLine = /브라우저 ([^,\n]+)/.exec(d.stdout)?.[1] ?? '';
  const dv = await view(defectsId);
  const wrong = Object.entries(dv.matrix).filter(([t, c]) => c.chromium?.verdict !== (/(^|> )W\d /.test(t) ? 'failed' : 'passed')).map(([t, c]) => `${t}: ${c.chromium?.verdict}`);
  check('cycle-defects', [{ text: 'W1~W5 실패·대조 2개 통과(exit 1)', found: d.status === 1 && Object.keys(dv.matrix).length === 7 && wrong.length === 0 }], wrong.length ? { wrong, agent: d.stdout.split('\n').filter((l) => /결과|failed:|blocked:|오류/.test(l)).map((l) => l.slice(0, 240)) } : {});
  const w1 = Object.keys(dv.matrix).find((t) => / > W1 /.test(t) || t.startsWith('W1 '));

  // 3) Console: 웹 열 매트릭스·결함 케이스 상세(실제 값)·플릿의 브라우저 슬롯(데몬이 아직 보고 중)
  const pages = [
    { name: 'cycle', path: `/console/cycles/${second.v.cycleId}`, expect: ['chromium', 'class="cell cell-passed"><a', 'verify-web'], absent: ['class="cell cell-failed"><a'] },
    { name: 'cycle-defects', path: `/console/cycles/${defectsId}`, expect: ['chromium', 'class="cell cell-failed"><a', 'class="cell cell-passed"><a'] },
    { name: 'case-defect', path: `/console/cycles/${defectsId}/cases/${encodeURIComponent(w1 ?? '')}/chromium`, expect: ['시도 1', '결재하기', '→ 실패'] },
    { name: 'fleet', path: '/console/fleet', expect: ['verify-web', '온라인', '브라우저 1', '브라우저 2', 'Chromium', 'Web '] },
  ];
  for (const p of pages) {
    const url = `${base}${p.path}`;
    const common = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(tmp, `chrome-${p.name}`)}`, '--virtual-time-budget=8000', '--window-size=1280,900'];
    const dom = execFileSync(chrome, [...common, '--dump-dom', url], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const shot = path.join(shots, `${p.name}.png`);
    execFileSync(chrome, [...common, `--screenshot=${shot}`, url], { timeout: 60_000, stdio: 'ignore' });
    const checks = [...p.expect.map((text) => ({ text, found: dom.includes(text) })), ...(p.absent ?? []).map((text) => ({ text: `없음: ${text}`, found: !dom.includes(text) }))];
    const error = /role="alert"[^>]*>([^<]*)/.exec(dom)?.[1];
    if (error) checks.push({ text: `불러오기 오류 없음(${error})`, found: false });
    check(`console-${p.name}`, checks, { path: p.path.replaceAll(String(stamp), '<t>'), screenshot: path.relative(repo, shot) });
  }

  // 4) 데몬 종료: 신호 하나로 깔끔히(워커 남지 않음)
  daemon.child.kill('SIGTERM');
  const exited = await new Promise((r) => { const t = setTimeout(() => r(false), 20_000); daemon.child.on('exit', () => { clearTimeout(t); r(true); }); });
  check('daemon-stop', [{ text: 'SIGTERM 뒤 "데몬 종료"', found: exited && /데몬 종료/.test(daemon.out()) }]);
} catch (err) {
  results.push({ name: 'error', ok: false, checks: [{ text: err instanceof Error ? err.message : String(err), found: false }] });
} finally {
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(tmp, { recursive: true, force: true });
}
const ok = results.length === 8 && results.every((r) => r.ok);
fs.writeFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), ok, browser: browserLine, model: useModel ? (process.env.SINCLAIR_AGENT_MODEL ?? 'claude-sonnet-5-5(기본)') : '건너뜀(키 없음 또는 --no-model)', results }, null, 2) + '\n');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.checks.map((c) => `${c.found ? '✓' : '✗'}${c.text}`).join(' ')}`);
console.log(ok ? 'verify-web: PASS' : 'verify-web: FAIL', `(모델 ${useModel ? '사용' : '건너뜀'}) → ${path.relative(repo, evidence)}`);
process.exit(ok ? 0 : 1);
