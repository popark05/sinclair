// @vitest-environment node
/**
 * 실기기(opt-in): 앱이 죽으면 실패 기록에 그 앱의 크래시(사유·스택)가 붙는다.
 *   SINCLAIR_IOS_XCTESTRUN=<경로> SINCLAIR_IOS_RUNNER_APP=dev.sinclair.<이름>.runner npx vitest run packages/engine-mobile/test/ios-crash.device.test.ts
 * 시뮬레이터: SINCLAIR_TEST_SIMULATOR=1 (러너는 ios-runner/build.sh --simulator)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createDeviceServer, type createIosBackend } from '@sinclair/device-layer';
import { EngineError, type Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';
import { onSimulator, openIos, runnerApp as app } from './open-ios.ts';

const START_MS = 180_000;
/** Swift 가 스스로 멈출 때의 예외: ARM 은 EXC_BREAKPOINT, Intel Mac 의 시뮬레이터는 EXC_BAD_INSTRUCTION */
const TRAP = onSimulator ? '(EXC_BREAKPOINT|EXC_BAD_INSTRUCTION)' : 'EXC_BREAKPOINT';

describe.skipIf(!app)('실기 iPhone 크래시 기록', () => {
  let backend: ReturnType<typeof createIosBackend>;
  let engine: Engine;
  beforeAll(async () => {
    const ios = await openIos();
    backend = ios.backend;
    const deviceId = ios.deviceId;
    engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId: app! });
    await engine.session!.restart();
  }, START_MS);
  afterAll(async () => { await backend?.close(); });

  it('살아 있으면 바로 "없음", 죽으면 앱 코드에서 죽은 자리와 스택', async () => {
    let started = Date.now();
    expect((await engine.diagnostics!({ sinceMs: 5_000 }))!.crashes).toEqual([]);
    console.log(`살아 있을 때 ${Date.now() - started}ms`);
    const from = Date.now();
    await engine.perform((await engine.locate({ role: 'button', name: '앱 죽이기' }))[0]!.ref, 'tap').catch((err: unknown) => {
      if (err instanceof EngineError && err.code === 'not-actionable') throw err; // 누르지 못했다. 그 밖의 실패는 앱이 죽으며 난 것
    });
    started = Date.now();
    const log = (await engine.diagnostics!({ sinceMs: Date.now() - from }))!;
    console.log(`죽은 뒤 ${Date.now() - started}ms\n${log.crashes[0]?.summary}\n${log.crashes[0]?.detail}`);
    expect(log.crashes).toHaveLength(1);
    expect(log.crashes[0]!.summary).toMatch(new RegExp(`${TRAP}.*자리 SinclairRunner.*RunnerApp`));
  }, START_MS);
});
