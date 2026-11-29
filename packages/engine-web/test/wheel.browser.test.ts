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
