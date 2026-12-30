// @vitest-environment node
/**
 * 실기기(opt-in): 권한을 'ask' 로 되돌리면 앱이 다시 물을 수 있다. 데이터 지우기·미리 허용은 거부된다.
 *   SINCLAIR_IOS_XCTESTRUN=<경로> SINCLAIR_IOS_RUNNER_APP=dev.sinclair.<이름>.runner npx vitest run packages/engine-mobile/test/ios-permission.device.test.ts
 * 시뮬레이터: SINCLAIR_TEST_SIMULATOR=1 (러너는 ios-runner/build.sh --simulator)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createDeviceServer, type createIosBackend } from '@sinclair/device-layer';
import { systemAlertOf, type Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';
import { onSimulator, openIos, runnerApp as app } from './open-ios.ts';

const START_MS = 180_000;
const APPEAR_MS = 10_000;

describe.skipIf(!app)('실기 iPhone 권한 되돌리기', () => {
  let backend: ReturnType<typeof createIosBackend>;
  let engine: Engine;
  const until = async (what: string, seen: () => Promise<boolean>): Promise<void> => {
    for (const end = Date.now() + APPEAR_MS; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await seen()) return;
    throw new Error(`${what} 이(가) 보이지 않음`);
  };
  const shows = (text: string) => until(text, async () => (await engine.locate({ text })).length > 0);
  beforeAll(async () => {
    const ios = await openIos();
    backend = ios.backend;
    const deviceId = ios.deviceId;
    engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId: app! });
    await engine.session!.restart();
  }, START_MS);
  afterAll(async () => { await backend?.close(); });

  it('ask → 물으면 창 → 거부 → 다시 ask 면 미정', async () => {
    await engine.session!.setPermissions!({ camera: 'ask' });
    await shows('카메라 미정');
    await engine.perform((await engine.locate({ role: 'button', name: '카메라 묻기' }))[0]!.ref, 'tap');
    await until('권한 창', async () => systemAlertOf((await engine.observe()).root) !== undefined);
    const buttons = systemAlertOf((await engine.observe()).root)!.children!.filter((n) => n.role === 'button');
    await engine.perform(buttons[0]!.ref, 'tap'); // 첫 버튼 = 허용 안 함
    await shows('카메라 거부');
    await engine.session!.setPermissions!({ camera: 'ask' });
    await shows('카메라 미정');
    await expect(engine.session!.setPermissions!({ camera: 'allow' })).rejects.toMatchObject({ code: 'unsupported-action' });
    if (!onSimulator) await expect(engine.session!.reset()).rejects.toMatchObject({ code: 'unsupported-action' });
  }, START_MS);
});
