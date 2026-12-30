// @vitest-environment node
/**
 * 시뮬레이터(opt-in, Mac): 기기 목록에 나오고, 설정 앱을 조작하고, 실제 iPhone 에서는 안 되는 데이터 지우기가 된다. 꽂힌 폰은 열지 않는다.
 *   packages/device-layer/ios-runner/build.sh --simulator
 *   SINCLAIR_TEST_SIMULATOR=1 npx vitest run packages/engine-mobile/test/ios-simulator.device.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createDeviceServer, type createIosBackend } from '@sinclair/device-layer';
import { systemAlertOf, type Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';
import { onSimulator, openIos, runnerApp } from './open-ios.ts';

const START_MS = 180_000;
const APPEAR_MS = 10_000;

describe.skipIf(!onSimulator)('iOS 시뮬레이터', () => {
  let backend: ReturnType<typeof createIosBackend>;
  let deviceId = '';
  const engineFor = (appId: string): Engine => createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId });
  const seen = async (what: () => Promise<boolean>): Promise<boolean> => {
    for (const end = Date.now() + APPEAR_MS; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await what()) return true;
    return false;
  };
  beforeAll(async () => { ({ backend, deviceId } = await openIos()); }, START_MS);
  afterAll(async () => { await backend?.close(); });

  it('기기 목록에 이름과 iOS 버전으로 나온다', async () => {
    expect(await backend.listDevices()).toEqual([expect.objectContaining({ id: deviceId, platform: 'ios', model: expect.stringMatching(/\(시뮬레이터\)$/), osVersion: expect.stringMatching(/^\d+\.\d/), state: 'device' })]);
  });

  it('설정 앱을 처음부터 띄워 일반으로 들어갔다 나온다', async () => {
    const engine = engineFor('com.apple.Preferences');
    await engine.session!.restart();
    const general = { name: /^(일반|General)$/ };
    expect(await seen(async () => (await engine.locate(general)).length > 0)).toBe(true);
    await engine.perform((await engine.locate(general))[0]!.ref, 'tap');
    const about = { name: /^(정보|About)$/ };
    expect(await seen(async () => (await engine.locate(about)).length > 0)).toBe(true);
    await engine.session!.back!();
    expect(await seen(async () => (await engine.locate(about)).length === 0)).toBe(true);
    expect((await engine.observe({ pixels: true })).pixels!.length).toBeGreaterThan(1000);
  }, START_MS);

  it('데이터를 지우면 앱이 처음으로 돌아간다: 이미 답한 알림 권한을 다시 묻는다', async () => {
    const engine = engineFor(runnerApp!);
    const asks = async (): Promise<boolean> => {
      await engine.perform((await engine.locate({ role: 'button', name: '알림창 띄우기' }))[0]!.ref, 'tap');
      return seen(async () => systemAlertOf((await engine.observe()).root) !== undefined);
    };
    await engine.session!.restart();
    expect(await asks()).toBe(true);
    const deny = systemAlertOf((await engine.observe()).root)!.children!.find((n) => n.role === 'button')!; // 첫 버튼 = 허용 안 함
    await engine.perform(deny.ref, 'tap');
    await engine.session!.restart();
    expect(await asks(), '다시 띄우기만으로 다시 물으면 아래 확인이 뜻이 없다').toBe(false);
    await engine.session!.reset();
    expect(await asks()).toBe(true);
    await expect(engineFor('com.apple.Preferences').session!.reset()).rejects.toMatchObject({ message: expect.stringMatching(/시스템 앱/) });
  }, START_MS);
});
