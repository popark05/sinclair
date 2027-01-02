// @vitest-environment node
// 실패를 화면으로 보기(spec 0010)를 실제 Chrome 에서: 지어낸 상점을 탐색해 그림까지 남기고, 앱을 고친 뒤 실제 실행 관리자로 돌려, Studio 의 렌더러가 두 화면과 번호를 제자리에 그리는지 본다.
// 상점의 그림은 트리를 같은 Chrome 으로 그린 것이다(지어낸 앱뿐). 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>.
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { findBrowser, launchBrowser } from '@sinclair/engine-web';
import { exploreApp } from '@sinclair/explorer';
import { EngineError, type Observation, type ObserveOptions, type SemanticNode } from '@sinclair/protocol';
import { graphId } from '@sinclair/screen-graph';
import { ShopApp } from '../../../packages/explorer/src/testing/apps.ts';
import { createGraphReader } from '../src/worker/graph-reader.ts';
import { recheckWith, writeScreenTests } from '../src/worker/impact.ts';
import { traceShot } from '../src/worker/trace-reader.ts';
import { createTestRunManager } from '../src/worker/test-runs.ts';
import { parseStudioRequest, type ImpactView, type StudioEvent } from '../src/shared/studio-ipc.ts';

const choice = findBrowser(process.env), keep = process.env.SINCLAIR_SHOT_KEEP;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
/** 페이지 안에서 도는 코드(글로 준다): preload 의 StudioApi 자리 */
const API = `(() => {
  const ask = (r) => window.__request(r).then((a) => { if (a.error) throw new Error(a.error); return a.value; });
  const none = () => () => {}, listeners = new Set();
  window.__emit = (e) => { for (const l of listeners) l(e); };
  window.sinclair = {
    getWorkerStatus: async () => ({ state: 'ready', node: 'v24', pid: 1 }), onWorkerStatus: none, connection: async () => ({ mode: 'own', detail: '' }), agentStatus: async () => ({ ready: false, reason: '없음' }),
    getSettings: async () => ({ controlPlane: 'http://127.0.0.1:1', testsDir: '/tests' }), openRequests: async () => [], foregroundApp: async () => null, snapshot: async () => { throw new Error('없음'); },
    listDevices: async () => [{ id: 'DEVICE0001', platform: 'android', model: '예시폰', osVersion: '16', state: 'device' }],
    onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    graphs: { list: () => ask({ kind: 'graph-list' }), load: (id) => ask({ kind: 'graph-load', id }), openDir: async () => null, shot: (handle, screen) => ask({ kind: 'graph-shot', handle, screen }), log: async () => null },
    trace: { load: (runId) => ask({ kind: 'trace-load', runId }), openDir: async () => null, file: async () => null, shot: (runId, attemptId, step) => ask({ kind: 'trace-shot', runId, attemptId, step }) },
    testRun: { stop: (runId) => ask({ kind: 'test-run-stop', runId }) },
    impact: {
      repo: async () => ({ dir: '/code/shop', branch: 'main', head: { id: '${'1'.repeat(40)}', subject: '주문 화면 고침', at: '2027-01-02T00:00:00Z' }, commits: [{ id: '${'1'.repeat(40)}', subject: '주문 화면 고침', at: '2027-01-02T00:00:00Z' }, { id: '${'2'.repeat(40)}', subject: '처음', at: '2027-01-01T00:00:00Z' }], dirty: false }), chooseRepo: async () => null,
      analyze: (i) => ask({ kind: 'impact-analyze', ...i }), run: (i) => ask({ kind: 'impact-run', ...i }),
    },
  };
})()`;

/** 트리를 그림으로: 단추는 둥근 상자, 글자는 글자로 */
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const html = (root: SemanticNode): string => {
  const draw = (n: SemanticNode): string => {
    const r = n.rect ?? { x: 0, y: 0, width: 0, height: 0 }, on = n.states?.selected || n.states?.checked, words = n.value ?? n.text ?? n.name ?? '';
    const look = n.role === 'text' ? 'color:#22302a' : ['button', 'tab', 'checkbox'].includes(n.role) ? `background:${n.states?.disabled ? '#e3e6e4' : on ? '#2f6b4f' : '#dcebe2'};color:${on ? '#fff' : '#1f4a36'};border-radius:30px;justify-content:center` : n.role === 'textbox' ? 'background:#fff;border:3px solid #9fb3a8;border-radius:24px;padding:0 30px' : '';
    return `<div style="position:absolute;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;display:flex;align-items:center;box-sizing:border-box;font:44px sans-serif;white-space:nowrap;overflow:hidden;${look}">${esc(words)}</div>${(n.children ?? []).map(draw).join('')}`;
  };
  return `<body style="margin:0;background:#f6efe6;zoom:${1 / 3}">${draw(root)}</body>`;
};

it.skipIf(!choice)('실패한 화면을 펼치면 기대한 화면과 나온 화면이 나란히 있고, 다른 곳의 번호가 그 자리에 있다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-studio-scenes-')), dist = path.join(dir, 'dist'), graphsDir = path.join(dir, 'graphs'), traces = path.join(dir, 'traces');
  const testsDir = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')); // 만든 파일의 '@sinclair/runner' 가 풀리게 리포 안에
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
    const easel = await browser.newPage({ viewport: { width: 360, height: 780 } });
    let painting: Promise<unknown> = Promise.resolve();
    const paint = (root: SemanticNode): Promise<Uint8Array> => { const p = painting.then(async () => { await easel.setContent(html(root)); return new Uint8Array(await easel.screenshot()); }); painting = p; return p; };
    class Painted extends ShopApp {
      constructor(private readonly each?: (screen: string, n: SemanticNode) => SemanticNode[], private readonly gone: () => boolean = () => false) {
        super();
        const { restart } = this.session;
        Object.assign(this.session, { restart: async (t?: string) => { if (this.gone()) throw new EngineError('device-unavailable', '기기에 연결할 수 없음'); await restart(t); } });
      }
      override nodes(screen: string): SemanticNode[] { return super.nodes(screen).flatMap((n) => this.each?.(screen, n) ?? [n]); }
      override async observe(o?: ObserveOptions): Promise<Observation> { const seen = await super.observe(o); return o?.pixels ? { ...seen, pixels: await paint(seen.root) } : seen; }
    }
    // 탐색: 그림도 남긴다
    const at = path.join(graphsDir, 'g1');
    fs.mkdirSync(path.join(at, 'screens'), { recursive: true });
    const { graph } = await exploreApp({ engine: new Painted(), platform: 'android', app: 'com.example.shop', name: '예시 상점', settleMs: 0, maxSteps: 400, saveScreenshot: async (rel, png) => { fs.writeFileSync(path.join(at, rel), png); } });
    fs.writeFileSync(path.join(at, 'graph.json'), JSON.stringify(graph));
    const by = (title: string) => graph.screens.find((s) => s.title === title)!;
    const [orders, results, saved, licenses, settings] = ['주문 내역', '검색 결과', '찜한 상품', '오픈소스 라이선스', '알림 설정'].map(by) as [typeof graph.screens[0], typeof graph.screens[0], typeof graph.screens[0], typeof graph.screens[0], typeof graph.screens[0]];
    const reason = (evidence: string) => ({ file: 'orders/src/main/kotlin/Orders.kt', module: 'orders', level: 'high' as const, evidence: [evidence] });
    const order = [orders, licenses, saved, results, settings];
    const view: ImpactView = {
      graphId: graphId(graph), graph, check: order.map((s) => ({ id: s.id, level: 'high' as const })),
      impact: { schema: 'ci-1', base: '2'.repeat(40), head: 'HEAD', changed: ['orders/src/main/kotlin/Orders.kt'], screens: order.map((s) => ({ id: s.id, title: s.title, level: 'high' as const, path: [], reachable: true, reasons: [reason(s === saved ? '다른 글자' : s.title)] })), unmapped: [], ignored: [], wholeApp: [] },
    };
    // 앱을 고쳤다: 주문 내역의 제목이 바뀌고 버튼이 생겼고, 내 정보에서 라이선스로 가는 버튼이 없어졌고, 찜한 상품의 문구가 바뀌었다. 다섯째에서 기기가 끊겼다
    const words = (n: SemanticNode): string => n.name ?? n.text ?? n.children?.map(words).join(' ') ?? '';
    let attempts = 0;
    const app = new Painted((s, n) => {
      if (s === 'orders' && words(n) === '주문 내역') return [{ ...n, text: '주문 기록' }, { ref: '@90', role: 'button', text: '정렬', rect: { x: 760, y: 420, width: 272, height: 120 } }];
      if (s === 'me' && words(n).includes('오픈소스 라이선스')) return [];
      if (s === 'saved' && words(n) === '아직 찜한 상품이 없어요') return [{ ...n, text: '마음에 든 상품을 모아 보세요' }];
      return [n];
    }, () => attempts >= order.length);
    app.launch(true); app.launch(false);
    (app as unknown as { firstRun: boolean }).firstRun = false;

    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const emit = (e: StudioEvent): void => { void page.evaluate(`window.__emit(${JSON.stringify(e)})`).catch(() => {}); };
    const graphs = createGraphReader();
    const runs = createTestRunManager({ engineFor: async () => app, agent: async () => { throw new Error('없음'); }, emit: (runId, payload) => { if (payload.type === 'event' && payload.event.type === 'attempt.started') attempts++; emit({ kind: 'test-run', runId, payload }); } });
    const answer = async (raw: unknown): Promise<unknown> => {
      const r = parseStudioRequest(raw);
      switch (r?.kind) {
        case 'graph-list': return graphs.list(graphsDir);
        case 'graph-load': return graphs.load(path.join(graphsDir, r.id!));
        case 'graph-shot': return graphs.shot(r.handle, r.screen);
        case 'trace-shot': return traceShot(traces, r);
        case 'impact-analyze': return view;
        case 'impact-run': {
          const { files, kept } = await writeScreenTests({ graph, name: r.graph, testsDir, screens: r.screens, avoid: r.avoid });
          return { ...(await runs.start({ deviceId: r.deviceId, testsDir, file: files, traceDir: traces, recheck: recheckWith({ graph, avoid: r.avoid, kept, mask: (t) => t }) })), kept };
        }
        default: throw new Error(`모르는 요청: ${JSON.stringify(raw)}`);
      }
    };
    await page.exposeFunction('__request', async (raw: unknown) => { try { return { value: await answer(raw) }; } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; } });
    await page.addInitScript(API);
    await page.goto(`http://127.0.0.1:${(pages.address() as AddressInfo).port}/`);
    const shot = async (what: string): Promise<void> => { if (keep) { fs.mkdirSync(keep, { recursive: true }); await page.screenshot({ path: path.join(keep, `scenes-${what}.png`) }); } };
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const panel = (name: string) => page.getByRole('listitem', { name: `${name}: 화면으로 보기` });
    await page.getByText('변경 영향', { exact: true }).first().click();
    await button('확인할 화면 고르기').click();
    // 줄마다 오른쪽에 보인 말을 모두 적어 둔다: 판정 직전에 러너의 '실패' 가 스치지 않는지
    await page.evaluate(`(() => {
      const region = document.querySelector('[aria-label="확인할 화면"]'), seen = window.__said = {};
      const read = () => { for (const li of region.querySelectorAll('li')) { const b = li.querySelector('button[aria-label$=": 화면 흐름에서 보기"]'); const t = b && b.previousElementSibling && b.previousElementSibling.textContent; if (!t) continue; const name = b.getAttribute('aria-label').split(':')[0], list = seen[name] ??= []; if (list.at(-1) !== t) list.push(t); } };
      new MutationObserver(read).observe(region, { subtree: true, childList: true, characterData: true });
    })()`);
    await button('고른 화면 5개 테스트').click();
    const status = page.getByRole('status', { name: '테스트 상태' });
    await expect.poll(() => status.textContent(), { timeout: 60_000 }).toBe('끝났어요: 다름 1 · 문구 다름 1 · 못 감 1 · 같음 1 · 막힘 1. 바꾼 대로인지 봐 주세요');
    const said = await page.evaluate('window.__said') as Record<string, string[]>; // 기기를 못 쓴 것은 '테스트 중' 을 그릴 틈 없이 끝나기도 한다
    expect(Object.fromEntries(Object.entries(said).map(([name, list]) => [name, list.filter((t) => t !== '테스트 중')]))).toEqual({ '주문 내역': ['화면이 달라요'], '오픈소스 라이선스': ['못 갔어요'], '찜한 상품': ['문구가 달라요'], '검색 결과': ['같아요'], '알림 설정': ['막힘'] });
    /** 번호가 붙은 상자가 그림의 그 자리(0~1)에 있나 */
    const boxes = async (name: string): Promise<string[]> => await panel(name).evaluate((li: unknown) => [...(li as { querySelectorAll(q: string): Iterable<{ textContent: string; closest(q: string): { querySelector(q: string): { alt: string; getBoundingClientRect(): { x: number; y: number; width: number; height: number } } }; getBoundingClientRect(): { x: number; y: number; width: number; height: number } }> }).querySelectorAll('.is-box')].map((b) => {
      const img = b.closest('.is-frame').querySelector('img'), f = img.getBoundingClientRect(), r = b.getBoundingClientRect();
      return `${b.textContent} ${img.alt.split(':')[0]} ${Math.round(((r.x - f.x) / f.width) * 1080)},${Math.round(((r.y - f.y) / f.height) * 2340)}`;
    }));
    const pictures = (name: string) => panel(name).getByRole('img', { name: /화면:/ });
    const spots = (name: string) => panel(name).getByRole('list', { name: '다른 곳' }).getByRole('listitem');

    // 봐야 할 첫 화면이 펼쳐져 있다. 어느 창 너비에서도 두 화면이 나란하고 옆으로 넘치지 않는다
    for (const width of [960, 1100, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect.poll(() => pictures('주문 내역').count(), { timeout: 10_000 }).toBe(2);
      await new Promise((r) => setTimeout(r, 300));
      const [a, b] = [(await pictures('주문 내역').nth(0).boundingBox())!, (await pictures('주문 내역').nth(1).boundingBox())!];
      expect(Math.abs(a.y - b.y), `창 너비 ${width}: 나란하지 않다`).toBeLessThan(2);
      expect(b.x).toBeGreaterThan(a.x + a.width);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate('document.documentElement.scrollWidth - innerWidth')).toBeLessThanOrEqual(0);
      await panel('주문 내역').evaluate((li: unknown) => (li as { scrollIntoView(o: object): void }).scrollIntoView({ block: 'center' }));
      await shot(`changed-${width}`);
    }
    expect(await spots('주문 내역').allTextContents()).toEqual(['1‘주문 내역’ 글자가 안 보여요', '2‘주문 기록’ 글자가 새로 보여요', '3‘정렬’ 버튼이 새로 보여요']);
    const title = orders.elements.find((e) => e.text === '주문 내역')!.rect!, near = (no: number, side: string, x: number, y: number) => expect.stringMatching(new RegExp(`^${no} ${side} (${[x - 2, x - 1, x, x + 1, x + 2].join('|')}),(${Array.from({ length: 11 }, (_, i) => y - 5 + i).join('|')})$`));
    expect(await boxes('주문 내역')).toEqual([near(1, '기대한 화면', title.x, title.y), near(2, '나온 화면', title.x, title.y), near(3, '나온 화면', 760, 420)]);
    expect(await panel('주문 내역').textContent()).toContain('앱이 바뀐 것 같아요');

    const open = async (name: string): Promise<void> => { await button(`${name}: 화면으로 보기`).click(); await expect.poll(() => panel(name).getByRole('img').count(), { timeout: 10_000 }).toBeGreaterThan(1); await new Promise((r) => setTimeout(r, 400)); await panel(name).evaluate((li: unknown) => (li as { scrollIntoView(o: object): void }).scrollIntoView({ block: 'center' })); await shot(name); };
    await open('오픈소스 라이선스');
    expect(await panel('주문 내역').count()).toBe(0); // 한 번에 하나
    const stops = panel('오픈소스 라이선스').getByRole('list', { name: '가는 길' }).getByRole('button');
    expect((await stops.allTextContents()).map((t) => t.trim())).toEqual(['지나감탐색할 때 사진오늘의 상품', '여기서 멈춤내 정보', '못 감탐색할 때 사진오픈소스 라이선스']);
    expect(await spots('오픈소스 라이선스').allTextContents()).toEqual(['1‘오픈소스 라이선스’ 버튼이 안 보여요']);
    await stops.nth(0).click();
    expect(await panel('오픈소스 라이선스').textContent()).toContain('앱을 켜고 바로 지나간 화면이라 사진을 남기지 않았어요');
    await shot('start');
    await open('찜한 상품');
    expect(await panel('찜한 상품').textContent()).toContain('왜 다른지는 확실하지 않아요');
    await open('검색 결과');
    expect(await boxes('검색 결과')).toEqual([]);
    expect(await button('알림 설정: 화면으로 보기').count()).toBe(0); // 기기를 못 쓴 것에는 펼칠 화면이 없다
    await page.emulateMedia({ colorScheme: 'dark' });
    await open('주문 내역');
    expect(errors).toEqual([]);
  } finally { await browser.close(); pages.closeAllConnections(); pages.close(); for (const d of [dir, testsDir]) fs.rmSync(d, { recursive: true, force: true }); }
}, 180_000);
