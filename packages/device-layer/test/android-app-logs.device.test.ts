// @vitest-environment node
/**
 * 실기기 검증(opt-in, mobai-adoption 04): 샘플 상점 앱(samples/android-bugbash)을 띄워 죽이면 그 앱의 크래시와 로그가 나온다.
 *   adb kill-server; SINCLAIR_TEST_USB=1 npx vitest run packages/device-layer/test/android-app-logs.device.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { createAndroidBackend } from '../src/index.ts';

const target = process.env.SINCLAIR_TEST_USB;
const APP = 'io.sinclair.sample.shop';
const backend = createAndroidBackend({ dadb: { includeEmulators: false, authTimeoutMs: 60_000 }, probeWaitMs: 60_000 });
afterAll(() => backend.close());

describe.skipIf(!target)('Android 앱 로그·크래시', () => {
  it('살아 있을 때는 로그만, 죽으면 크래시도. 다른 앱의 줄은 섞이지 않는다', async () => {
    const devices = await backend.listDevices();
    const id = (target === '1' ? devices.find((x) => x.state === 'device') : devices.find((x) => x.id === target))?.id;
    expect(id, '기기 없음').toBeDefined();
    await backend.launchApp(id!, APP);
    await new Promise((r) => setTimeout(r, 2_000));
    const pid = (await backend.shell(id!, `pidof ${APP}`)).trim();
    const alive = await backend.logs!(id!, APP, 5_000);
    expect(alive.crashes).toEqual([]);
    const from = Date.now();
    await backend.shell(id!, `am crash ${APP}`);
    await new Promise((r) => setTimeout(r, 1_000));
    const started = Date.now();
    const dead = await backend.logs!(id!, APP, Date.now() - from + 1_000);
    console.log(`읽기 ${Date.now() - started}ms, 로그 ${dead.text.length}자, 크래시 ${dead.crashes.map((c) => c.summary).join(' / ')}${dead.detail ? `, ${dead.detail}` : ''}`);
    expect(dead.crashes.map((c) => c.kind)).toEqual(['crash']);
    const pids = new Set(alive.text.split('\n').map((l) => l.split(/\s+/)[2]));
    expect(alive.text).not.toBe('');
    expect([...pids]).toEqual([pid]);
  }, 120_000);
});
