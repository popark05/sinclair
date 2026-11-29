// 정답 테스트 채점(spec 0004 티켓 05): 상점 서버와 메모리 control-plane 을 띄워 tests/answer-key.sinclair.ts 를 실제 Chromium 으로 돌리고
// 테스트마다 판정을 기대와 비교한다. 결함판: W1~W5 실패·대조 통과. 수정판: 모두 통과. 녹화 캐시는 끈다(결정적 locator 만).
//   node --experimental-transform-types samples/web-shop/scripts/answer-key.ts [--fixed]
// 결과는 samples/web-shop/evidence/answer-key-<defects|fixed>.json
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveShop } from './serve.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.resolve(here, '..');
const repo = path.resolve(sample, '../..');
const edition = process.argv.includes('--fixed') ? 'fixed' : 'defects';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-shop-answer-'));
const shop = await serveShop();
const cp = spawn(process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory'], { stdio: ['ignore', 'pipe', 'pipe'] });
let cpOut = '';
cp.stdout.on('data', (d) => { cpOut += d; }); cp.stderr.on('data', (d) => { cpOut += d; });
let code = 1;
try {
  const port = await new Promise<number>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`control-plane READY 대기 초과: ${cpOut}`)), 30_000);
    cp.on('exit', (c) => { clearTimeout(t); reject(new Error(`control-plane 종료(code ${c}): ${cpOut}`)); });
    cp.stdout.on('data', () => { const m = /READY .*port=(\d+)/.exec(cpOut); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
  });
  const base = `http://127.0.0.1:${port}`;
  const cycleId = `answer-${edition}-${Date.now()}`;
  await fetch(`${base}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId, build: `web-shop-${edition}`, targets: [{ id: 'chromium', platform: 'web' }] }) });
  const started = Date.now();
  let out = '';
  const agentExit = await new Promise<number | null>((resolve) => {
    const c = spawn(process.execPath, [path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs'), 'run', '--control-plane', base, '--cycle', cycleId, '--target', 'chromium',
      '--tests', path.join(sample, 'tests'), '--engine', 'web', '--app', `${shop.url}/${edition}/`, '--cache', 'off', '--upload-artifacts', 'off', '--spool', path.join(tmp, 'spool')]);
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (x) => resolve(x));
  });
  const view = await (await fetch(`${base}/cycles/${cycleId}`)).json() as { matrix: Record<string, { chromium?: { verdict: string } }> };
  // 실패 사유는 에이전트 출력의 'failed: <테스트> — <사유>' 줄(결함 때문에 실패했는지 — 엉뚱한 locator 실패가 아닌지 — 사람이 본다)
  const reasons = new Map([...out.matchAll(/failed: (.+?) — (.+)/g)].map((m) => [m[1]!, m[2]!.slice(0, 300)]));
  const rows = Object.entries(view.matrix).map(([test, cells]) => {
    const got = cells.chromium?.verdict ?? 'missing';
    const want = edition === 'defects' && /(^|> )W\d /.test(test) ? 'failed' : 'passed';
    return { test, want, got, ok: got === want, ...(reasons.has(test) ? { reason: reasons.get(test) } : {}) };
  });
  const ok = rows.length === 7 && rows.every((r) => r.ok);
  const evidence = { at: new Date().toISOString(), edition, agentExit, seconds: Math.round((Date.now() - started) / 1000), ok, rows };
  fs.mkdirSync(path.join(sample, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(sample, 'evidence', `answer-key-${edition}.json`), JSON.stringify(evidence, null, 2) + '\n');
  for (const r of rows) console.log(`${r.ok ? 'OK ' : 'BAD'} ${r.test}: 기대 ${r.want}, 실제 ${r.got}${r.reason ? `\n      ${r.reason.slice(0, 160)}` : ''}`);
  if (rows.length !== 7) console.log(out.slice(-3000));
  console.log(`${edition}: ${ok ? 'PASS' : 'FAIL'} (${evidence.seconds}초)`);
  code = ok ? 0 : 1;
} finally {
  cp.kill('SIGTERM');
  await shop.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
