// @vitest-environment node
/**
 * 실기기(opt-in): 실제 iPhone 에서 시스템 알림창이 트리에 보이고, 가려진 앱은 누르지도 입력하지도 않으며, 창의 버튼은 눌린다.
 *   SINCLAIR_IOS_XCTESTRUN=<경로> SINCLAIR_IOS_RUNNER_APP=dev.sinclair.<이름>.runner npx vitest run packages/engine-mobile/test/ios-alert.device.test.ts
 * 시뮬레이터: SINCLAIR_TEST_SIMULATOR=1 (러너는 ios-runner/build.sh --simulator)
 * 러너의 호스트 앱이 알림 권한을 요청한다. iOS 는 앱마다 한 번만 물으므로 다시 돌리려면 그 앱을 지운다(다음 실행이 다시 깐다):
 *   xcrun devicectl device uninstall app --device <udid> dev.sinclair.<이름>.runner
 * 창에 답하지 않은 채 앱을 지우면 다음 요청이 뜨지 않으니(iOS 18) 답하고 지운다.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createDeviceServer, type createIosBackend } from '@sinclair/device-layer';
import { systemAlertOf, type Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';
import { openIos, runnerApp as app } from './open-ios.ts';

const START_MS = 180_000;
const APPEAR_MS = 10_000;

describe.skipIf(!app)('실기 iPhone 시스템 알림창', () => {
  let backend: ReturnType<typeof createIosBackend>;
  let deviceId = '';
  let engine: Engine;
  const ref = async (name: string): Promise<string> => (await engine.locate({ role: 'button', name, exact: true }))[0]!.ref;
  const alertNow = async () => systemAlertOf((await engine.observe()).root);

  beforeAll(async () => {
    const ios = await openIos();
    backend = ios.backend;
    deviceId = ios.deviceId;
    engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId: app! });
    await engine.session!.restart();
  }, START_MS);
  afterAll(async () => { await backend?.close(); });

  it('뜨면 트리에 보이고, 가려진 버튼·입력은 거부하고, 창의 버튼으로 치우면 앱이 다시 눌린다', async () => {
    await engine.perform(await ref('알림창 띄우기'), 'tap');
    const until = Date.now() + APPEAR_MS;
    while (!(await alertNow()) && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    expect(await alertNow(), '알림창이 안 뜸 — 이미 답한 앱이면 지우고 다시').toBeDefined();
    await expect(engine.perform(await ref('가려질 버튼'), 'tap')).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringMatching(/시스템 알림창이 가림/) });
    await expect(engine.keyboard!.type('a')).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringMatching(/시스템 알림창/) });
    expect(await alertNow(), '입력이 알림창을 눌러 치움').toBeDefined();
    const root = (await engine.observe()).root;
    const deny = systemAlertOf(root)!.children!.filter((n) => n.role === 'button')[0]!; // 첫 버튼 = 허용 안 함
    await engine.perform(deny.ref, 'tap');
    expect(await alertNow()).toBeUndefined();
    await engine.perform(await ref('가려질 버튼'), 'tap');
    expect(await engine.locate({ text: '눌림 1' })).toHaveLength(1);
  }, START_MS);
});
