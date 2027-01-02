// 기기를 알아보는 일: 스레드를 막는 속성을 읽지 않고, 걸려도 다른 기기를 붙잡지 않는다
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dadb } from '../../src/adb/dadb.ts';
import { AdbUsbAccessException, AdbUsbStuckException } from '../../src/adb/errors.ts';
import { listUsbAdbDevices } from '../../src/adb/transport/usb-discovery.ts';
import { stuckUsbCalls, usbCall } from '../../src/adb/transport/usb-guard.ts';
import { inspectUsb, parseConfiguration } from '../../src/adb/transport/usb-inspect.ts';
import { pickAdbInterface } from '../../src/adb/transport/usb.ts';
import { FakeUsbBackend, FakeUsbDevice } from './fake-usb.ts';

const phone = (serial: string | null = 'PHONE'): FakeUsbDevice => new FakeUsbDevice(() => undefined, serial);
const backendOf = (...devices: FakeUsbDevice[]) => new FakeUsbBackend(devices);
const soon = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
afterEach(() => vi.restoreAllMocks());

describe('기기를 알아본다(inspectUsb)', () => {
  it('스레드를 막을 수 있는 속성은 하나도 읽지 않고 ADB 인터페이스와 시리얼·이름을 읽는다', async () => {
    const device = phone();
    const read: string[] = [];
    const watched = new Proxy(device, { get: (t, k) => { read.push(String(k)); const v = Reflect.get(t, k, t) as unknown; return typeof v === 'function' ? v.bind(t) : v; } });
    expect(await inspectUsb(watched, 'darwin')).toEqual({
      adbInterface: { configurationValue: 1, needsConfiguration: false, interfaceNumber: 1, alternateSetting: 0, inEndpoint: 1, outEndpoint: 2, packetSize: 512 },
      serialNumber: 'PHONE', productName: 'Fake Pixel', manufacturerName: 'Google',
    });
    expect(read.filter((k) => ['configuration', 'configurations', 'serialNumber', 'productName', 'manufacturerName'].includes(k))).toEqual([]);
    expect(device.opened).toBe(false);
  });

  it('구성을 고르지 않은 기기는 골라야 한다고 알린다', async () => {
    const device = phone();
    device.configurationSelected = false;
    expect((await inspectUsb(device, 'darwin'))?.adbInterface.needsConfiguration).toBe(true);
  });

  it('고른 구성을 묻는 말에만 답하지 못하면 고른 것으로 본다: 이미 고른 구성을 다시 고르면 연결이 끊긴다', async () => {
    const device = phone();
    const answer = device.controlTransferIn.bind(device);
    device.controlTransferIn = async (setup, length) => { if (setup.request === 8) throw new Error('controlTransferIn error: Stall'); return answer(setup, length); };
    expect((await inspectUsb(device, 'darwin'))?.adbInterface.needsConfiguration).toBe(false);
  });

  it('iPhone(Apple)과 허브는 열지도 않는다', async () => {
    for (const not of [{ vendorId: 0x05ac }, { deviceClass: 9 }]) {
      const device = Object.assign(phone(), not);
      const open = vi.spyOn(device, 'open');
      expect(await inspectUsb(device, 'darwin')).toBeUndefined();
      expect(open).not.toHaveBeenCalled();
    }
  });

  it('Windows 는 예전처럼 속성으로 읽는다(기기로 보내는 제어 전송을 쓸 수 없다)', async () => {
    const device = phone();
    expect(await inspectUsb(device, 'win32')).toMatchObject({ adbInterface: { interfaceNumber: 1 }, serialNumber: 'PHONE' });
    expect(device.controlReads).toBe(0);
  });
});

describe('구성 서술자', () => {
  it('인터페이스 묶음(IAD)·클래스 서술자·SuperSpeed 짝이 사이에 있어도 ADB 인터페이스를 찾는다', () => {
    const bytes = Buffer.from([
      9, 2, 0, 0, 3, 2, 0, 0x80, 250, //                구성 2
      8, 11, 0, 2, 2, 2, 1, 0, //                       IAD
      9, 4, 0, 0, 1, 2, 2, 1, 0, 5, 0x24, 0, 0x10, 1, 7, 5, 0x83, 3, 10, 0, 9,
      9, 4, 1, 0, 0, 10, 0, 0, 0, 9, 4, 1, 1, 1, 10, 0, 0, 0, 7, 5, 0x84, 2, 0, 4, 0,
      9, 4, 2, 0, 2, 0xff, 0x42, 1, 5, 7, 5, 0x05, 2, 0, 4, 0, 6, 48, 15, 0, 0, 0, 7, 5, 0x86, 2, 0, 4, 0, 6, 48, 15, 0, 0, 0,
    ]);
    const configuration = parseConfiguration(bytes);
    expect(configuration.interfaces.map((i) => [i.interfaceNumber, i.alternates.length])).toEqual([[0, 1], [1, 2], [2, 1]]);
    expect(pickAdbInterface([configuration], 2)).toEqual({ configurationValue: 2, needsConfiguration: false, interfaceNumber: 2, alternateSetting: 0, inEndpoint: 6, outEndpoint: 5, packetSize: 1024 });
  });
  it('깨진 바이트에도 끝난다', () => {
    expect(parseConfiguration(Buffer.from([9, 2, 0, 0, 1, 1, 0, 0x80, 250, 0, 0, 0])).interfaces).toEqual([]);
    expect(parseConfiguration(Buffer.alloc(0)).interfaces).toEqual([]);
  });
});

describe('목록(listUsbAdbDevices)', () => {
  it('한 번 알아본 기기는 다시 열지 않고, 다시 꽂으면(새 handle) 새로 알아본다', async () => {
    const device = phone();
    const usb = backendOf(device);
    await listUsbAdbDevices(usb);
    const reads = device.controlReads;
    expect(reads).toBeGreaterThan(0);
    expect((await listUsbAdbDevices(usb)).map((d) => d.serial)).toEqual(['PHONE']);
    expect(device.controlReads).toBe(reads);
    device.handle = 'DeviceId(다시 꽂음)';
    await listUsbAdbDevices(usb);
    expect(device.controlReads).toBe(reads * 2);
  });

  it('읽지 못한 기기는 이번 목록에서만 빠진다. 시리얼을 못 읽었다고 다른 이름을 지어내지 않는다', async () => {
    const device = phone();
    const usb = backendOf(device);
    const answer = device.controlTransferIn.bind(device);
    device.controlTransferIn = async (setup, length) => { if (setup.value === 0x0303) throw new Error('controlTransferIn error: Cancelled'); return answer(setup, length); };
    expect(await listUsbAdbDevices(usb)).toEqual([]);
    device.controlTransferIn = answer;
    expect((await listUsbAdbDevices(usb)).map((d) => d.serial)).toEqual(['PHONE']);
  });

  it('느린 기기는 기다리지 않고, 다 알아본 뒤의 목록에 나온다', async () => {
    const slow = phone('SLOW');
    const open = slow.open.bind(slow);
    slow.open = async () => { await soon(900); return open(); };
    const usb = backendOf(slow, phone('FAST'));
    expect((await listUsbAdbDevices(usb)).map((d) => d.serial)).toEqual(['FAST']);
    await soon(700);
    expect((await listUsbAdbDevices(usb)).map((d) => d.serial)).toEqual(['SLOW', 'FAST']);
  });

  it('목록 자체가 돌아오지 않으면 "기기 없음" 이 아니라 실패다: 없다고 하면 잘 쓰던 연결까지 끊는다', async () => {
    const usb = { getDevices: async () => { throw new AdbUsbStuckException('목록이 돌아오지 않음'); } };
    await expect(Dadb.list({ usbBackend: usb, includeEmulators: false })).rejects.toBeInstanceOf(AdbUsbStuckException);
    const broken = { getDevices: async () => { throw new Error('모듈 없음'); } };
    expect(await Dadb.list({ usbBackend: broken, includeEmulators: false })).toEqual([]);
  });
});

describe('호출의 기한(usbCall)', () => {
  const at = (handle: string, vendorId = 0x04e8, productId = 0x6860) => ({ handle, vendorId, productId });
  const quiet = (): string[] => { const lines: string[] = []; vi.spyOn(console, 'error').mockImplementation((l: string) => { lines.push(l); }); return lines; };

  it('돌아오지 않으면 어느 호출인지 적고 그 기기의 실패로 끝내며, 같은 기기는 곧바로 다시 건드리지 않는다', async () => {
    const lines = quiet();
    let finish!: () => void;
    const hung = usbCall(at('k1'), 'claimInterface', () => new Promise<void>((r) => { finish = r; }), { timeoutMs: 20 });
    await expect(hung).rejects.toBeInstanceOf(AdbUsbAccessException);
    expect(lines.join()).toMatch(/claimInterface \(04e8:6860\)/);
    expect(stuckUsbCalls().join()).toMatch(/claimInterface/);
    const again = vi.fn(async () => 1);
    await expect(usbCall(at('k1'), 'open', again)).rejects.toThrow(/claimInterface.*다시 꽂아/);
    expect(again).not.toHaveBeenCalled();
    expect(await usbCall(at('k1'), 'close', again, { always: true })).toBe(1); // 놓는 호출은 해 본다
    expect(await usbCall(at('k2', 0x18d1, 0x4ee7), 'open', again)).toBe(1); // 다른 기기는 그대로
    finish();
    await soon(5);
    expect(stuckUsbCalls()).toEqual([]);
    expect(await usbCall(at('k1'), 'open', again)).toBe(1);
  });

  it('늦게야 얻은 것은 놓는다: 아무도 쓰지 않는 점유가 다음 연결을 막지 않게', async () => {
    quiet();
    const onLate = vi.fn(async () => undefined);
    await expect(usbCall(at('k3'), 'claimInterface', () => soon(40), { timeoutMs: 10, onLate })).rejects.toBeInstanceOf(AdbUsbStuckException);
    await soon(60);
    expect(onLate).toHaveBeenCalledTimes(1);
  });

  it('기기가 낸 오류는 그대로 낸다', async () => {
    await expect(usbCall(at('k4'), 'open', async () => { throw new Error('open error: denied'); })).rejects.toThrow('open error: denied');
    expect(stuckUsbCalls()).toEqual([]);
  });
});
