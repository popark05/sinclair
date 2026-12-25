// @vitest-environment node
/**
 * 실기기(opt-in): 앱이 죽으면 실패 기록에 그 앱의 크래시(사유·스택)가 붙는다.
 *   SINCLAIR_IOS_XCTESTRUN=<경로> SINCLAIR_IOS_RUNNER_APP=dev.sinclair.<이름>.runner npx vitest run packages/engine-mobile/test/ios-crash.device.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createDeviceServer, createIosBackend, devicectlCrashes, iosLauncherFromEnv } from '@sinclair/device-layer';
import type { Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';

const app = process.env.SINCLAIR_IOS_RUNNER_APP;
const START_MS = 180_000;

describe.skipIf(!app)('실기 iPhone 크래시 기록', () => {
  let backend: ReturnType<typeof createIosBackend>;
  let engine: Engine;
  beforeAll(async () => {
    backend = createIosBackend({ launcher: iosLauncherFromEnv(process.env).launcher, crashes: devicectlCrashes() });
    const deviceId = (await backend.listDevices())[0]!.id;
    engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId: app! });
    await engine.session!.restart();
  }, START_MS);
  afterAll(async () => { await backend?.close(); });

  it('살아 있으면 바로 "없음", 죽으면 앱 코드에서 죽은 자리와 스택', async () => {
    let started = Date.now();
    expect((await engine.diagnostics!({ sinceMs: 5_000 }))!.crashes).toEqual([]);
    console.log(`살아 있을 때 ${Date.now() - started}ms`);
    const from = Date.now();
    await engine.perform((await engine.locate({ role: 'button', name: '앱 죽이기' }))[0]!.ref, 'tap').catch(() => undefined);
    started = Date.now();
    const log = (await engine.diagnostics!({ sinceMs: Date.now() - from }))!;
    console.log(`죽은 뒤 ${Date.now() - started}ms\n${log.crashes[0]?.summary}\n${log.crashes[0]?.detail}`);
    expect(log.crashes).toHaveLength(1);
    expect(log.crashes[0]!.summary).toMatch(/EXC_BREAKPOINT.*자리 SinclairRunner.*RunnerApp/);
  }, START_MS);
});
