// @vitest-environment node
// 계약 밖 wheel(x, y, dx, dy)(Studio 웹 기기의 드래그 = 스크롤, studio-web 01): 그 자리에서 마우스 휠, 화면이 움직이면 트리 rect 가 바뀐다.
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
