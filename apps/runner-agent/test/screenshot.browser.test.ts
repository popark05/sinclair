// @vitest-environment node
// 스크린샷 비교(spec 0006)를 실제 Chromium 으로: 샘플 웹 상점(수정판)에서 기준을 만들고, 그대로면 20번 이어서 통과하고, 색 하나를 바꾸면 실패한다.
// 기준 그림은 임시 폴더에만 생긴다 — 글꼴이 기계마다 달라 리포에 두지 않는다. 브라우저가 없으면 건너뛴다.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { startControlPlane, type CycleView, type RunningControlPlane } from '@sinclair/control-plane';
import { findBrowser } from '@sinclair/engine-web';

const BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
const PAGE = fs.readFileSync(path.resolve(import.meta.dirname, '../../../samples/web-shop/site/index.html'), 'utf8');
const TIMES = 20;
/** 움직이는 표시와 비밀번호 칸을 더한 화면: 애니메이션을 멈추고, 비밀번호 칸을 덮는지 */
const MOVING = `<!doctype html><title>움직임</title><style>@keyframes spin { to { transform: translateX(300px); } } .dot { width: 40px; height: 40px; background: #1a73e8; animation: spin 0.7s linear infinite; }</style>
<h1>움직임</h1><div class="dot"></div><input type="password" aria-label="비밀번호" autofocus>`;

let server: http.Server;
let base: string;
/** 버튼 바탕색(바뀐 빌드 흉내). 글자·테두리는 늘 같게 정해 둔다: 바탕색만 바뀐 것을 잡는지 본다 */
const GRAY = '#e9e9ea', PINK = '#f5d0d0';
let buttonColor = GRAY;
let cp: RunningControlPlane;
let work: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(req.url?.startsWith('/moving') ? MOVING : PAGE.replace('</style>', `button { background: ${buttonColor}; color: #000; border: 1px solid #999; }</style>`));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' });
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-shot-'));
});
afterAll(async () => {
  // 결과 그림을 보고 싶을 때(CI 의 아티팩트): 샘플 화면뿐이라 남겨도 된다
  if (process.env.SINCLAIR_SHOT_KEEP) fs.cpSync(work, process.env.SINCLAIR_SHOT_KEEP, { recursive: true, filter: (p) => !p.includes('spool') });
  await cp.close(); await new Promise((r) => server.close(r)); fs.rmSync(work, { recursive: true, force: true });
});

let cycles = 0;
/** 테스트 파일 하나를 실제 bin 으로 돌리고 테스트 이름 → 결과 */
async function run(tests: string, app: string, update: 'none' | 'missing' | 'all'): Promise<{ results: Record<string, string>; out: string; artifacts: string }> {
  const cycle = `shot-${++cycles}`, url = `http://127.0.0.1:${cp.server.port}`, artifacts = path.join(work, cycle);
  await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: cycle, build: cycle, targets: [{ id: 'chromium', platform: 'web' }] }) });
  let out = '';
  await new Promise<void>((resolve) => {
    const child = spawn(process.execPath, [BIN, 'run', '--control-plane', url, '--cycle', cycle, '--target', 'chromium', '--tests', tests, '--engine', 'web', '--app', app, '--cache', 'off', '--trace', 'off', '--upload-artifacts', 'off', '--artifacts', artifacts, '--spool', path.join(work, 'spool'), '--update-screenshots', update], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', () => resolve());
  });
  const v = (await (await fetch(`${url}/cycles/${cycle}`)).json()) as CycleView;
  const results = Object.fromEntries(Object.entries(v.matrix).map(([t, c]) => [t, c.chromium?.verdict ?? 'missing']));
  console.log(`[${path.basename(tests)} · 기준 ${update} · 버튼 바탕색 ${buttonColor}] ${JSON.stringify(count(results))}`);
  return { results, out, artifacts };
}
function writeTests(name: string, body: string): string {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.sinclair.ts`), `import { test } from '@sinclair/runner';\n${body}`);
  return dir;
}
const count = (r: Record<string, string>) => Object.values(r).reduce<Record<string, number>>((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {});

describe.skipIf(!findBrowser(process.env))('toHaveScreenshot (실제 Chromium)', () => {
  it(`기준을 만든 뒤 그대로면 ${TIMES}번 이어서 통과하고, 버튼 색 하나를 바꾸면 모두 실패한다`, async () => {
    const tests = writeTests('shop', `for (let i = 1; i <= ${TIMES}; i++) test('목록 ' + i, async ({ app, screen, expect }) => {
  await app.restart();
  await expect(screen).toHaveScreenshot('list', { timeoutMs: 5000 });
  await expect(screen.getByTestId('open_cart')).toHaveScreenshot('open-cart', { timeoutMs: 5000 });
});\n`);
    buttonColor = GRAY;
    const made = await run(tests, `${base}/fixed/`, 'all');
    expect(count(made.results), made.out).toEqual({ passed: TIMES });
    const baselines = fs.readdirSync(path.join(tests, 'shop.sinclair.ts-screenshots')).sort();
    expect(baselines).toEqual(['list.web-1280x800.png', 'open-cart.web-1280x800.png']);

    const same = await run(tests, `${base}/fixed/`, 'none');
    expect(count(same.results), same.out).toEqual({ passed: TIMES });

    buttonColor = PINK;
    const changed = await run(tests, `${base}/fixed/`, 'none');
    buttonColor = GRAY;
    expect(count(changed.results), changed.out).toEqual({ failed: TIMES });
    // 버튼 넷의 바탕이 통째로 달라야 한다: 글자·테두리 몇 픽셀로 실패한 것이 아니다
    const pixels = [...changed.out.matchAll(/(\d+)픽셀\([\d.]+%\)이 기준과 다름/g)].map((m) => Number(m[1]));
    console.log(`[바탕색만 바뀐 픽셀] ${[...new Set(pixels)].join(' ')}`);
    expect(Math.min(...pixels)).toBeGreaterThan(2_000);
    expect(fs.readdirSync(changed.artifacts).filter((f) => f.includes('.shot1-')).map((f) => f.replace(/^.*shot1-/, '')).sort().filter((f, i, a) => a.indexOf(f) === i)).toEqual(['actual.png', 'diff.png', 'expected.png']);
  }, 600_000);

  it('움직이는 표시와 입력 커서가 있어도 멈춘 그림으로 통과하고, 비밀번호 칸은 덮인다', async () => {
    const tests = writeTests('moving', `for (let i = 1; i <= 5; i++) test('움직임 ' + i, async ({ app, screen, expect }) => {
  await app.restart();
  if (i % 2) await screen.getByLabel('비밀번호').type('x'.repeat(i));
  await expect(screen).toHaveScreenshot('moving', { timeoutMs: 5000 });
});\n`);
    const made = await run(tests, `${base}/moving`, 'all');
    expect(count(made.results), made.out).toEqual({ passed: 5 });
    const same = await run(tests, `${base}/moving`, 'none');
    expect(count(same.results), same.out).toEqual({ passed: 5 });
  }, 300_000);
});
