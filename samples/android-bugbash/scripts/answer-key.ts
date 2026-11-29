// 정답 테스트 채점(spec 0003 티켓 08): 한 판을 설치하고, 메모리 control-plane 에 Cycle 을 만들어 tests/answer-key.sinclair.ts 를 실기기에서 돌린 뒤
// 테스트마다 판정을 기대와 비교한다. 결함판: D1~D6 실패·대조 통과. 수정판: 모두 통과.
//   node --experimental-transform-types samples/android-bugbash/scripts/answer-key.ts [--fixed] [--serial <시리얼>] [--no-install]
// 결과는 samples/android-bugbash/evidence/answer-key-<defects|fixed>.json (시리얼은 끝 4자리). 녹화 캐시는 끈다(결정적 locator 만).
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.resolve(here, '..');
const repo = path.resolve(sample, '../..');
const argv = process.argv.slice(2);
const fixed = argv.includes('--fixed');
const si = argv.indexOf('--serial');
const serial = si >= 0 ? argv[si + 1] : undefined;
const edition = fixed ? 'fixed' : 'defects';
const node = [process.execPath, '--experimental-transform-types', '--no-warnings'];

if (!argv.includes('--no-install')) {
  const r = spawnSync(node[0]!, [...node.slice(1), path.join(here, 'install.ts'), ...(fixed ? ['--fixed'] : []), ...(serial ? ['--serial', serial] : [])], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bugbash-answer-'));
const cp = spawn(process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory'], { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
cp.stdout.on('data', (d) => { out += d; }); cp.stderr.on('data', (d) => { out += d; });
let code = 1;
try {
  const port = await new Promise<number>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`control-plane READY 대기 초과: ${out}`)), 30_000);
    cp.on('exit', (c) => { clearTimeout(t); reject(new Error(`control-plane 종료(code ${c}): ${out}`)); });
    cp.stdout.on('data', () => { const m = /READY .*port=(\d+)/.exec(out); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
  });
  const base = `http://127.0.0.1:${port}`;
  const cycleId = `answer-${edition}-${Date.now()}`;
  await fetch(`${base}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId, build: `shop-${edition}`, targets: ['android'] }) });
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs'), 'run', '--control-plane', base, '--cycle', cycleId, '--target', 'android',
    '--tests', path.join(sample, 'tests'), '--engine', 'mobile', '--cache', 'off', '--upload-artifacts', 'off', '--spool', path.join(tmp, 'spool'), ...(serial ? ['--device', serial] : [])], { encoding: 'utf8' });
  const view = await (await fetch(`${base}/cycles/${cycleId}`)).json() as { matrix: Record<string, { android?: { verdict: string } }>; runs: Array<{ runId: string }> };
  // 실패 사유: 그 테스트의 마지막 시도에서 실패한 스텝(없으면 마지막 스텝). 결함 때문에 실패했는지(엉뚱한 locator 실패가 아닌지) 사람이 본다 — 화면 글자는 샘플 앱의 것뿐
  type Attempt = { testId: string; attemptNo?: number; steps: Array<{ instruction?: string; error?: string }> };
  const attempts = (await Promise.all(view.runs.map(async (r) => ((await (await fetch(`${base}/runs/${r.runId}`)).json()) as { attempts: Attempt[] }).attempts))).flat();
  const reasonOf = (test: string): string | undefined => {
    const a = attempts.filter((x) => x.testId === test).at(-1);
    const step = a?.steps.find((x) => x.error || /→ 실패/.test(x.instruction ?? '')) ?? a?.steps.at(-1);
    return step ? (step.error ?? step.instruction ?? '').slice(0, 300) : undefined;
  };
  const expectFail = (t: string): boolean => !fixed && /(^|> )D\d /.test(t);
  const rows = Object.entries(view.matrix).map(([test, cells]) => {
    const got = cells.android?.verdict ?? 'missing';
    const want = expectFail(test) ? 'failed' : 'passed';
    return { test, want, got, ok: got === want, ...(got === 'failed' ? { reason: reasonOf(test) } : {}) };
  });
  const ok = rows.length === 8 && rows.every((r) => r.ok);
  const evidence = { at: new Date().toISOString(), edition, device: serial ? `…${serial.slice(-4)}` : 'first', agentExit: run.status, seconds: Math.round((Date.now() - started) / 1000), ok, rows };
  fs.mkdirSync(path.join(sample, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(sample, 'evidence', `answer-key-${edition}.json`), JSON.stringify(evidence, null, 2) + '\n');
  for (const r of rows) console.log(`${r.ok ? 'OK ' : 'BAD'} ${r.test}: 기대 ${r.want}, 실제 ${r.got}${r.reason ? `\n      ${r.reason.slice(0, 160)}` : ''}`);
  if (rows.length !== 8) console.log(run.stdout.slice(-3000), run.stderr.slice(-2000));
  console.log(`${edition}: ${ok ? 'PASS' : 'FAIL'} (${evidence.seconds}초)`);
  code = ok ? 0 : 1;
} finally {
  cp.kill('SIGTERM');
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
