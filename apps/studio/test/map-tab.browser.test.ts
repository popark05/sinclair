// @vitest-environment node
// 지도 탭을 실제 Chrome 에서(studio-graph 05): Studio 의 렌더러를 그대로 빌드해 띄우고, window.sinclair 뒤에는 실제 작업 프로세스 코드(탐색 관리자·그래프 읽기·웹 기기)를 붙인다. Electron 의 IPC 만 빠진다.
// 샘플 웹 상점을 탐색하고, 찾은 화면의 지도가 겹치지 않고 보이는지 본다. 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>(지어낸 예시 상점뿐).
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { scriptedExecutor } from '@sinclair/agent';
import { findBrowser, launchBrowser } from '@sinclair/engine-web';
import { readScreenGraph } from '@sinclair/screen-graph';
import { OUTSIDE_APP, type GraphScreen } from '@sinclair/protocol';
import { createExplorationManager } from '../src/worker/explorations.ts';
import { createGraphReader } from '../src/worker/graph-reader.ts';
import { groupGraph } from '../src/worker/group-graph.ts';
import { graphStart } from '../src/worker/screen-walk.ts';
import { createSessionManager } from '../src/worker/sessions.ts';
import { createWebDevice } from '../src/worker/web-device.ts';
import { parseStudioRequest, type StudioEvent } from '../src/shared/studio-ipc.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

const choice = findBrowser(process.env);
const keep = process.env.SINCLAIR_SHOT_KEEP;
const SERVE = path.resolve(import.meta.dirname, '../../../samples/web-shop/scripts/serve.ts');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** 페이지 안에서 도는 코드(글로 준다): preload 의 StudioApi 자리. 요청은 모두 __request 하나로 나간다 */
const API = `(() => {
  const ask = (r) => window.__request(r).then((a) => { if (a.error) throw new Error(a.error); return a.value; });
  const none = () => () => {}, listeners = new Set();
  window.__emit = (e) => { for (const l of listeners) l(e); };
  window.sinclair = {
    getWorkerStatus: async () => ({ state: 'ready', node: 'v24', pid: 1 }), onWorkerStatus: none, connection: async () => ({ mode: 'own', detail: '' }), agentStatus: async () => ({ ready: true, model: '대본' }),
    startSession: (deviceId, goal, opts) => ask({ kind: 'session-start', deviceId, goal, ...opts }), stopSession: (sessionId) => ask({ kind: 'session-stop', sessionId }),
    getSettings: async () => ({ controlPlane: 'http://127.0.0.1:1', testsDir: '/tests' }), openRequests: async () => [],
    listDevices: () => ask({ kind: 'devices' }), foregroundApp: (deviceId) => ask({ kind: 'foreground-app', deviceId }), snapshot: (deviceId) => ask({ kind: 'snapshot', deviceId }), navigate: (deviceId, url) => ask({ kind: 'navigate', deviceId, url }),
    onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    graphs: {
      explore: (i) => ask({ kind: 'explore-start', ...i }), stop: (exploreId) => ask({ kind: 'explore-stop', exploreId }), list: () => ask({ kind: 'graph-list' }), load: (id) => ask({ kind: 'graph-load', id }), group: (id) => ask({ kind: 'graph-group', id }),
      openDir: async () => null, shot: (handle, screen) => ask({ kind: 'graph-shot', handle, screen }), log: (handle, problem) => ask({ kind: 'graph-log', handle, problem }),
    },
  };
})()`;
type Box = { id: string; x: number; y: number; w: number; h: number };
const BOXES = `(sel) => [...document.querySelectorAll(sel)].map((c) => { const r = c.getBoundingClientRect(); return { id: c.getAttribute('data-screen') || '', x: r.x, y: r.y, w: r.width, h: r.height }; })`;
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
const phonePage = (s: GraphScreen): string => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff;font:36px sans-serif">${s.elements.filter((e) => e.rect && !e.does?.includes('scroll')).map((e) => `<div style="position:absolute;box-sizing:border-box;left:${e.rect!.x}px;top:${e.rect!.y}px;width:${e.rect!.width}px;height:${e.rect!.height}px;padding:8px;overflow:hidden;${e.does?.length ? 'background:#e8f0fe;border-radius:16px;' : ''}">${e.text ?? e.name ?? ''}</div>`).join('')}`;

it.skipIf(!choice)('지도 탭에서 앱을 돌며 지도가 자라고, 겹치지 않는 지도에서 화면·오류·순서를 보고 세션을 시작한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-studio-graph-')), dist = path.join(dir, 'dist'), graphsDir = path.join(dir, 'graphs');
  const root = path.resolve(import.meta.dirname, '../src/renderer');
  await build({ root, configFile: false, logLevel: 'silent', plugins: [react()], build: { outDir: dist, emptyOutDir: true, minify: false } });
  const pages = http.createServer((req, res) => {
    const rel = new URL(req.url ?? '/', 'http://x').pathname, file = path.join(dist, rel === '/' ? 'index.html' : path.normalize(rel));
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => pages.listen(0, '127.0.0.1', r));
  const shop = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', SERVE, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const shopUrl = `${await new Promise<string>((resolve, reject) => { let out = ''; shop.stdout.on('data', (d) => { out += d; const m = /READY (\S+)/.exec(out); if (m) resolve(m[1]!); }); shop.on('exit', (c) => reject(new Error(`상점 서버 종료(${c})`))); })}/fixed/`;
  const web = createWebDevice({ env: process.env });
  const browser = await launchBrowser(choice!, { headless: true });
  try {
    // 화면이 열 개인 예시 그래프도 하나 넣어 둔다
    const read = readScreenGraph(shopGraphText());
    if (!read.ok) throw new Error(read.errors.join('\n'));
    const seeded = path.join(graphsDir, '20260101-000000-aaaaaa');
    fs.mkdirSync(path.join(seeded, 'screens'), { recursive: true });
    // 지어낸 오류 둘: 버튼을 누르다 죽은 것과 오류로 보이는 화면
    const [broken, there] = ['내 정보', '주문 내역'].map((t) => read.value.screens.find((s) => s.title === t)!) as [GraphScreen, GraphScreen];
    const action = read.value.moves.find((m) => m.from === broken.id && m.to === there.id)!.action;
    fs.mkdirSync(path.join(seeded, 'logs'));
    fs.writeFileSync(path.join(seeded, 'logs/p1.txt'), 'java.lang.IllegalStateException: 빈 주문\n\tat com.example.shop.Orders.open(Orders.kt:42)');
    fs.writeFileSync(path.join(seeded, 'graph.json'), JSON.stringify({ ...read.value, problems: [
      { kind: 'crash', by: 'record', from: broken.id, action, summary: 'java.lang.IllegalStateException: 빈 주문', log: 'logs/p1.txt', count: 1 },
      { kind: 'error-screen', by: 'words', from: broken.id, action, screen: there.id, summary: '문제가 발생했습니다', count: 1 },
    ] }));
    const phone = await browser.newPage();
    for (const s of read.value.screens) { await phone.setViewportSize(s.size!); await phone.setContent(phonePage(s)); await phone.screenshot({ path: path.join(seeded, s.screenshot!) }); }
    await phone.close();

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [], lines: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const emit = (e: StudioEvent): void => { if (e.kind === 'explore' && e.payload.type === 'log') lines.push(e.payload.line); void page.evaluate(`window.__emit(${JSON.stringify(e)})`).catch(() => {}); };
    const graphs = createGraphReader();
    const explorations = createExplorationManager({ engineFor: () => web.engine(), platformOf: async () => 'web', emit: (exploreId, payload) => emit({ kind: 'explore', exploreId, payload }) });
    // 모델 자리에는 대본: 도착한 화면에서 버튼 하나를 누르고 끝낸다
    const executor = scriptedExecutor(({ observation }, i) => (i ? { name: 'done', input: { summary: '장바구니를 봤음' } } : { name: 'tap', input: { ref: /(@\w+)[^\n]*계속 쇼핑/.exec(observation)![1]! } }));
    const sessions = createSessionManager({ engineFor: () => web.engine(), agent: async () => ({ executor }), platformOf: async () => 'web', emit: (sessionId, payload) => emit({ kind: 'session', sessionId, payload }) });
    const answer = async (raw: unknown): Promise<unknown> => {
      const r = parseStudioRequest(raw);
      switch (r?.kind) {
        case 'devices': return [(await web.info()).device];
        case 'foreground-app': return web.currentUrl();
        case 'snapshot': return web.snapshot();
        case 'navigate': return web.navigate(r.url).then(() => null);
        case 'explore-start': return explorations.start({ ...r, graphsDir });
        case 'session-start': return sessions.start(r.deviceId, r.goal, r.from ? { graphsDir, from: graphStart(graphs.graph(r.from.handle), r.from.screen, { platform: 'web', ...(r.from.avoid ? { avoid: r.from.avoid } : {}) }) } : {});
        case 'explore-stop': return explorations.stop(r.exploreId) ?? null;
        case 'graph-list': return graphs.list(graphsDir);
        case 'graph-load': return graphs.load(path.join(graphsDir, r.id!));
        case 'graph-group': return groupGraph(graphsDir, r.id);
        case 'graph-shot': return graphs.shot(r.handle, r.screen);
        case 'graph-log': return graphs.log(r.handle, r.problem);
        default: throw new Error(`모르는 요청: ${JSON.stringify(raw)}`);
      }
    };
    await page.exposeFunction('__request', async (raw: unknown) => { try { return { value: await answer(raw) }; } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; } });
    await page.addInitScript(API);
    await page.goto(`http://127.0.0.1:${(pages.address() as AddressInfo).port}/`);
    const shot = async (what: string): Promise<void> => { if (keep) { fs.mkdirSync(keep, { recursive: true }); await page.screenshot({ path: path.join(keep, `studio-${what}.png`) }); } };
    const boxes = async (sel: string): Promise<Box[]> => await page.evaluate(`(${BOXES})(${JSON.stringify(sel)})`) as Box[];
    const side = page.getByLabel('화면 흐름 옆 칸'), map = page.getByRole('group', { name: /^화면 흐름/ });
    /** 지도 밖으로 나간 카드 */
    const outside = (view: Box, all: Box[]): string[] => all.filter((c) => c.x < view.x - 1 || c.y < view.y - 1 || c.x + c.w > view.x + view.w + 1 || c.y + c.h > view.y + view.h + 1).map((c) => c.id);
    /** 그림이 다 왔고, 카드가 서로 겹치지 않고 지도 안에 있다 */
    const checkMap = async (name: string, cards: number, shots: number): Promise<void> => {
      // waitForFunction 은 eval 이라 렌더러의 CSP 에 막힌다. CSP 는 그대로 두고 되풀이해 묻는다
      const ready = `(() => { const all = [...document.querySelectorAll('.sm-card img')]; return all.length === ${shots} && all.every((i) => i.complete && i.naturalWidth > 0); })()`;
      await expect.poll(() => page.evaluate(ready), { message: `${name}: 그림 ${shots}장`, timeout: 30_000 }).toBe(true);
      await shot(name);
      const [view] = await boxes('.sm-viewport'), all = await boxes('.sm-card');
      expect(view!.w, `${name}: 지도 폭`).toBeGreaterThan(700); // 기기와 옆 칸을 다 연 채로도
      expect(view!.h, `${name}: 지도 높이`).toBeGreaterThan(600);
      expect(all, name).toHaveLength(cards);
      expect(outside(view!, all), `${name}: 지도 밖 카드 ${JSON.stringify([view, all])}`).toEqual([]);
      expect(all.flatMap((a, i) => all.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.id}-${b.id}`)), `${name}: 겹친 카드`).toEqual([]);
      expect(await page.evaluate('document.documentElement.scrollWidth - innerWidth'), `${name}: 옆으로 넘침`).toBeLessThanOrEqual(0);
    };
    /** 카드를 고르면 옆 칸만 바뀌고 지도는 움직이지 않는다. 닫으면 요약으로 돌아온다 */
    const checkDetail = async (name: string): Promise<void> => {
      const before = await boxes('.sm-card'), right = before.reduce((a, b) => (b.x > a.x ? b : a));
      for (const id of [before[0]!.id, right.id]) {
        await page.locator(`.sm-card[data-screen="${id}"]`).click({ timeout: 5000 });
        await expect.poll(() => page.locator(`.sm-card[data-screen="${id}"]`).getAttribute('aria-pressed')).toBe('true');
      }
      await shot(`${name}-detail`);
      expect(await boxes('.sm-card'), `${name}: 고른 뒤`).toEqual(before);
      await side.getByRole('button', { name: '닫기' }).click();
      await side.getByRole('region', { name: '버튼이 남은 화면' }).or(side.getByText('안 눌러 본 버튼')).first().waitFor();
    };
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

    // 처음에는 넣어 둔 지도가 저절로 열려 있다
    await checkMap('home', read.value.screens.length + 1, 10); // 앱이 꺼진 곳 포함
    // 카드에는 줄인 그림을 쓰고, 크게 확대하면 보이는 카드만 원본으로 바뀐다
    const widths = async (): Promise<number[]> => [...new Set(await page.evaluate(`[...document.querySelectorAll('.sm-card img')].map((i) => i.naturalWidth)`) as number[])].sort((a, b) => a - b);
    const full = read.value.screens[0]!.size!.width;
    expect(await widths()).toEqual([480]);
    for (let i = 0; i < 12; i++) await button('확대').click();
    await expect.poll(widths).toEqual([480, full]);
    await shot('sharp');
    await button('전체 보기').click();
    await expect.poll(widths).toEqual([480]);
    await checkDetail('home');
    // 만난 오류: 옆 칸에서 누르면 그 상세로 가고, 로그가 지도 아래에 열린다
    await side.getByRole('button', { name: /앱이 꺼졌어요/ }).click();
    await side.getByText('java.lang.IllegalStateException: 빈 주문').waitFor();
    await button('로그 전체 보기').click();
    await page.getByRole('region', { name: '그 순간의 로그' }).getByText(/Orders\.kt:42/).waitFor();
    await shot('problem');
    await button('로그 닫기').last().click();
    // 순서만 보기
    await side.getByRole('button', { name: '닫기' }).click();
    await page.locator('.sm-card', { hasText: '주문 내역' }).first().click();
    await button('여기까지 순서만 보기').click();
    await expect.poll(() => map.getByRole('button', { name: /^\d+\. / }).count()).toBe(3);
    await shot('flow');
    await button('← 전체 흐름으로').click();

    // 탐색: 조금만 하고 멈춘 뒤 이어서 끝까지
    await page.getByLabel('시작 주소').fill(shopUrl);
    await button('탐색 설정').click();
    const avoid = page.getByRole('textbox', { name: '누르지 않을 버튼' });
    expect(await avoid.inputValue()).toMatch(/결제하기/); // 미리 적혀 있어 그대로 시작하면 결제하지 않는다
    await avoid.fill('로그아웃'); // 예시 상점이라 주문 완료까지 간다
    const count = page.getByRole('spinbutton', { name: '누를 횟수' });
    await count.fill('5');
    await count.press('Tab');
    await shot('explore-settings');
    await page.keyboard.press('Escape');
    await button('탐색 시작').click();
    const now = page.getByRole('status', { name: '지금 하는 일' }), title = side.getByRole('heading', { level: 2 });
    await title.filter({ hasText: '탐색하고 있어요' }).waitFor({ timeout: 60_000 });
    await map.waitFor({ timeout: 60_000 }); // 끝나기 전에 지도가 자란다
    await shot('exploring');
    await title.filter({ hasText: /탐색이|탐색을/ }).waitFor({ timeout: 180_000 });
    expect(await title.textContent(), lines.join('\n')).toBe('탐색이 끝났어요');
    expect(await side.textContent()).toMatch(/정한 만큼 눌렀어요\. 이어서 탐색할 수 있어요/);
    await button('이어서 탐색').waitFor();
    await shot('resume');
    // 여기부터 탐색: 고른 화면까지 간 뒤 그 화면의 안 눌러 본 버튼부터 누른다. 시작 화면이 아닌 곳으로 한다
    const file = path.join(graphsDir, fs.readdirSync(graphsDir).find((d) => d !== path.basename(seeded))!, 'graph.json');
    const now5 = readScreenGraph(fs.readFileSync(file, 'utf8'));
    if (!now5.ok) throw new Error(now5.errors.join('\n'));
    const from = now5.value.screens.find((s) => s.id !== now5.value.root && s.actions.some((a) => a.tool === 'tap' && !s.tried.includes(a.id)))!;
    expect(from, '남은 버튼이 있는, 시작 화면이 아닌 화면').toBeTruthy();
    await page.locator(`.sm-card[data-screen="${from.id}"]`).click();
    await button('여기부터 탐색').click();
    await title.filter({ hasText: '고른 화면으로 가고 있어요' }).waitFor({ timeout: 60_000 });
    await shot('going');
    await title.filter({ hasText: /탐색이|가지 못/ }).waitFor({ timeout: 180_000 });
    expect(await title.textContent(), lines.join('\n')).toBe('탐색이 끝났어요');
    const then = readScreenGraph(fs.readFileSync(file, 'utf8'));
    if (!then.ok) throw new Error(then.errors.join('\n'));
    const [went, first] = then.value.history.slice(now5.value.history.length);
    expect([went, first], lines.join('\n')).toEqual([{ launch: true, reset: false, arrived: '' }, expect.objectContaining({ from: from.id })]);
    expect(from.tried).not.toContain((first as { action: string }).action);
    await shot('from-here');
    await button('탐색 설정').click();
    await count.fill('100');
    await count.press('Tab');
    await page.keyboard.press('Escape');
    await button('이어서 탐색').click();
    await now.filter({ hasText: '탐색하고 있어요' }).waitFor({ timeout: 60_000 });
    await side.getByText(/갈 수 있는 곳을 다 돌았어요/).waitFor({ timeout: 180_000 });
    expect(fs.readdirSync(graphsDir)).toHaveLength(2); // 새 지도를 만들지 않았다
    // 이어서 한 첫 조작이 시작 화면의 뒤로면 빈 탭(앱 밖)으로 나간다. 지도는 화면만 그린다
    const made = readScreenGraph(fs.readFileSync(path.join(graphsDir, fs.readdirSync(graphsDir).find((d) => d !== path.basename(seeded))!, 'graph.json'), 'utf8'));
    if (!made.ok) throw new Error(made.errors.join('\n'));
    expect(made.value.moves.filter((m) => m.to === OUTSIDE_APP && m.action !== 'back'), lines.join('\n')).toEqual([]);
    expect(made.value.screens).toHaveLength(3); // 상품 목록, 장바구니, 주문 완료
    await checkMap('explored', 3, 3);
    await side.getByRole('button', { name: '닫기' }).click();
    await checkDetail('explored');

    // 고른 화면에서 세션(studio-graph 06): 상점을 다시 띄워 장바구니까지 가고, 거기서 목표를 시작한다
    await page.locator('.sm-card', { hasText: '장바구니' }).first().click();
    await button('여기서 세션 시작').click();
    await page.getByRole('region', { name: '시작할 화면' }).getByText('시작할 화면: 장바구니').waitFor();
    await page.getByRole('textbox', { name: '목표' }).fill('담은 상품을 본다');
    await shot('session-start');
    await button('실행').click();
    const ended = page.getByRole('status', { name: '세션 결과' });
    await ended.waitFor({ timeout: 60_000 });
    await shot('session-done');
    expect(await ended.textContent()).toMatch(/^성공했어요장바구니를 봤음/);
    expect(executor.requests).toHaveLength(2);
    expect(executor.requests[0]!.observation).toContain('장바구니');
    // 세션이 지나간 화면은 그 지도에 이어진다. 아는 화면뿐이라 늘지 않는다
    await ended.getByText(/^지나간 화면 2개를 이 앱의 화면 흐름에 이었어요/).waitFor();
    expect(fs.readdirSync(graphsDir)).toHaveLength(2);
    await ended.getByRole('button', { name: '이 순서만 보기' }).click();
    await expect.poll(() => map.getByRole('button', { name: /^\d+\. / }).allTextContents()).toEqual([expect.stringContaining('장바구니'), expect.stringContaining('상품 목록')]);
    await shot('session-path');
    await button('← 전체 흐름으로').click();

    // 지도 고르기: 넣어 둔 지도로 돌아간다. 좁은 창에서도 새 세션은 바로 보인다
    await page.getByRole('region', { name: '화면 흐름 도구' }).getByRole('button').first().click();
    await page.getByRole('menuitem', { name: /화면 10개/ }).click();
    await expect.poll(async () => (await boxes('.sm-card')).length).toBe(read.value.screens.length + 1);
    await page.setViewportSize({ width: 960, height: 640 });
    await side.getByRole('button', { name: '닫기' }).click();
    await button('새 세션').click();
    const goal = await page.getByRole('textbox', { name: '목표' }).boundingBox();
    expect(goal!.x + goal!.width, '목표 칸이 창 안에').toBeLessThanOrEqual(960);
    await shot('narrow-session');
    expect(errors).toEqual([]);
  } finally { await browser.close(); await web.close(); shop.kill(); pages.closeAllConnections(); pages.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}, 300_000);
