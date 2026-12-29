// @vitest-environment node
// 계약 밖 wheel(x, y, dx, dy)(Studio 웹 기기의 드래그 = 스크롤, studio-web 01): 그 자리에서 마우스 휠, 화면이 움직이면 트리 rect 가 바뀐다.
import * as http from 'node:http';
import { describe, it, expect, afterAll } from 'vitest';
import { createWebEngine, findBrowser } from '../src/index.ts';

const page = `data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><html lang="ko"><body style="margin:0"><h1 style="margin-top:2000px">바닥</h1></body></html>')}`;

describe.skipIf(!findBrowser(process.env))('engine-web wheel', () => {
  let engine: Awaited<ReturnType<typeof createWebEngine>> | undefined;
  afterAll(async () => { await engine?.dispose(); });
  it('아래로 휠하면 아래 노드가 위로 올라온다', async () => {
    engine = await createWebEngine({ startUrl: page });
    await engine.session.open(page);
    const y = async () => (await engine!.locate({ role: 'heading', name: '바닥' }))[0]!.rect!.y;
    const before = await y();
    await engine.wheel(640, 400, 0, 1500);
    expect(await y()).toBeLessThan(before - 1000);
  }, 30_000);
});

// 시작 URL 없는 엔진(Studio 웹 기기, studio-web 04): 러너가 테스트마다 session.open() 을 부른다 — 모바일이 앱 없이 홈으로 가듯 실패하지 않고 지금 페이지에 머문다.
// restart() 는 지금 페이지를 새 탭으로
describe.skipIf(!findBrowser(process.env))('engine-web 시작 URL 없음', () => {
  it('open() 은 지금 페이지 그대로, restart() 는 지금 페이지를 새 탭으로', async () => {
    const e = await createWebEngine({});
    try {
      await e.session.open(); // 빈 탭: 할 일 없음
      await e.session.open(page);
      await e.session.open();
      expect((await e.observe()).location).toBe(page);
      await e.session.restart();
      expect((await e.observe()).location).toBe(page);
    } finally { await e.dispose(); }
  }, 30_000);
});

// 그림을 보내도 되는 화면인가(screen-vision 05): 앱은 그림 뒤의 주소에서. http(s) 가 아닌 페이지(file:)는 앱을 모르는 것으로
describe.skipIf(!findBrowser(process.env))('engine-web 앞 화면', () => {
  it('foreground 는 요청했을 때만, 웹은 origin 이고 화면 키보드는 없다', async () => {
    const server = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<button>저장</button>'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const e = await createWebEngine({ startUrl: page });
    try {
      await e.session.open(page);
      expect((await e.observe({ pixels: true, foreground: true })).foreground).toEqual({ keyboardShown: false });
      await e.session.open(`${origin}/shop?q=1`);
      const o = await e.observe({ pixels: true, foreground: true });
      expect(o).toMatchObject({ atomic: false, foreground: { app: origin, keyboardShown: false } });
      expect(await e.observe({ pixels: true })).not.toHaveProperty('foreground');
    } finally { await e.dispose(); server.closeAllConnections(); server.close(); }
  }, 30_000);
});

// 탭 교체와 겹친 조작(recording-edit 05 에서 드러남): Studio 패널의 클릭이 화면 변화를 기다리는(최대 1초) 사이 세션이 restart 로 탭을 닫으면
// 그 클릭이 '닫힌 탭' 오류로 실패했다 — 클릭은 이미 했으니 기다리기만 그만둔다
describe.skipIf(!findBrowser(process.env))('engine-web 탭 교체와 겹친 조작', () => {
  it('performAt 의 변화 기다림 중 restart 가 탭을 바꿔도 performAt 은 실패하지 않는다', async () => {
    const e = await createWebEngine({ startUrl: page });
    try {
      await e.session.open(page);
      const tap = e.performAt(5, 5, 'tap'); // 바뀌지 않는 자리 — settleChangeMs(1초) 동안 기다린다
      await new Promise((r) => setTimeout(r, 150));
      await e.session.restart();
      await expect(tap).resolves.toBeUndefined();
    } finally { await e.dispose(); }
  }, 30_000);
});

// 실시간 화면(live-stream 03): CDP screencast 로 JPEG 프레임 — 화면이 바뀌면 프레임이 오고, restart 로 탭이 바뀌어도 이어진다
describe.skipIf(!findBrowser(process.env))('engine-web screencast', () => {
  it('JPEG 프레임(뷰포트 크기 메타)과 탭이 바뀐 뒤에도 이어짐, 멈추면 더 오지 않는다', async () => {
    const e = await createWebEngine({ startUrl: page });
    try {
      await e.session.open(page);
      const frames: Array<{ jpeg: Uint8Array; width: number; height: number }> = [];
      const stop = await e.screencast((f) => frames.push(f));
      await e.wheel(640, 400, 0, 600);
      for (let i = 0; i < 40 && frames.length < 1; i++) await new Promise((r) => setTimeout(r, 50));
      expect(frames.length).toBeGreaterThan(0);
      expect([...frames[0]!.jpeg.slice(0, 2)]).toEqual([0xff, 0xd8]);
      expect([frames[0]!.width, frames[0]!.height]).toEqual([1280, 800]);
      const before = frames.length;
      await e.session.restart();
      await e.wheel(640, 400, 0, 600);
      for (let i = 0; i < 40 && frames.length <= before; i++) await new Promise((r) => setTimeout(r, 50));
      expect(frames.length).toBeGreaterThan(before);
      await stop();
      const after = frames.length;
      await e.wheel(640, 400, 0, -600);
      await new Promise((r) => setTimeout(r, 300));
      expect(frames.length).toBe(after);
    } finally { await e.dispose(); }
  }, 30_000);
});

// 화면 밖을 찾는 스크롤(러너 scrollIntoView)이 기대는 것: 루트 scroll 이 페이지를 실제로 밀고, slow 는 한 화면보다 짧다. openUrl 은 그 주소로 간다
describe.skipIf(!findBrowser(process.env))('engine-web 루트 스크롤과 openUrl', () => {
  it("scroll 'down:slow' 가 루트에서 페이지를 뷰포트보다 짧게 밀고, up 은 되돌린다", async () => {
    const e = await createWebEngine({ startUrl: page, settleChangeMs: 100, settleQuietMs: 100 });
    try {
      await e.session.openUrl!(page);
      const y = async () => (await e.locate({ role: 'heading', name: '바닥' }))[0]!.rect!.y;
      const before = await y();
      await e.perform((await e.observe()).root.ref, 'scroll', 'down:slow');
      const moved = before - (await y());
      expect(moved).toBeGreaterThan(200);
      expect(moved).toBeLessThan(800);
      await e.perform((await e.observe()).root.ref, 'scroll', 'up');
      expect(await y()).toBe(before);
    } finally { await e.dispose(); }
  }, 30_000);

  it('화면보다 긴 목록을 이어서 밀면 목록 끝을 지나 바닥까지 내려간다(밀기 전에 목록을 되돌리지 않는다)', async () => {
    const long = `data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><html lang="ko"><body style="margin:0"><ul style="margin:0;padding:0">' + '<li style="height:100px">행</li>'.repeat(20) + '</ul><h2 style="height:600px;margin:0">바닥글</h2></body></html>')}`;
    const e = await createWebEngine({ startUrl: long, settleChangeMs: 100, settleQuietMs: 100 });
    try {
      await e.session.openUrl!(long);
      const y = async () => (await e.locate({ role: 'heading', name: '바닥글' }))[0]!.rect!.y;
      const seen = [await y()];
      for (let i = 0; i < 8; i++) { await e.perform((await e.locate({ role: 'list' }))[0]!.ref, 'scroll', 'down:slow'); seen.push(await y()); }
      expect(seen.at(-1), seen.join(' → ')).toBe(200); // 뷰포트 800, 바닥글 600: 문서의 끝
    } finally { await e.dispose(); }
  }, 30_000);
});
