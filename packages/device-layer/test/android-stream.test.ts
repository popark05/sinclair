// @vitest-environment node
// 실시간 화면이 멈춘 화면에서도 이어지는가(live-stream 07). 폰의 인코더는 화면이 멈추면 마지막 프레임을 10번만 더 내고(0.2초 간격) 조용해진다:
// 조용한 것과 끊긴 것을 가르는 일은 프레임이 아니라 연결에 물어서 한다.
import { describe, it, expect, afterEach } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import { encodeStreamFrame, type StreamFrame } from '@sinclair/protocol';
import { createAndroidBackend } from '../src/android/android-backend.ts';
import { HELPER_PACKAGE } from '../src/android/helper-client.ts';
import { FakeAndroid } from './adb/fake-android.ts';
import { FakeUsbBackend, FakeUsbDevice } from './adb/fake-usb.ts';
import type { FakeDeviceStream, ServiceHandler } from './adb/fake-device.ts';

const QUIET_MS = 60;
const config: StreamFrame = { kind: 'config', config: { codec: 'h264', width: 8, height: 16, deviceWidth: 80, deviceHeight: 160 } };
const picture = (n: number, key = false): StreamFrame => ({ kind: 'h264', key, data: new Uint8Array([0, 0, 0, 1, n]) });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

/** 헬퍼의 StreamServer 가 있는 가짜 폰. send 로 프레임을 내고, 내지 않으면 조용하다 */
async function open() {
  const phone = new FakeAndroid();
  phone.packages.add(HELPER_PACKAGE);
  const server = { socket: undefined as FakeDeviceStream | undefined, process: undefined as FakeDeviceStream | undefined, /** 셸이 답하지 않는다(adb 가 멎은 폰) */ deaf: false, asked: 0 };
  const services: ServiceHandler = (destination) => {
    if (destination.startsWith('shell:CLASSPATH=')) return (s) => { server.process = s; };
    if (destination.startsWith('localabstract:')) return (s) => { server.socket = s; };
    if (destination.startsWith('shell,v2,raw:') && server.socket) { server.asked++; if (server.deaf) return () => {}; }
    return phone.services(destination);
  };
  const usbDevice = new FakeUsbDevice(services, 'PHONE1');
  const backend = createAndroidBackend({
    usbBackend: new FakeUsbBackend([usbDevice]), helperApkPath: path.join(os.tmpdir(), 'sinclair-missing-helper.apk'), streamQuietMs: QUIET_MS,
    dadb: { keyPair: null, includeEmulators: false, usb: { idlePollMs: 20, claimRetries: 0 } },
  });
  cleanups.push(() => backend.close());
  await backend.listDevices();
  const stream = await backend.stream('PHONE1');
  const got: StreamFrame[] = [];
  let end: { error?: string } | undefined;
  void (async () => { try { for await (const f of stream.frames) got.push(f); end = {}; } catch (err) { end = { error: err instanceof Error ? err.message : String(err) }; } })();
  const send = async (...frames: StreamFrame[]): Promise<void> => { for (const f of frames) await server.socket!.send(Buffer.from(encodeStreamFrame(f))); };
  return { phone, server, usbDevice, stream, got, send, ended: () => end };
}

describe('Android 실시간 화면 · 멈춘 화면', () => {
  it('화면이 멈춰 프레임이 오래 없어도 이어지고, 다시 움직이면 그 프레임이 온다 — 폴드4 의 멈춘 화면이 13초 만에 사진으로 바뀌었다(실기 SM-F936N)', async () => {
    const s = await open();
    await s.send(config, picture(0, true), ...Array.from({ length: 10 }, (_, i) => picture(i + 1)));
    await sleep(QUIET_MS * 6);
    expect(s.ended()).toBeUndefined();
    await s.send(picture(99));
    await expect.poll(() => s.got.length).toBe(13);
    expect(s.got.at(-1)).toEqual(picture(99));
  });

  it('프레임이 오는 동안에는 폰에 묻지 않는다', async () => {
    const s = await open();
    await s.send(config, picture(0, true));
    const before = s.server.asked;
    for (let i = 0; i < 12; i++) { await sleep(QUIET_MS / 4); await s.send(picture(i)); }
    expect(s.server.asked).toBe(before);
  });

  it('조용하고 폰도 답하지 않으면 끊긴 것이다', async () => {
    const s = await open();
    await s.send(config, picture(0, true));
    s.server.deaf = true;
    await expect.poll(() => s.ended()?.error, { timeout: 3_000 }).toMatch(/답하지 않음/);
  });

  it('첫 그림이 오지 않으면 기다리지 않는다: 설정만 오고 조용한 것은 멈춘 화면이 아니라 영상을 못 만드는 것이다(회전 뒤에도)', async () => {
    const first = await open();
    await first.send(config);
    await expect.poll(() => first.ended()?.error, { timeout: 3_000 }).toMatch(/그림/);
    const turned = await open();
    await turned.send(config, picture(0, true), config);
    await expect.poll(() => turned.ended()?.error, { timeout: 3_000 }).toMatch(/그림/);
  });

  it('기기 쪽 서버가 끝나면 곧바로 끝난다', async () => {
    const s = await open();
    await s.send(config, picture(0, true));
    s.server.socket!.close();
    await expect.poll(() => s.ended(), { timeout: 3_000 }).toEqual({});
  });

  it('케이블이 빠지면 곧바로 끝난다', async () => {
    const s = await open();
    await s.send(config, picture(0, true));
    s.usbDevice.unplug();
    await expect.poll(() => s.ended() !== undefined, { timeout: 3_000 }).toBe(true);
  });

  it('보는 쪽이 닫으면 조용한 동안에도 끝나고 기기 쪽 서버를 지운다', async () => {
    const s = await open();
    await s.send(config, picture(0, true));
    await sleep(QUIET_MS * 2);
    await s.stream.close();
    await expect.poll(() => s.ended(), { timeout: 3_000 }).toEqual({});
    expect(s.phone.shellCommands.some((c) => c.startsWith('pkill -f '))).toBe(true);
  });
});
