// @vitest-environment node
/**
 * 실기기 검증(opt-in, live-stream 01): 헬퍼 APK 의 StreamServer 가 실시간 화면(H.264)을 보낸다.
 *   adb kill-server; SINCLAIR_TEST_USB=1 npx vitest run packages/device-layer/test/android-stream.device.test.ts
 * 설정 프레임(영상·기기 크기) → 키프레임 → 2초 동안 여러 프레임, close 뒤 기기에 서버 프로세스가 남지 않는다.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { createAndroidBackend, HELPER_VERSION } from '../src/index.ts';

const target = process.env.SINCLAIR_TEST_USB;
const backend = createAndroidBackend({ dadb: { includeEmulators: false, authTimeoutMs: 60_000 }, probeWaitMs: 60_000 });
afterAll(() => backend.close());

describe.skipIf(!target)(`Android 실시간 화면(헬퍼 ${HELPER_VERSION})`, () => {
  it('설정 → 키프레임 → 2초 동안 여러 프레임, 닫으면 기기에 서버가 남지 않는다', async () => {
    const devices = await backend.listDevices();
    const d = target === '1' ? devices.find((x) => x.state === 'device') : devices.find((x) => x.id === target);
    expect(d, '기기 없음').toBeDefined();
    const s = await backend.stream(d!.id, { maxSize: 1080, bitRate: 4_000_000 });
    const kinds: string[] = [];
    let config: unknown, firstKey = -1, bytes = 0;
    const t0 = Date.now();
    for await (const f of s.frames) {
      kinds.push(f.kind);
      if (f.kind === 'config') config = f.config;
      if (f.kind === 'h264') { bytes += f.data.length; if (f.key && firstKey < 0) firstKey = kinds.length - 1; }
      if (Date.now() - t0 > 2_000) break;
    }
    await s.close();
    const frames = kinds.filter((k) => k === 'h264').length;
    console.log(`설정 ${JSON.stringify(config)}, H.264 ${frames}프레임 ${Math.round(bytes / 1024)}KB / 2초, 첫 키프레임 #${firstKey}`);
    expect(kinds[0]).toBe('config');
    expect(config).toMatchObject({ codec: 'h264', deviceWidth: expect.any(Number) });
    expect(firstKey).toBe(1); // 설정 바로 다음이 키프레임(SPS/PPS 포함)
    expect(frames).toBeGreaterThan(5);
    await new Promise((r) => setTimeout(r, 500));
    const left = (await backend.shell(d!.id, 'ps -A -o ARGS | grep StreamServer | grep -v grep || true')).trim();
    expect(left).toBe('');
  }, 120_000);

  // 폰을 건드리지 않고 둔다: 인코더는 멈춘 화면에서 약 2초 뒤부터 조용하다
  it('멈춘 화면을 40초 두어도 끊기지 않는다(live-stream 07)', async () => {
    const d = (await backend.listDevices()).find((x) => (target === '1' ? x.state === 'device' : x.id === target));
    expect(d, '기기 없음').toBeDefined();
    const s = await backend.stream(d!.id);
    let frames = 0, last = Date.now(), quiet = 0, ended = false;
    const reading = (async () => { for await (const f of s.frames) { if (f.kind === 'h264') { frames++; quiet = Math.max(quiet, Date.now() - last); last = Date.now(); } } ended = true; })();
    await new Promise((r) => setTimeout(r, 40_000));
    const held = !ended;
    await s.close();
    await reading;
    console.log(`40초 동안 ${frames}프레임, 가장 오래 조용한 사이 ${Math.max(quiet, Date.now() - last)}ms`);
    expect(held).toBe(true);
  }, 120_000);
});
