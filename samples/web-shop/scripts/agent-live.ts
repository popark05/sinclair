// 실제 모델 확인(spec 0004 티켓 05): 같은 control-plane(공유 녹화 캐시)에 두 번 돌려 두 번째 act 가 녹화 재생(모델 0회)인지,
// 그리고 결함판 탐색 Run 이 발견을 남기는지 본다. 모델 키는 환경에서(ANTHROPIC_API_KEY — 출력하지 않는다).
//   set -a; . ~/.config/sinclair/env; set +a
//   node --experimental-transform-types samples/web-shop/scripts/agent-live.ts [--skip-explore | --explore-only]
// 결과는 samples/web-shop/evidence/agent-live.json (화면 글자는 샘플 상점의 것뿐)
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveShop } from './serve.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.resolve(here, '..');
const repo = path.resolve(sample, '../..');
const agentBin = path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs');
if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) { console.error('모델 키가 없음: ~/.config/sinclair/env 를 불러온 셸에서 돌린다'); process.exit(3); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-shop-live-'));
const shop = await serveShop();
const cp = spawn(process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory'], { stdio: ['ignore', 'pipe', 'pipe'] });
let cpOut = '';
cp.stdout.on('data', (d) => { cpOut += d; });
const agent = (args: string[]): Promise<{ code: number | null; out: string }> => new Promise((resolve) => {
  let out = '';
  const c = spawn(process.execPath, [agentBin, ...args, '--engine', 'web', '--spool', path.join(tmp, 'spool'), '--agent', 'web-live']);
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('close', (code) => resolve({ code, out }));
});
type Step = { kind: string; instruction?: string; cache?: string; modelCalls: number };
let code = 1;
try {
  const port = await new Promise<number>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('control-plane READY 대기 초과')), 30_000);
    cp.stdout.on('data', () => { const m = /READY .*port=(\d+)/.exec(cpOut); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
  });
  const base = `http://127.0.0.1:${port}`;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: 'POST', body: JSON.stringify(body) });
  const rounds: Array<{ round: number; exit: number | null; verdict: string; steps: Step[]; seconds: number }> = [];
  for (const round of process.argv.includes('--explore-only') ? [] : [1, 2]) {
    const cycleId = `agent-${round}`;
    await post('/cycles', { cycleId, build: 'web-shop-fixed', targets: [{ id: 'chromium', platform: 'web' }] });
    const t = Date.now();
    const r = await agent(['run', '--control-plane', base, '--cycle', cycleId, '--target', 'chromium', '--tests', path.join(sample, 'tests-agent'), '--app', `${shop.url}/fixed/`, '--cache', 'read-write', '--upload-artifacts', 'off']);
    const view = await (await fetch(`${base}/cycles/${cycleId}`)).json() as { verdict: string; runs: Array<{ runId: string }> };
    const run = await (await fetch(`${base}/runs/${view.runs[0]!.runId}`)).json() as { attempts: Array<{ steps: Step[] }> };
    const steps = run.attempts.at(-1)?.steps.map((s) => ({ kind: s.kind, instruction: s.instruction?.slice(0, 80), cache: s.cache, modelCalls: s.modelCalls })) ?? [];
    rounds.push({ round, exit: r.code, verdict: view.verdict, steps, seconds: Math.round((Date.now() - t) / 1000) });
    console.log(`실행 ${round}: exit ${r.code}, ${view.verdict}, ${Math.round((Date.now() - t) / 1000)}초`);
    for (const s of steps) console.log(`  ${s.kind} cache=${s.cache ?? '-'} 모델 ${s.modelCalls} ${s.instruction ?? ''}`);
    if (r.code !== 0) console.log(r.out.slice(-2000));
  }
  const act2 = rounds[1]?.steps.find((s) => s.kind === 'act');
  const replayOk = process.argv.includes('--explore-only') || (rounds.every((r) => r.verdict === 'verified') && act2?.cache === 'replayed' && act2.modelCalls === 0);

  let explore: unknown;
  let exploreOk = true;
  if (!process.argv.includes('--skip-explore')) {
    await post('/cycles', { cycleId: 'explore', build: 'web-shop-defects', targets: [{ id: 'chromium', platform: 'web' }] });
    const t = Date.now();
    const goal = '샘플 상점의 장바구니(담기·수량 +/−·삭제·쿠폰·합계·결제 버튼)를 살펴 금액 계산·문구·수량 제한·오류 안내가 이상한 곳을 찾는다. 결제는 눌러 봐도 된다(가짜 상점). 쓸 수 있는 쿠폰은 WELCOME10';
    const r = await agent(['explore', '--control-plane', base, '--cycle', 'explore', '--target', 'chromium', '--app', `${shop.url}/defects/`, '--goal', goal, '--max-turns', '30', '--max-minutes', '10', '--upload-artifacts', 'off']);
    const view = await (await fetch(`${base}/cycles/explore`)).json() as { explores?: Array<{ runId: string; endedBy?: string; assessment?: string }> };
    const e = view.explores?.[0];
    // 발견 본문은 Run 에(Cycle 뷰는 수만 센다)
    const findings = e ? ((await (await fetch(`${base}/runs/${e.runId}`)).json()) as { findings?: Array<{ kind: string; severity: string; summary: string; expected: string }> }).findings ?? [] : [];
    explore = { exit: r.code, seconds: Math.round((Date.now() - t) / 1000), endedBy: e?.endedBy, assessment: e?.assessment?.slice(0, 600), findings: findings.map((f) => ({ kind: f.kind, severity: f.severity, summary: f.summary, expected: f.expected })) };
    exploreOk = findings.length >= 1;
    console.log(`탐색: exit ${r.code}, ${e?.endedBy ?? '끝 없음'}, 발견 ${findings.length}개`);
    for (const f of findings) console.log(`  [${f.kind}/${f.severity}] ${f.summary} — 기대: ${f.expected}`);
    if (!e) console.log(r.out.slice(-2000));
  }
  const ok = replayOk && exploreOk;
  fs.mkdirSync(path.join(sample, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(sample, 'evidence', process.argv.includes('--explore-only') ? 'explore-live.json' : 'agent-live.json'), JSON.stringify({ at: new Date().toISOString(), model: process.env.SINCLAIR_AGENT_MODEL ?? 'claude-sonnet-5-5(기본)', ok, replayOk, rounds, ...(explore ? { explore } : {}) }, null, 2) + '\n');
  console.log(`${ok ? 'PASS' : 'FAIL'} (재생 ${replayOk ? '모델 0회' : '아님'}${explore ? `, 탐색 발견 ${exploreOk ? '있음' : '없음'}` : ''})`);
  code = ok ? 0 : 1;
} finally {
  cp.kill('SIGTERM');
  await shop.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
