// @vitest-environment node
// iPhone 실시간 화면(ios-live 01): sinclair-ios-screen(macOS AVFoundation 화면 캡처)을 띄워 표준 출력의 프레임을 읽는다.
// 실패(장치 없음·권한)는 표준 오류의 사유로, close 는 표준 입력을 닫아 끝낸다(남지 않게). 실제 도구 대신 가짜 스크립트.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnIosScreen, iosScreenBinary } from '../src/ios/ios-screen.ts';

const FAKE = path.resolve(import.meta.dirname, 'fixtures/fake-ios-screen.mjs');

describe('spawnIosScreen', () => {
  it('설정(기기 픽셀) 다음 JPEG 프레임, close 하면 도구가 끝난다', async () => {
    const s = await spawnIosScreen(FAKE, 'UDID1', { maxSize: 640 });
    const kinds: string[] = [];
    let config: unknown;
    for await (const f of s.frames) { kinds.push(f.kind); if (f.kind === 'config') config = f.config; if (kinds.length >= 3) break; }
    await s.close();
    expect(kinds).toEqual(['config', 'jpeg', 'jpeg']);
    expect(config).toMatchObject({ codec: 'jpeg', deviceWidth: 1242, deviceHeight: 2688 });
    expect(s.exited()).toBe(true);
  });
  it('도구가 오류로 끝나면 첫 읽기가 그 사유로 실패한다', async () => {
    const s = await spawnIosScreen(FAKE, 'FAIL', {});
    await expect((async () => { for await (const _ of s.frames) { /* 없음 */ } })()).rejects.toThrow(/화면 캡처 장치에 FAIL 가 없음/);
  });
  it('권한 창을 기다리는 동안(도구의 표지 줄)은 조용해도 끊긴 것으로 보지 않는다 — 사람이 누를 때까지', async () => {
    const s = await spawnIosScreen(FAKE, 'ASK', { quietMs: 300 });
    const kinds: string[] = [];
    for await (const f of s.frames) { kinds.push(f.kind); if (kinds.length >= 2) break; }
    await s.close();
    expect(kinds).toEqual(['config', 'jpeg']);
  });
  it('표지 없이 quietMs 동안 프레임이 없으면 끊긴 것', async () => {
    const s = await spawnIosScreen(FAKE, 'SLOW', { quietMs: 300 });
    await expect((async () => { for await (const _ of s.frames) { /* 없음 */ } })()).rejects.toThrow(/프레임을 내지 않음/);
  });
  describe('도구가 떠 있는데 첫 그림이 오지 않으면', () => {
    const mute = (times: number) => { const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ios-screen-mute-')), 'log'); return { udid: `MUTE:${times}:${log}`, runs: () => fs.readFileSync(log, 'utf8').length }; };
    it('도구를 닫고 한 번 다시 연다. 다시 열기 전에 러너가 뜨기를 기다린다', async () => {
      const m = mute(1);
      let waited = 0;
      const s = await spawnIosScreen(FAKE, m.udid, { quietMs: 300, firstMs: 500, beforeRetry: async () => { expect(m.runs()).toBe(1); waited++; } });
      const kinds: string[] = [];
      for await (const f of s.frames) { kinds.push(f.kind); if (kinds.length >= 2) break; }
      await s.close();
      expect(kinds).toEqual(['config', 'jpeg']);
      expect([m.runs(), waited]).toEqual([2, 1]);
      expect(s.exited()).toBe(true);
    });
    it('그래도 오지 않으면 끊긴 것. 더 열지 않는다', async () => {
      const m = mute(9);
      const s = await spawnIosScreen(FAKE, m.udid, { quietMs: 300, firstMs: 500 });
      await expect((async () => { for await (const _ of s.frames) { /* 없음 */ } })()).rejects.toThrow(/프레임을 내지 않음/);
      expect(m.runs()).toBe(2);
      expect(s.exited()).toBe(true);
    });
    it('기다리는 사이 닫으면 다시 열지 않는다', async () => {
      const m = mute(9);
      const s = await spawnIosScreen(FAKE, m.udid, { quietMs: 300, firstMs: 500, beforeRetry: () => s.close() });
      const got: unknown[] = [];
      for await (const f of s.frames) got.push(f);
      expect([got.length, m.runs(), s.exited()]).toEqual([0, 1, true]);
    });
  });
  it('도구 위치: SINCLAIR_IOS_SCREEN, 다음 설치본 자산(SINCLAIR_RESOURCES_DIR/ios-screen, 있을 때만), 없으면 리포 빌드', () => {
    expect(iosScreenBinary({ SINCLAIR_IOS_SCREEN: '/x/tool' })).toBe('/x/tool');
    const res = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-screen-res-'));
    expect(iosScreenBinary({ SINCLAIR_RESOURCES_DIR: res })).toMatch(/ios-screen\/build\/sinclair-ios-screen$/);
    fs.mkdirSync(path.join(res, 'ios-screen'));
    fs.writeFileSync(path.join(res, 'ios-screen', 'sinclair-ios-screen'), '');
    expect(iosScreenBinary({ SINCLAIR_RESOURCES_DIR: res })).toBe(path.join(res, 'ios-screen', 'sinclair-ios-screen'));
    expect(iosScreenBinary({})).toMatch(/ios-screen\/build\/sinclair-ios-screen$/);
  });
});
