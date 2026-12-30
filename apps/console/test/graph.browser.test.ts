// @vitest-environment node
// 화면 그래프를 실제 Chrome 에 그려 본다(spec 0009): jsdom 은 배치를 하지 않아 카드가 겹치거나 화면 밖에 있어도 모른다. 브라우저가 없으면 건너뛴다.
// 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>. 그림은 모두 지어낸 예시 상점의 것이다.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { startControlPlane } from '@sinclair/control-plane';
import { findBrowser, launchBrowser } from '@sinclair/engine-web';
import { graphTests, graphUpload, runOnce } from '@sinclair/runner-agent';
import { readScreenGraph } from '@sinclair/screen-graph';
import type { GraphScreen } from '@sinclair/protocol';
import { change, shop, ShopEngine, shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

const choice = findBrowser(process.env);
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('\n'));
const graph = read.value, orders = graph.screens.find((s) => s.title === '주문 내역')!;
const keep = process.env.SINCLAIR_SHOT_KEEP;

/** 기록된 요소를 자리에 그린 휴대폰 화면 */
const phonePage = (s: GraphScreen): string => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff;font:36px sans-serif">${s.elements.filter((e) => e.rect && !e.does?.includes('scroll')).map((e) => `<div style="position:absolute;box-sizing:border-box;overflow:hidden;left:${e.rect!.x}px;top:${e.rect!.y}px;width:${e.rect!.width}px;height:${e.rect!.height}px;padding:8px;${e.does?.length ? 'border:2px solid #999;border-radius:16px' : ''}">${(e.name ?? e.text ?? '').replace(/[<&]/g, '')}</div>`).join('')}`;
type Box = { id: string; x: number; y: number; w: number; h: number };
/** 페이지 안에서 도는 코드: 패키지는 DOM 타입을 쓰지 않아 글로 준다 */
const BOXES = `(sel) => [...document.querySelectorAll(sel)].map((c) => { const r = c.getBoundingClientRect(); return { id: c.getAttribute('data-screen') || '', x: r.x, y: r.y, w: r.width, h: r.height }; })`;
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;

it.skipIf(!choice)('카드가 겹치지 않고 모두 한 화면에 들어오고, 실패한 화면을 누르면 상세가 열린 채 그 카드도 보인다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-browser-')), quiet = (): void => {};
  await build({ root: path.resolve(import.meta.dirname, '..'), logLevel: 'silent', build: { outDir: path.join(dir, 'console'), emptyOutDir: true } });
  const cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'unused', consoleDir: path.join(dir, 'console') });
  const browser = await launchBrowser(choice!, { headless: true });
  try {
    const url = `http://127.0.0.1:${cp.server.port}`;
    fs.mkdirSync(path.join(dir, 'screens'));
    fs.writeFileSync(path.join(dir, 'graph.json'), shopGraphText());
    const phone = await browser.newPage();
    for (const s of graph.screens) { await phone.setViewportSize(s.size!); await phone.setContent(phonePage(s)); await phone.screenshot({ path: path.join(dir, s.screenshot!) }); }
    fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
    fs.symlinkSync(path.resolve(import.meta.dirname, '../../../packages/runner'), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
    expect(await graphUpload(['--control-plane', url, '--graph', dir], {}, quiet)).toBe(0);
    await graphTests(['--graph', dir, '--out', path.join(dir, 'tests')], {}, quiet);
    await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: 'c', build: '1.2', targets: ['android'] }) });
    const app = change(shop(), 'orders', (n) => { if (n.text === '최근 주문이 없어요') n.text = '주문한 상품이 없어요'; });
    await runOnce({ controlPlane: url, cycle: 'c', target: 'android', tests: path.join(dir, 'tests'), engine: 'fake', timeoutMs: 300, cache: 'off', trace: 'off', spool: path.join(dir, 'spool'), helperCache: path.join(dir, 'helper') }, { log: quiet, createEngine: async () => ({ engine: new ShopEngine(app), dispose: async () => {} }) });

    for (const [name, width, height] of [['wide', 1440, 900], ['narrow', 900, 900], ['phone', 390, 844]] as const) {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const boxes = async (sel: string): Promise<Box[]> => await page.evaluate(`(${BOXES})(${JSON.stringify(sel)})`) as Box[];
      const shot = async (what: string): Promise<void> => { if (keep) { fs.mkdirSync(keep, { recursive: true }); await page.screenshot({ path: path.join(keep, `graph-${name}-${what}.png`) }); } };
      await page.goto(`${url}/console/graphs`);
      await page.getByRole('table', { name: '화면 그래프' }).getByRole('link').first().click();
      await page.getByLabel('실패한 화면').waitFor();
      await page.waitForFunction(`[...document.querySelectorAll('.sg-card img')].length === 10 && [...document.querySelectorAll('.sg-card img')].every((i) => i.complete && i.naturalWidth > 0)`);
      await shot('all');
      const [view] = await boxes('.sg-viewport'), cards = await boxes('.sg-card');
      expect(cards.length, name).toBe(graph.screens.length + 1); // 앱 밖 포함
      const inside = (c: Box): boolean => c.x >= view!.x - 1 && c.y >= view!.y - 1 && c.x + c.w <= view!.x + view!.w + 1 && c.y + c.h <= view!.y + view!.h + 1;
      expect(cards.filter((c) => !inside(c)).map((c) => c.id), `${name}: 화면 밖 카드`).toEqual([]);
      expect(cards.flatMap((a, i) => cards.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.id}-${b.id}`)), `${name}: 겹친 카드`).toEqual([]);

      await page.getByLabel('실패한 화면').getByRole('button').click();
      await page.getByRole('complementary').waitFor();
      await page.waitForTimeout(500); // 카드로 옮겨 가는 움직임
      await shot('failed');
      const [card] = await boxes(`[data-screen="${orders.id}"]`), [panel] = await boxes('.sg-panel'), [now] = await boxes('.sg-viewport');
      expect(overlap(card!, now!), `${name}: 고른 카드가 보이지 않음 ${JSON.stringify([card, now])}`).toBe(true);
      expect((await boxes('.sg-card')).filter((c) => c.x < now!.x - 1 || c.y < now!.y - 1 || c.x + c.w > now!.x + now!.w + 1 || c.y + c.h > now!.y + now!.h + 1).map((c) => c.id), `${name}: 상세에 가린 카드`).toEqual([]);
      expect(overlap(card!, panel!) && card!.x > now!.x + now!.w, name).toBe(false);
      expect(await page.evaluate('document.documentElement.scrollWidth - innerWidth'), `${name}: 옆으로 넘침`).toBeLessThanOrEqual(0);
      expect(errors, name).toEqual([]);
      await page.close();
    }
  } finally { await browser.close(); await cp.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}, 180_000);
