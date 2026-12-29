// @vitest-environment node
// 작업 프로세스 웹 기기(studio-web 01): 실제 Chromium 으로 목록·스냅샷·좌표 탭·주소 이동·뒤로·휠·처음 페이지(home)·엔진 공유. 브라우저가 없으면 목록에 없다.
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it, expect, afterAll } from 'vitest';
import { findBrowser } from '@sinclair/engine-web';
import type { SemanticNode } from '@sinclair/protocol';
import { createWebDevice, WEB_DEVICE_ID } from '../src/worker/web-device.ts';

const login = pathToFileURL(path.resolve(import.meta.dirname, '../../../packages/engine-web/test/fixtures/login.html')).href;
const tall = `data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><html lang="ko"><body style="margin:0"><h1>꼭대기</h1><h2 style="margin-top:2000px">바닥</h2></body></html>')}`;
const flat = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(flat)];
const find = (root: SemanticNode, role: string, name: string) => flat(root).find((n) => n.role === role && n.name === name);

describe('웹 기기 · 브라우저 없음', () => {
  it('브라우저를 못 찾으면 목록에 없고 사유를 준다', async () => {
    const web = createWebDevice({ env: { SINCLAIR_WEB_BROWSER: '/no/such/chrome' } });
    expect(await web.info()).toEqual({ available: false, reason: expect.stringMatching(/SINCLAIR_WEB_BROWSER/) });
    await web.close();
  });
});

describe.skipIf(!findBrowser(process.env))('웹 기기 (실제 Chromium)', () => {
  const web = createWebDevice({ env: process.env });
  afterAll(() => web.close());

  it('목록의 웹 기기, 주소 이동 뒤 스냅샷(뷰포트 크기 PNG + 트리)과 현재 URL', async () => {
    expect(await web.info()).toMatchObject({ available: true, device: { id: WEB_DEVICE_ID, platform: 'web', model: 'Chromium', state: 'device' } });
    await web.navigate(login);
    const s = await web.snapshot();
    const png = Buffer.from(s.png, 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 800]);
    expect(find(s.root, 'button', '로그인')).toBeTruthy();
    expect(await web.currentUrl()).toBe(login);
    // 처음 띄운 뒤에는 브라우저 버전을 안다
    expect((await web.info()).device?.osVersion).toMatch(/^\d+\./);
  }, 30_000);

  it('트리 rect 중심을 탭하면 그 버튼이 눌린다(좌표 = CSS px), 뒤로·처음 페이지', async () => {
    await web.navigate(login);
    const btn = find((await web.snapshot()).root, 'button', '로그인')!;
    await web.tap(btn.rect!.x + btn.rect!.width / 2, btn.rect!.y + btn.rect!.height / 2);
    expect(find((await web.snapshot()).root, 'heading', '환영합니다')).toBeTruthy();
    await web.button('home'); // 마지막으로 연 주소를 새 탭으로 — 처음 화면
    expect(find((await web.snapshot()).root, 'button', '로그인')).toBeTruthy();
    await web.navigate(tall);
    await web.button('back');
    expect(await web.currentUrl()).toBe(login);
  }, 30_000);

  it('드래그(위로) = 아래로 스크롤, 글자·키 입력', async () => {
    await web.navigate(tall);
    const y = async () => find((await web.snapshot()).root, 'heading', '바닥')!.rect!.y;
    const before = await y();
    await web.swipe({ x: 640, y: 700 }, { x: 640, y: 100 });
    expect(await y()).toBeLessThan(before - 400);
    await web.navigate(login);
    const box = flat((await web.snapshot()).root).find((n) => n.testId === 'username')!;
    await web.tap(box.rect!.x + 5, box.rect!.y + 5);
    await web.text('qa');
    await web.key('backspace');
    expect(flat((await web.snapshot()).root).find((n) => n.testId === 'username')?.value).toBe('q');
  }, 30_000);

  it('실시간 화면(live-stream 03): 설정(jpeg, 뷰포트) 다음 JPEG 프레임, 닫으면 멈춘다', async () => {
    await web.navigate(tall); // 스크롤되는 페이지여야 한다: 로그인 화면은 한 화면에 다 들어가 밀어도 그림이 그대로고, 그러면 다음 프레임이 오지 않는다
    const s = await web.openStream();
    const got: string[] = [];
    let config: unknown;
    const reading = (async () => { for await (const f of s.frames) { got.push(f.kind); if (f.kind === 'config') config = f.config; if (got.length >= 3) break; } })();
    await web.swipe({ x: 640, y: 600 }, { x: 640, y: 200 }); // 화면이 바뀌어야 프레임이 온다
    await reading;
    await s.close();
    expect(got[0]).toBe('config');
    expect(config).toEqual({ codec: 'jpeg', width: 1280, height: 800, deviceWidth: 1280, deviceHeight: 800 });
    expect(got.slice(1)).toEqual(['jpeg', 'jpeg']);
  }, 30_000);

  it('engineFor 는 같은 탭의 엔진: 엔진이 연 페이지가 패널 스냅샷에 보인다', async () => {
    const engine = await web.engine();
    await engine.session!.open(tall);
    expect(find((await web.snapshot()).root, 'heading', '꼭대기')).toBeTruthy();
    expect(await web.engine()).toBe(engine);
  }, 30_000);
});
