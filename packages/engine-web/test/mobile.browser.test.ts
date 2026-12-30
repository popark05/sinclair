// @vitest-environment node
// 휴대폰 흉내(spec 0004): 화면 크기·배율·터치·사용자 에이전트가 페이지에 보이고, 트리의 자리와 누르는 자리와 그림의 크기가 맞는다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { createWebEngine, findBrowser, type WebEngine, type WebEngineOptions } from '../src/index.ts';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const page = (body: string, head = '<meta name="viewport" content="width=device-width, initial-scale=1">'): string => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><head>${head}<style>body{margin:0}@media (max-width:600px){.wide{display:none}}</style></head><body>${body}</body></html>`)}`;
/** 받은 이벤트를 화면에 적는 페이지 */
const EVENTS = page(`<button id="b" style="position:absolute;left:100px;top:1200px;width:120px;height:60px">담기</button><p class="wide">넓은 화면 메뉴</p><h1 id="out">없음</h1>
<script>const seen=[];for(const t of ['touchstart','touchend','click','mousedown'])document.getElementById('b').addEventListener(t,()=>{seen.push(t);document.getElementById('out').textContent=seen.join(' ')});
document.body.style.height='2000px';</script>`);
const ENV = page(`<h1 id="out"></h1><script>document.getElementById('out').textContent=[innerWidth,devicePixelRatio,navigator.maxTouchPoints>0,/Mobile/.test(navigator.userAgent)].join(' ')</script>`);
const pngSize = (png: Uint8Array): number[] => { const v = new DataView(png.buffer, png.byteOffset); return [v.getUint32(16), v.getUint32(20)]; };
const flat = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(flat)];

describe.skipIf(!findBrowser(process.env))('engine-web 휴대폰 흉내', () => {
  let engine: WebEngine | undefined;
  afterEach(async () => { await engine?.dispose(); engine = undefined; });
  const open = async (url: string, o: WebEngineOptions = { mobile: true }): Promise<WebEngine> => { engine = await createWebEngine({ startUrl: url, settleChangeMs: 200, settleQuietMs: 100, ...o }); await engine.session.open(url); return engine; };
  const heading = async (e: WebEngine): Promise<string | undefined> => (await e.locate({ role: 'heading' }))[0]?.name;

  it('페이지가 휴대폰으로 안다. 주지 않으면 데스크톱 그대로다', async () => {
    expect(await heading(await open(ENV))).toBe('390 1 true true');
    await engine!.dispose();
    expect(await heading(await open(ENV, { mobile: true, viewport: { width: 360, height: 740 }, scale: 3 }))).toBe('360 3 true true');
    await engine!.dispose();
    expect(await heading(await open(ENV, {}))).toBe('1280 1 false false');
  });

  it.each([1, 3])('배율 %i: 화면 밖 버튼을 보이게 옮겨 손가락으로 누르고, 자리와 그림은 CSS px 다', async (scale) => {
    const e = await open(EVENTS, { mobile: true, scale });
    const before = (await e.locate({ role: 'button' }))[0]!;
    expect(before.rect).toEqual({ x: 100, y: 1200, width: 120, height: 60 });
    await e.perform(before.ref, 'tap');
    expect(await heading(e)).toMatch(/^touchstart touchend .*click$/);
    const seen = await e.observe({ pixels: true });
    expect(pngSize(seen.pixels!)).toEqual([390, 844]);
    expect(seen.root.rect).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    const after = flat(seen.root).find((n) => n.role === 'button')!.rect!;
    expect(after.y).toBeGreaterThanOrEqual(0);
    expect(after.y).toBeLessThan(844);
    // 트리의 자리를 그대로 눌러도 그 버튼이다
    await e.performAt(after.x + after.width / 2, after.y + after.height / 2, 'tap');
    expect((await heading(e))!.match(/click/g)).toHaveLength(2);
    expect(flat(seen.root).some((n) => n.text === '넓은 화면 메뉴')).toBe(false);
  });

  it('휴대폰에 맞추지 않은 페이지(축소돼 보임)에서도 버튼도, 트리의 그 자리도 눌린다', async () => {
    const e = await open(page('<h1 id="out">0</h1><div style="width:980px;height:300px"></div><button style="width:300px;height:120px;margin-left:500px" onclick="document.getElementById(\'out\').textContent+=1">가기</button>', ''));
    const b = (await e.locate({ role: 'button' }))[0]!, r = b.rect!;
    expect(r.x + r.width).toBeLessThanOrEqual(390); // 축소된 자리다
    await e.perform(b.ref, 'tap');
    expect(await heading(e)).toBe('01');
    await e.performAt(r.x + r.width / 2, r.y + r.height / 2, 'tap');
    expect(await heading(e), JSON.stringify(r)).toBe('011');
  });

  it('길게 누르기와 끌기도 손가락으로 간다', async () => {
    const e = await open(page(`<h1 id="out">없음</h1><div style="width:300px;height:300px" id="d"><button>판</button></div><script>let t=0;const d=document.getElementById('d'),o=document.getElementById('out');
d.addEventListener('touchstart',()=>{t=Date.now()});d.addEventListener('touchmove',()=>{o.dataset.m=1});for(const e of ['touchend','touchcancel'])d.addEventListener(e,()=>{o.textContent=(Date.now()-t>=700?'길게':'짧게')+(o.dataset.m?' 끌기':'')});</script>`));
    const b = (await e.locate({ role: 'button' }))[0]!;
    await e.perform(b.ref, 'long_press');
    expect(await heading(e)).toBe('길게');
    await e.performAt(b.rect!.x + 5, b.rect!.y + 5, 'drag_to', { x: b.rect!.x + 5, y: b.rect!.y + 150 });
    expect(await heading(e)).toMatch(/끌기$/);
  });

  it('reset 으로 새로 연 화면도 휴대폰이다', async () => {
    const e = await open(ENV);
    await e.session.reset();
    expect(await heading(e)).toBe('390 1 true true');
  });
});
