/**
 * 꽂힌 USB 기기가 ADB 를 말하는지 알아보고, 말하면 연결에 쓸 것(인터페이스·시리얼·이름)을 읽는다.
 *
 * node-usb 의 `configuration`·`configurations`·`serialNumber`·`productName` 은 속성이라 가벼워 보이지만, 안에서 기기를 열고
 * 이름마다 제어 전송을 보낸 뒤 **기한 없이** 기다린다. 메인 스레드에서 읽다 그 기다림이 끝나지 않으면 프로세스가 통째로 멈춘다
 * (맥, usb 3.2.1 의 nusb 0.2.7 은 완료를 알리는 신호를 놓칠 수 있다). 그래서 같은 것을 비동기 제어 전송으로 직접 읽는다.
 * Windows 는 기기로 보내는 제어 전송에 점유한 인터페이스가 필요해 예전처럼 속성을 읽는다.
 */
import { AdbUsbStuckException } from '../errors.ts';
import { findAdbInterface, pickAdbInterface, safe, type AdbUsbInterface, type UsbConfigurationLike, type UsbDeviceLike } from './usb.ts';
import { usbCall } from './usb-guard.ts';

export interface UsbFacts {
  adbInterface: AdbUsbInterface;
  serialNumber?: string | undefined;
  productName?: string | undefined;
  manufacturerName?: string | undefined;
}

const DESCRIPTOR = { device: 1, configuration: 2, string: 3, interface: 4, endpoint: 5 } as const;
const ENDPOINT_TYPES = ['control', 'isochronous', 'bulk', 'interrupt'];
const US_ENGLISH = 0x0409;
/** 기기가 제어 전송에 답할 시간. 바깥 기한(usbCall)보다 짧아야 평범한 시간 초과가 '돌아오지 않음' 으로 보이지 않는다 */
const CONTROL_TIMEOUT_MS = 1_000;
/** ADB 를 말할 리 없는 기기. 열지도 않는다: 열어서 이름을 읽는 것이 iPhone 을 비롯한 남의 기기에 전송을 수십 번 보냈다 */
const APPLE_VENDOR = 0x05ac;
const HUB_CLASS = 0x09;

/** ADB 기기가 아니면 undefined. 읽지 못하면 던진다(다음 목록에서 다시 한다) */
export async function inspectUsb(device: UsbDeviceLike, platform: NodeJS.Platform = process.platform): Promise<UsbFacts | undefined> {
  if (device.vendorId === APPLE_VENDOR || device.deviceClass === HUB_CLASS) return undefined;
  if (platform === 'win32') {
    const adbInterface = findAdbInterface(device);
    return adbInterface && { adbInterface, serialNumber: safe(() => device.serialNumber), productName: safe(() => device.productName), manufacturerName: safe(() => device.manufacturerName) };
  }
  const onLate = (): Promise<void> => device.close();
  const ask = async (name: string, request: number, value: number, index: number, length: number): Promise<Buffer> => {
    const { data } = await usbCall(device, `controlTransferIn(${name})`, () =>
      device.controlTransferIn({ requestType: 'standard', recipient: 'device', request, value, index }, length, CONTROL_TIMEOUT_MS), { onLate });
    return data ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.alloc(0);
  };
  const descriptor = (name: string, type: number, n: number, length: number, language = 0): Promise<Buffer> => ask(name, 6, (type << 8) | n, language, length);
  const text = async (name: string, n: number | undefined): Promise<string | undefined> => {
    if (!n) return undefined;
    const raw = await descriptor(name, DESCRIPTOR.string, n, 255, US_ENGLISH);
    return raw.subarray(2, raw[0]).toString('utf16le').replace(/\0+$/, '') || undefined;
  };

  await usbCall(device, 'open', () => device.open(), { onLate });
  let usable = true;
  try {
    const about = await descriptor('기기', DESCRIPTOR.device, 0, 18);
    const configurations: UsbConfigurationLike[] = [];
    for (let i = 0; i < (about[17] ?? 0); i++) {
      const head = await descriptor(`구성 ${i}`, DESCRIPTOR.configuration, i, 9);
      if (head.length >= 9) configurations.push(parseConfiguration(await descriptor(`구성 ${i}`, DESCRIPTOR.configuration, i, head.readUInt16LE(2))));
    }
    if (!pickAdbInterface(configurations, undefined)) return undefined;
    // 고른 구성이 없으면 0 이다. 이 물음에만 답하지 못하는 기기는 첫 구성이 골라진 것으로 본다: 이미 고른 구성을 다시 고르면 연결이 끊긴다
    const active = await ask('고른 구성', 8, 0, 0, 1).then((b) => b[0], (e: unknown) => { if (e instanceof AdbUsbStuckException) throw e; return configurations[0]?.configurationValue; });
    return {
      adbInterface: pickAdbInterface(configurations, active)!,
      // 시리얼은 폰을 가리는 이름이라 읽지 못했으면 다른 이름을 지어내지 않고 던진다
      serialNumber: await text('시리얼', about[16]),
      productName: await text('제품 이름', about[15]).catch(unlessStuck),
      manufacturerName: await text('제조사 이름', about[14]).catch(unlessStuck)
    };
  } catch (e) {
    usable = !(e instanceof AdbUsbStuckException);
    throw e;
  } finally {
    // 걸린 호출이 기기를 쥐고 있으면 닫기도 걸린다
    if (usable) await usbCall(device, 'close', () => device.close()).catch(() => undefined);
  }
}

function unlessStuck(e: unknown): undefined {
  if (e instanceof AdbUsbStuckException) throw e;
  return undefined;
}

/** 구성 서술자(인터페이스·엔드포인트가 이어진 바이트)를 푼다. 모르는 서술자는 길이만큼 건너뛴다 */
export function parseConfiguration(bytes: Uint8Array): UsbConfigurationLike {
  const configuration: UsbConfigurationLike = { configurationValue: bytes[5] ?? 0, interfaces: [] };
  let alternate: UsbConfigurationLike['interfaces'][number]['alternates'][number] | undefined;
  for (let at = 0; at + 2 <= bytes.length;) {
    const length = bytes[at]!, type = bytes[at + 1]!;
    if (length < 2) break; // 깨진 서술자: 제자리에서 돌지 않는다
    const d = bytes.subarray(at, at + length);
    at += length;
    if (type === DESCRIPTOR.interface && d.length >= 9) {
      alternate = { alternateSetting: d[3]!, interfaceClass: d[5]!, interfaceSubclass: d[6]!, interfaceProtocol: d[7]!, endpoints: [] };
      const known = configuration.interfaces.find((i) => i.interfaceNumber === d[2]);
      if (known) known.alternates.push(alternate);
      else configuration.interfaces.push({ interfaceNumber: d[2]!, alternates: [alternate] });
    } else if (type === DESCRIPTOR.endpoint && d.length >= 7) {
      alternate?.endpoints.push({ endpointNumber: d[2]! & 0x0f, direction: d[2]! & 0x80 ? 'in' : 'out', type: ENDPOINT_TYPES[d[3]! & 3]!, packetSize: (d[4]! | (d[5]! << 8)) & 0x07ff });
    }
  }
  return configuration;
}
