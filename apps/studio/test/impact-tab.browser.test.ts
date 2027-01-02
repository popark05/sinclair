// @vitest-environment node
// 변경 영향 탭을 실제 Chrome 에서(spec 0010): Studio 의 렌더러를 그대로 빌드해 띄우고, window.sinclair 뒤에는 실제 작업 프로세스의 계산과 실제 실행 관리자(기기 자리에는 지어낸 상점)를 붙인다. Electron 의 IPC 와 폴더 대화상자만 빠진다.
// 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>(지어낸 예시 상점뿐).
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { findBrowser, launchBrowser } from '@sinclair/engine-web';
import { EngineError, type Engine } from '@sinclair/protocol';
import { readScreenGraph } from '@sinclair/screen-graph';
import { createGraphReader } from '../src/worker/graph-reader.ts';
import { recheckWith, writeScreenTests } from '../src/worker/impact.ts';
import { createWorkerHost } from '../src/main/worker-host.ts';
import { createTestRunManager } from '../src/worker/test-runs.ts';
import { parseStudioRequest, type StudioEvent } from '../src/shared/studio-ipc.ts';
import { change, shop, ShopEngine, shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

const choice = findBrowser(process.env);
const keep = process.env.SINCLAIR_SHOT_KEEP;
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
    graphs: { list: () => ask({ kind: 'graph-list' }), load: (id) => ask({ kind: 'graph-load', id }), openDir: async () => null, shot: async () => null, log: async () => null },
    testRun: { stop: (runId) => ask({ kind: 'test-run-stop', runId }) },
    impact: {
      repo: async () => null, chooseRepo: (app, since) => ask({ kind: 'impact-repo', app, since }),
      analyze: (i) => ask({ kind: 'impact-analyze', ...i }), run: (i) => ask({ kind: 'impact-run', ...i }),
    },
  };
})()`;

/** 글자가 다 보이지 않는 버튼들: 글자의 폭이 버튼이나 그 안의 넘치면 감추는 칸보다 넓거나, 창 밖으로 나갔다. 말줄임표가 붙어도 글자의 폭은 그대로 재어진다 */
const CUT = `() => [...document.querySelectorAll('section[aria-label="변경 영향"] button')].filter((b) => b.offsetParent && b.textContent.trim()).flatMap((b) => {
  const range = document.createRange(), out = [], walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (!t.data.trim()) continue;
    range.selectNodeContents(t);
    const r = range.getBoundingClientRect();
    if (r.left < -1 || r.right > innerWidth + 1) out.push(t.data);
    for (let e = t.parentElement; e; e = e === b ? null : e.parentElement) {
      const c = e.getBoundingClientRect();
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' || (e === b || getComputedStyle(e).overflowX !== 'visible') && (r.left < c.left - 1 || r.right > c.right + 1)) { out.push(t.data); break; }
    }
  }
  return out;
})`;
/** Studio 가 허락하는 가장 좁은 창(960)부터 */
const WIDTHS = [960, 1100, 1440];

it.skipIf(!choice)('변경 영향 탭에서 저장소를 골라 확인할 화면을 보고, 그 화면의 테스트만 돌린다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-studio-impact-')), dist = path.join(dir, 'dist'), graphsDir = path.join(dir, 'graphs'), repo = path.join(dir, 'shop-app');
  const testsDir = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')); // 만든 파일의 '@sinclair/runner' 가 풀리게 리포 안에
  const git = (...args: string[]): void => { execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' }); };
  const write = (name: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
  fs.mkdirSync(path.join(graphsDir, 'g1'), { recursive: true }); fs.writeFileSync(path.join(graphsDir, 'g1/graph.json'), shopGraphText());
  fs.mkdirSync(repo); git('init', '-q', '-b', 'main');
  write('app/build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies { implementation(project(":orders"))\nimplementation(project(":saved")) }');
  write('app/src/main/kotlin/Main.kt', 'class Main'); write('orders/build.gradle.kts', ''); write('saved/build.gradle.kts', '');
  write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 내역") }'); write('orders/src/main/kotlin/Empty.kt', 'fun Empty() { Text("최근 주문이 없어요") }');
  git('add', '-A'); git('commit', '-q', '-m', '주문 화면');
  write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 기록") }'); write('saved/src/main/kotlin/Rules.kt', 'class Rules'); write('README.md', '안내');
  git('add', '-A'); git('commit', '-q', '-m', '주문 내역을 주문 기록으로');

  await build({ root: path.resolve(import.meta.dirname, '../src/renderer'), configFile: false, logLevel: 'silent', plugins: [react()], build: { outDir: dist, emptyOutDir: true, minify: false } });
  const pages = http.createServer((req, res) => {
    const rel = new URL(req.url ?? '/', 'http://x').pathname, file = path.join(dist, rel === '/' ? 'index.html' : path.normalize(rel));
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => pages.listen(0, '127.0.0.1', r));
  const browser = await launchBrowser(choice!, { headless: true });
  const worker = createWorkerHost({ node: process.execPath, script: path.resolve(import.meta.dirname, '../src/worker/index.ts') });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const emit = (e: StudioEvent): void => { void page.evaluate(`window.__emit(${JSON.stringify(e)})`).catch(() => {}); };
    const graphs = createGraphReader();
    // 바뀐 앱: 주문 내역의 제목이 달라졌다. 첫 실행 안내는 지난 폰이다
    const app = change({ ...shop(), start: { first: 'home', later: 'home' } }, 'orders', (n) => { if (n.text === '주문 내역') n.text = '주문 기록'; });
    let engine: () => Engine = () => new ShopEngine(app), attempts = 0;
    const runs = createTestRunManager({ engineFor: async () => engine(), agent: async () => { throw new Error('없음'); }, emit: (runId, payload) => { if (payload.type === 'event' && payload.event.type === 'attempt.started') attempts++; emit({ kind: 'test-run', runId, payload }); } });
    const answer = async (raw: unknown): Promise<unknown> => {
      const r = parseStudioRequest(raw);
      switch (r?.kind) {
        case 'graph-list': return graphs.list(graphsDir);
        case 'graph-load': return graphs.load(path.join(graphsDir, r.id!));
        case 'impact-repo': return worker.request({ ...r, repoDir: repo });
        case 'impact-analyze': return worker.request({ ...r, repoDir: repo, graphsDir });
        case 'impact-run': {
          const { graph } = await graphs.load(path.join(graphsDir, r.graph)), { files, kept } = await writeScreenTests({ graph, name: r.graph, testsDir, screens: r.screens, avoid: r.avoid });
          return { ...(await runs.start({ deviceId: r.deviceId, testsDir, file: files, traceDir: path.join(dir, 'traces'), recheck: recheckWith({ graph, avoid: r.avoid, kept, mask: (t) => t }) })), kept };
        }
        case 'test-run-stop': return runs.stop(r.runId) ?? null;
        default: throw new Error(`모르는 요청: ${JSON.stringify(raw)}`);
      }
    };
    await page.exposeFunction('__request', async (raw: unknown) => { try { return { value: await answer(raw) }; } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; } });
    await page.addInitScript(API);
    await page.goto(`http://127.0.0.1:${(pages.address() as AddressInfo).port}/`);
    const shot = async (what: string): Promise<void> => { if (keep) { fs.mkdirSync(keep, { recursive: true }); await page.screenshot({ path: path.join(keep, `impact-${what}.png`) }); } };
    const button = (name: string | RegExp) => page.getByRole('button', { name });
    /** 어느 창 너비에서도 버튼의 글자가 다 보인다 */
    const whole = async (what: string): Promise<void> => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await new Promise((r) => setTimeout(r, 300));
        await shot(`${what}-${width}`);
        expect(await page.evaluate(`(${CUT})()`), `${what}, 창 너비 ${width}: 잘린 버튼`).toEqual([]);
        expect(await overflow(), `${what}, 창 너비 ${width}: 옆으로 넘침`).toBeLessThanOrEqual(0);
      }
    };
    const overflow = async (): Promise<number> => await page.evaluate('document.documentElement.scrollWidth - innerWidth') as number;

    await page.getByText('변경 영향', { exact: true }).first().click();
    await button('폴더 고르기').waitFor();
    await whole('start');
    await button('폴더 고르기').click();
    await button('확인할 화면 고르기').waitFor();
    await whole('repo');
    // 재는 것이 잘린 버튼을 알아보는지: 하나를 억지로 좁혀 본다
    await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === '다른 폴더'); b.style.width = '40px'; })()`);
    expect(await page.evaluate(`(${CUT})()`)).toEqual(['다른 폴더']);
    await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === '다른 폴더'); b.style.width = ''; })()`);
    await button('확인할 화면 고르기').click();
    const found = page.getByRole('region', { name: '확인할 화면' });
    await found.waitFor();
    await whole('screens');
    expect(await found.getByRole('heading', { level: 2 }).textContent()).toBe('파일 3개가 바뀌었어요. 확인할 화면은 2개예요');
    const rows = found.getByRole('list', { name: '꼭 볼 화면' });
    expect(await rows.getByRole('checkbox').count()).toBe(2);
    expect(await overflow()).toBeLessThanOrEqual(0);

    await button('고른 화면 2개 테스트').click();
    const status = page.getByRole('status', { name: '테스트 상태' });
    await expect.poll(() => status.textContent(), { timeout: 60_000 }).toBe('끝났어요: 다름 1 · 같음 1. 바꾼 대로인지 봐 주세요');
    await whole('tested');
    expect(await rows.textContent()).toMatch(/‘주문 내역’ 글자가 안 보여요.*화면이 달라요.*같아요/s); // 깊은 화면(주문 내역)이 먼저다
    expect(fs.readdirSync(path.join(testsDir, 'screens/g1'))).toHaveLength(2);

    // 화면이 두 자리 수일 때: 주문 내역 화면이 열둘 더 있는 흐름으로 다시 고른다. 앞의 결과(트레이스 보기)와 나란히 있다
    const read = readScreenGraph(shopGraphText());
    if (!read.ok) throw new Error(read.errors.join());
    const g = read.value, like = g.screens.find((s) => s.title === '주문 내역')!, more = Array.from({ length: 12 }, (_, i) => ({ ...like, id: `s${50 + i}` }));
    fs.writeFileSync(path.join(graphsDir, 'g1/graph.json'), JSON.stringify({ ...g, screens: [...g.screens, ...more], moves: [...g.moves, ...more.flatMap((s) => g.moves.filter((m) => m.to === like.id).map((m) => ({ ...m, to: s.id })))] }));
    await button('확인할 화면 고르기').click();
    await button('고른 화면 13개 테스트').waitFor();
    await button('트레이스 보기').waitFor();
    await whole('many');

    // 도는 동안: 첫째는 기기를 쓸 수 없어 한 단계도 못 하고, 둘째는 기록대로라 같고, 셋째는 바뀐 화면이라 다르고, 넷째는 아직 돈다. 판정은 도는 동안에도 온다
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; }), was = new ShopEngine({ ...shop(), start: { first: 'home', later: 'home' } }), now = new ShopEngine(app);
    const pick = (): ShopEngine => (attempts === 2 ? was : now);
    const restart = async (t?: string): Promise<void> => { if (attempts === 1) throw new EngineError('device-unavailable', '기기에 연결할 수 없음'); if (attempts === 4) await held; await pick().session.restart(t); };
    attempts = 0;
    engine = () => new Proxy({} as Engine, { get: (_, k) => { const e = pick(), v = Reflect.get(e, k) as unknown; return k === 'session' ? { ...e.session, restart } : typeof v === 'function' ? v.bind(e) : v; } });
    await button('고른 화면 13개 테스트').click();
    const items = found.getByRole('listitem').filter({ has: page.getByRole('checkbox') });
    await expect.poll(async () => (await items.allTextContents()).slice(0, 5).map((t) => /(막힘|같아요|화면이 달라요|테스트 중)화면 흐름에서 보기$/.exec(t)?.[1] ?? ''), { timeout: 60_000 }).toEqual(['막힘', '같아요', '화면이 달라요', '테스트 중', '']);
    expect(await items.nth(0).textContent()).toContain('기기를 쓸 수 없어요');
    expect(await status.textContent()).toMatch(/^실행하고 있어요/);
    await whole('running');
    // 실행이 끝나는 순간에도 이미 보이던 결과가 비지 않는다: 화면이 바뀔 때마다 첫 줄을 본다
    await items.nth(0).evaluate((li: { ownerDocument: { body: unknown }; textContent: string }) => {
      const g = globalThis as unknown as { __gaps: string[]; __looks: number; MutationObserver: new (f: () => void) => { observe(n: unknown, o: object): void } };
      g.__gaps = []; g.__looks = 0;
      new g.MutationObserver(() => { g.__looks++; if (!li.textContent.includes('막힘')) g.__gaps.push(li.textContent); }).observe(li.ownerDocument.body, { childList: true, subtree: true, characterData: true });
    });
    await button('중지').click();
    release();
    await expect.poll(() => status.textContent(), { timeout: 30_000 }).toMatch(/^끝났어요/);
    expect(await page.evaluate('__looks')).toBeGreaterThan(0);
    expect(await page.evaluate('__gaps')).toEqual([]);
    expect(await items.nth(0).textContent()).toMatch(/기기를 쓸 수 없어요.*막힘/s);
    engine = () => new ShopEngine(app);
    fs.writeFileSync(path.join(graphsDir, 'g1/graph.json'), shopGraphText());
    await button('확인할 화면 고르기').click();
    await button('고른 화면 2개 테스트').waitFor();

    await page.setViewportSize({ width: 960, height: 640 });
    expect(await overflow()).toBeLessThanOrEqual(0);
    await shot('narrow');
    // 좁은 창에서도 이름과 까닭을 읽을 폭이 남고, 버튼은 창 안에 있다
    const [text, open] = await Promise.all([rows.getByText(/^바뀐 파일의 글자가/).first().boundingBox(), button('주문 내역: 화면 흐름에서 보기').boundingBox()]);
    expect(text!.width).toBeGreaterThan(200);
    expect(text!.x + text!.width).toBeLessThanOrEqual(open!.x);
    expect(open!.x + open!.width).toBeLessThanOrEqual(960);
    await button('주문 내역: 화면 흐름에서 보기').click();
    await page.getByLabel('화면 흐름 옆 칸').getByRole('heading', { name: '주문 내역' }).waitFor(); // 그 화면이 골라져 있다
    await shot('on-map');
    expect(errors).toEqual([]);
  } finally { await browser.close(); await worker.stop(); pages.closeAllConnections(); pages.close(); for (const d of [dir, testsDir]) fs.rmSync(d, { recursive: true, force: true }); }
}, 180_000);
