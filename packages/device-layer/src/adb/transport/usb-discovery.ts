/**
 * USB ADB 기기 탐색. `usb` 패키지는 네이티브 바이너리(@node-usb/usb-<platform>)를 쓰므로 지연 로드한다:
 * 로드에 실패해도(해당 아키텍처 바이너리 없음 등) 앱/테스트가 import 시점에 죽지 않고 USB만 비활성화된다.
 */

import type { UsbDeviceLike } from './usb.ts';
import { usbCall } from './usb-guard.ts';
import { inspectUsb, type UsbFacts } from './usb-inspect.ts';

/** 기기 목록을 주는 USB 백엔드(`usb` 패키지의 usb 객체가 만족). 테스트는 가짜로 대체. */
export interface UsbBackend {
  getDevices(): Promise<UsbDeviceLike[]>;
}

export interface UsbAdbDeviceInfo extends UsbFacts {
  /** USB 시리얼(adb devices의 serial과 같음). 없으면 버스 위치 기반 식별자. */
  serial: string;
  vendorId: number;
  productId: number;
  device: UsbDeviceLike;
}

/** 목록이 기기 하나를 알아보느라 기다리는 상한. 넘은 기기는 다 알아본 뒤의 목록에 나온다 — 걸린 폰 하나가 다른 폰의 목록을 늦추지 않게 */
const INSPECT_WAIT_MS = 500;

let defaultBackend: Promise<UsbBackend> | undefined;

/** `usb` 패키지를 불러온다(한 번만). 실패하면 원인과 함께 reject. */
export function loadUsbBackend(): Promise<UsbBackend> {
  if (!defaultBackend) {
    defaultBackend = import('usb').then((mod) => mod.usb as unknown as UsbBackend);
    defaultBackend.catch(() => {
      defaultBackend = undefined; // 다음 호출에서 다시 시도
    });
  }
  return defaultBackend;
}

/**
 * 꽂힌 기기마다 알아본 것(handle → 결과). handle 은 꽂을 때마다 바뀌고 USB 디버깅을 켜고 꺼도 다시 꽂힌 것이 되므로, 한 번 알아보면 충분하다.
 * 목록은 몇 초마다 읽히는데 그때마다 모든 기기를 열지 않는다.
 */
const inspected = new WeakMap<UsbBackend, Map<string, Promise<UsbFacts | undefined>>>();

function inspectOnce(known: Map<string, Promise<UsbFacts | undefined>>, device: UsbDeviceLike): Promise<UsbFacts | undefined> {
  const { handle } = device;
  // Windows 의 handle 은 다시 꽂아도 같아 담아 두지 않는다
  if (!handle || process.platform === 'win32') return inspectUsb(device);
  let facts = known.get(handle);
  if (!facts) {
    facts = inspectUsb(device);
    known.set(handle, facts);
    // 실패는 다음 목록에서 다시. 구성을 골라야 하는 기기는 고른 뒤 상태가 바뀌므로 담아 두지 않는다
    const forget = (): void => { known.delete(handle); };
    facts.then((f) => { if (f?.adbInterface.needsConfiguration) forget(); }, forget);
  }
  return facts;
}

/** 연결된 USB 기기 중 ADB 인터페이스가 있는 것(인증 전 unauthorized 기기 포함). 읽을 수 없는 기기는 뺀다. */
export async function listUsbAdbDevices(backend?: UsbBackend): Promise<UsbAdbDeviceInfo[]> {
  const usb = backend ?? (await loadUsbBackend());
  const devices = await usbCall('list', 'getDevices', () => usb.getDevices());
  let known = inspected.get(usb);
  if (!known) inspected.set(usb, known = new Map());
  const present = new Set(devices.map((d) => d.handle));
  for (const handle of known.keys()) if (!present.has(handle)) known.delete(handle);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), INSPECT_WAIT_MS); });
  const facts = await Promise.all(devices.map((d) => Promise.race([inspectOnce(known, d).catch(() => undefined), late]))).finally(() => clearTimeout(timer));
  return devices.flatMap((device, i) => {
    const found = facts[i];
    return found ? [{ ...found, serial: found.serialNumber ?? locationName(device), vendorId: device.vendorId, productId: device.productId, device }] : [];
  });
}

/** 시리얼로 ADB 기기를 찾는다(재연결 시 새 USBDevice 객체를 얻기 위해). */
export async function findUsbAdbDevice(serial: string, backend?: UsbBackend): Promise<UsbAdbDeviceInfo | undefined> {
  return (await listUsbAdbDevices(backend)).find((d) => d.serial === serial);
}

function locationName(device: UsbDeviceLike): string {
  const location = device as { bus?: string; address?: number };
  return `usb:${location.bus ?? '?'}-${location.address ?? '?'}`;
}

