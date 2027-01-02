// @vitest-environment node
// 기기 화면의 선택 상자를 실제 Chrome 에서: Studio 의 렌더러를 그대로 빌드해 띄우고, window.sinclair 뒤에는 화면이 둘인 지어낸 폰을 붙인다.
// 상자가 고른 요소의 자리에 놓이고, 화면이 바뀌거나 테스트가 기기를 쓰기 시작하면 사라지는지 본다. 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>.
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { findBrowser, launchBrowser } from '@sinclair/engine-web';

const choice = findBrowser(process.env);
const keep = process.env.SINCLAIR_SHOT_KEEP;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const SIZE = { w: 1080, h: 2400 };
/** 상점의 첫 화면과 장바구니. 번호는 화면마다 처음부터 매긴다(실제 기기와 같다) */
const ROWS = { home: ['오늘의 상품', '장바구니 열기', '사과', '배'], cart: ['장바구니', '0분 뒤 비워져요', '결제하기', '계속 쇼핑'] };
const rowAt = (i: number): { x: number; y: number; width: number; height: number } => ({ x: 90, y: 300 + i * 450, width: 900, height: 240 });

/** 페이지 안에서 도는 코드(글로 준다): preload 의 StudioApi 자리이자 지어낸 폰 */
const API = `(() => {
  const none = () => () => {}, rows = ${JSON.stringify(ROWS)}, rects = ${JSON.stringify([0, 1, 2, 3].map(rowAt))}, listeners = new Set();
  const phone = window.__phone = { at: 'home', taps: [], reads: 0 };
  window.__emit = (e) => { for (const l of listeners) l(e); };
  const snapshot = async () => {
    const names = rows[phone.at].map((t) => t.replace('0', String(++phone.reads))), c = Object.assign(document.createElement('canvas'), { width: ${SIZE.w}, height: ${SIZE.h} }), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.font = '80px sans-serif';
    names.forEach((t, i) => { const r = rects[i]; g.fillStyle = i ? '#dbe7ff' : '#eee'; g.fillRect(r.x, r.y, r.width, r.height); g.fillStyle = '#111'; g.fillText(t, r.x + 40, r.y + 150); });
    return { png: c.toDataURL('image/png').split(',')[1], capturedAt: new Date().toISOString(), root: { ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: c.width, height: c.height }, children: names.map((name, i) => ({ ref: '@e' + (i + 1), role: 'button', name, rect: rects[i] })) } };
  };
  window.sinclair = {
    getWorkerStatus: async () => ({ state: 'ready', node: 'v24', pid: 1 }), onWorkerStatus: none, connection: async () => ({ mode: 'own', detail: '' }), agentStatus: async () => ({ ready: false, reason: '없음' }),
    getSettings: async () => ({ controlPlane: 'http://127.0.0.1:1', testsDir: '/tests' }), openRequests: async () => [], foregroundApp: async () => null, snapshot,
    listDevices: async () => [{ id: 'DEVICE0001', platform: 'ios', model: '예시폰', osVersion: '27', state: 'device' }],
    tap: async (d, x, y) => { phone.taps.push([x, y]); const r = rects[1]; if (phone.at === 'home' && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) phone.at = 'cart'; },
    button: async () => { phone.backs = (phone.backs ?? 0) + 1; },
    onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    graphs: { list: async () => [] },
    tests: { list: async () => ({ dir: '/tests', files: ['cart.sinclair.ts'] }), read: async () => '// 예시' },
    testRun: { list: async () => [{ name: '담기' }], start: async () => ({ runId: 'run1' }), stop: async () => {}, resume: async () => {} },
  };
})()`;

it.skipIf(!choice)('기기를 쓰려고 누르면 상자가 없고, 고른 상자는 그 화면에서 그 요소 자리에만 있다', async () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-studio-pick-'));
  await build({ root: path.resolve(import.meta.dirname, '../src/renderer'), configFile: false, logLevel: 'silent', plugins: [react()], build: { outDir: dist, emptyOutDir: true, minify: false } });
  const pages = http.createServer((req, res) => {
    const rel = new URL(req.url ?? '/', 'http://x').pathname, file = path.join(dist, rel === '/' ? 'index.html' : path.normalize(rel));
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => pages.listen(0, '127.0.0.1', r));
  const browser = await launchBrowser(choice!, { headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(API);
    await page.goto(`http://127.0.0.1:${(pages.address() as AddressInfo).port}/`);
    const shot = async (what: string): Promise<void> => { if (keep) { fs.mkdirSync(keep, { recursive: true }); await page.screenshot({ path: path.join(keep, `studio-pick-${what}.png`) }); } };
    const phone = async (): Promise<{ at: string; taps: Array<[number, number]>; reads: number }> => await page.evaluate('({ ...window.__phone })') as never;
    const device = page.getByRole('img', { name: /^기기 화면/ }), box = page.getByLabel('선택한 노드 영역'), inspector = page.getByRole('region', { name: 'Inspector' }), chosen = inspector.getByText('고른 요소', { exact: true });
    const tab = (name: string): Promise<void> => page.getByText(name, { exact: true }).first().click();
    /** 그 줄이 창에 그려진 자리 */
    const place = async (row: number): Promise<{ x: number; y: number; width: number; height: number }> => {
      const b = (await device.boundingBox())!, k = Math.min(b.width / SIZE.w, b.height / SIZE.h), r = rowAt(row);
      return { x: b.x + (b.width - SIZE.w * k) / 2 + r.x * k, y: b.y + (b.height - SIZE.h * k) / 2 + r.y * k, width: r.width * k, height: r.height * k };
    };
    const press = async (row: number): Promise<void> => { const p = await place(row); await page.mouse.click(p.x + p.width / 2, p.y + p.height / 2); };
    /** 화면을 몇 번 더 받을 동안 */
    const readMore = async (times = 2): Promise<void> => { const { reads } = await phone(); await expect.poll(async () => (await phone()).reads, { timeout: 20_000 }).toBeGreaterThan(reads + times * 4); };
    const isOn = async (row: number): Promise<void> => {
      await box.waitFor();
      const got = (await box.boundingBox())!, want = await place(row);
      for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(got[side] - want[side]), `${side}: ${JSON.stringify([got, want])}`).toBeLessThan(2);
    };

    // 화면 흐름 탭: 누르면 기기만 움직인다
    await device.waitFor();
    await press(2);
    await expect.poll(async () => (await phone()).taps.length).toBe(1);
    expect(await box.count()).toBe(0);
    await press(1);
    await expect.poll(async () => (await phone()).at).toBe('cart');
    await readMore();
    expect(await box.count()).toBe(0);
    await shot('map');

    // 테스트 탭: 누르면서 고른다. 남은 시간이 바뀌어도 같은 화면이다
    await tab('테스트');
    await press(2);
    await isOn(2);
    await chosen.waitFor();
    await readMore();
    await isOn(2);
    await shot('picked');
    // 뒤로를 누르면 새 트리를 기다리지 않는다(여기서는 기기의 화면이 아직 그대로다)
    await page.getByRole('button', { name: '뒤로', exact: true }).click();
    expect([await box.count(), await chosen.count()]).toEqual([0, 0]);
    await readMore();
    expect(await box.count()).toBe(0);
    await press(2);
    await isOn(2);
    // 화면이 바뀌면 상자와 트리의 선택이 함께 없어진다
    await page.evaluate("window.__phone.at = 'home'");
    await inspector.getByText('button "사과"').first().waitFor();
    await expect.poll(async () => [await box.count(), await chosen.count()]).toEqual([0, 0]);

    // 테스트가 기기를 쓰기 시작하면 없어지고, 실패에서 멈춘 동안에는 고를 수 있다
    await inspector.getByText('button "사과"').first().click();
    await isOn(2);
    await page.getByRole('button', { name: /^cart/ }).first().click();
    await page.getByRole('button', { name: '모두 실행' }).click();
    await page.getByText(/테스트가 이 기기를 쓰고 있어요/).first().waitFor();
    await expect.poll(async () => [await box.count(), await chosen.count()]).toEqual([0, 0]);
    await press(3);
    expect(await box.count()).toBe(0);
    await shot('running');
    await page.evaluate("window.__emit({ kind: 'test-run', runId: 'run1', payload: { type: 'paused', reason: 'failure', at: { testId: '담기', attemptNo: 1 } } })");
    await page.getByRole('status', { name: '멈춤' }).waitFor();
    await press(3);
    await isOn(3);
    await page.evaluate("window.__emit({ kind: 'test-run', runId: 'run1', payload: { type: 'resumed' } })");
    await expect.poll(() => box.count()).toBe(0);
  } finally { await browser.close(); pages.closeAllConnections(); pages.close(); fs.rmSync(dist, { recursive: true, force: true }); }
}, 180_000);
