import type { UsbConfigurationLike, UsbDeviceLike } from '../../src/adb/transport/usb.ts';
import type { UsbBackend } from '../../src/adb/transport/usb-discovery.ts';
import { FakeDevice, type ServiceHandler } from './fake-device.ts';

const PACKET = 512;
const IN_EP = 1;
const OUT_EP = 2;
let nextHandle = 1;

/**
 * node-usb(WebUSB) UsbDevice를 흉내 내는 가짜 USB 기기. 내부의 FakeDevice가 ADB를 말한다.
 *
 * 실제 동작을 그대로 재현한다:
 * - 기기는 메시지마다 헤더와 payload를 별도 전송으로 보내고, ZLP는 보내지 않는다(최악의 경우).
 * - transferIn은 버퍼를 패킷 크기 배수로 잡고, 짧은 패킷을 받거나 버퍼가 차면 끝난다.
 *   전송이 패킷 크기 배수로 끝났는데 버퍼가 남으면 다음 데이터를 계속 기다린다(교착 재현).
 * - 결과는 요청 길이로 잘린다(node-usb 동작). 잘려서 사라진 바이트는 truncatedBytes에 누적.
 * - timeout 만료는 "transferIn error: Cancelled"로 reject(받던 데이터는 버림).
 */
export class FakeUsbDevice implements UsbDeviceLike {
  readonly vendorId = 0x18d1;
  readonly productId = 0x4ee7;
  readonly productName = 'Fake Pixel';
  readonly manufacturerName = 'Google';
  /** node-usb: 꽂을 때마다 새로 붙는 번호 */
  handle = `DeviceId(${nextHandle++})`;
  readonly adb: FakeDevice;

  opened = false;
  claimed = new Set<number>();
  /** claimInterface를 이 오류로 실패시킨다(adb server 점유 흉내). */
  claimError: Error | undefined;
  /** 이만큼의 읽기가 곧바로 끊긴다(실기 SM-F956N: 새 프로세스의 첫 연결이 0xE00002ED 로 끊기고 다시 열면 된다) */
  dropReads = 0;
  /** true면 transferOut이 끝나지 않는다(기기 정체). */
  stallWrites = false;
  /** configuration/configurations 접근 시 throw(열 수 없는 기기). */
  configurationThrows = false;
  /**
   * false면 구성이 아직 선택되지 않은 상태(macOS에서 0xEF 등 클래스 기기): configuration은 throw,
   * configurations는 목록을 준다. selectConfiguration으로 선택된다.
   */
  configurationSelected = true;
  selectedConfigurations: number[] = [];
  /** 쓰기 하나가 기기에 닿기까지(ms). 실제로는 헤더와 본문 사이에 프로세스가 끝나거나 연결이 닫힐 수 있다 */
  writeDelayMs = 0;
  /** 기기에 닿는 중인 쓰기 수 */
  pendingWrites = 0;
  /** 받은 것이 어긋나 USB 를 놓았다가 다시 붙인 횟수. 실제 adbd 는 메시지로 읽을 수 없는 것을 받으면 그렇게 한다 */
  reconnections = 0;
  /** 다시 붙이는 동안 USB 목록에 없다 */
  absent = false;
  /** 다시 붙은 폰을 곧바로 다른 프로그램(adb server)이 잡는다 */
  grabbedOnReturn = false;
  /** 앞으로 claimInterface가 이 횟수만큼 실패(Windows 인터페이스 준비 지연 흉내). */
  claimFailures = 0;
  /** ADB 인터페이스가 없는 기기(키보드 등). */
  hasAdb = true;
  /** true 면 헤더와 payload 를 한 전송으로 보낸다(일부 adbd 가 그렇게 보내 한 패킷에 헤더+본문 앞부분이 섞인다). */
  coalesceWrites = false;
  /** true 면 실제 node-usb 처럼, 보류 중인 읽기가 있는 동안 인터페이스를 놓거나 기기를 닫지 못한다(native borrow) */
  strictBorrow = false;
  /** 보류 중인 읽기 수. 닫은 뒤에도 남아 있으면 다음 연결의 응답을 가로챈다 */
  pendingReads = 0;

  readonly outTransfers: number[] = [];
  readonly clearedHalts: string[] = [];
  transferInCalls = 0;
  cancelledReads = 0;
  truncatedBytes = 0;
  disconnected = false;

  /** 제어 전송으로 읽어 간 횟수 */
  controlReads = 0;

  /** 기기 → 호스트 대기 중인 전송들. */
  private readonly queue: Buffer[] = [];
  private waiters: Array<() => void> = [];

  constructor(
    services: ServiceHandler,
    readonly serialNumber: string | null = 'FAKE123'
  ) {
    this.adb = new FakeDevice((bytes) => this.fromDevice(bytes), services);
  }

  get configuration(): UsbConfigurationLike {
    if (this.configurationThrows) throw new Error('configuration error: open error: access denied');
    if (!this.configurationSelected) throw new Error('configuration error: device is not configured');
    return this.buildConfiguration();
  }

  get configurations(): UsbConfigurationLike[] {
    if (this.configurationThrows) throw new Error('configuration error: open error: access denied');
    return [this.buildConfiguration()];
  }

  async selectConfiguration(value: number): Promise<void> {
    if (!this.opened) throw new Error('selectConfiguration error: invalid state');
    this.selectedConfigurations.push(value);
    this.configurationSelected = true;
  }

  private buildConfiguration(): UsbConfigurationLike {
    const mtp = {
      interfaceNumber: 0,
      alternates: [
        {
          alternateSetting: 0,
          interfaceClass: 0x06,
          interfaceSubclass: 0x01,
          interfaceProtocol: 0x01,
          endpoints: [
            { endpointNumber: 5, direction: 'in' as const, type: 'bulk', packetSize: PACKET },
            { endpointNumber: 6, direction: 'out' as const, type: 'bulk', packetSize: PACKET }
          ]
        }
      ]
    };
    const adb = {
      interfaceNumber: 1,
      alternates: [
        {
          alternateSetting: 0,
          interfaceClass: 0xff,
          interfaceSubclass: 0x42,
          interfaceProtocol: 0x01,
          endpoints: [
            { endpointNumber: IN_EP, direction: 'in' as const, type: 'bulk', packetSize: PACKET },
            { endpointNumber: OUT_EP, direction: 'out' as const, type: 'bulk', packetSize: PACKET }
          ]
        }
      ]
    };
    return { configurationValue: 1, interfaces: this.hasAdb ? [mtp, adb] : [mtp] };
  }

  /** 표준 GET_DESCRIPTOR·GET_CONFIGURATION 에 실제 기기처럼 바이트로 답한다 */
  async controlTransferIn(setup: { request: number; value: number }, length: number): Promise<{ data?: DataView; status: string }> {
    if (!this.opened) throw new Error('controlTransferIn error: invalid state');
    this.controlReads++;
    const reply = setup.request === 8 ? Buffer.from([this.configurationSelected ? 1 : 0]) : this.descriptor(setup.value >> 8, setup.value & 0xff);
    if (!reply) throw new Error('controlTransferIn error: Stall');
    const data = reply.subarray(0, length);
    return { data: new DataView(data.buffer, data.byteOffset, data.byteLength), status: 'ok' };
  }

  private descriptor(type: number, index: number): Buffer | undefined {
    if (type === 1) return Buffer.from([18, 1, 0, 2, 0, 0, 0, 64, this.vendorId & 0xff, this.vendorId >> 8, this.productId & 0xff, this.productId >> 8, 0, 1, 1, 2, this.serialNumber === null ? 0 : 3, 1]);
    if (type === 3) {
      const text = Buffer.from([this.manufacturerName, this.productName, this.serialNumber ?? ''][index - 1] ?? '', 'utf16le');
      return Buffer.concat([Buffer.from([text.length + 2, 3]), text]);
    }
    if (type !== 2 || index !== 0) return undefined;
    const configuration = this.buildConfiguration();
    const body = Buffer.concat(configuration.interfaces.flatMap((i) => i.alternates.flatMap((a) => [
      Buffer.from([9, 4, i.interfaceNumber, a.alternateSetting, a.endpoints.length, a.interfaceClass, a.interfaceSubclass, a.interfaceProtocol, 0]),
      ...a.endpoints.map((e) => Buffer.from([7, 5, e.endpointNumber | (e.direction === 'in' ? 0x80 : 0), 2, e.packetSize & 0xff, e.packetSize >> 8, 0]))
    ])));
    const total = body.length + 9;
    return Buffer.concat([Buffer.from([9, 2, total & 0xff, total >> 8, configuration.interfaces.length, configuration.configurationValue, 0, 0x80, 250]), body]);
  }

  async open(): Promise<void> {
    if (this.configurationThrows) throw new Error('open error: access denied');
    if (this.disconnected || this.absent) throw new Error('open error: device disconnected');
    this.opened = true;
  }

  async close(): Promise<void> {
    if (this.strictBorrow && this.pendingReads > 0) throw new Error('close error: already borrowed');
    this.opened = false;
    this.claimed.clear();
  }

  async claimInterface(n: number): Promise<void> {
    if (!this.opened) throw new Error('claimInterface error: invalid state');
    if (this.claimError) throw this.claimError;
    if (!this.configurationSelected) throw new Error('claimInterface error: device is not configured');
    if (this.claimFailures > 0) {
      this.claimFailures--;
      throw new Error('claimInterface error: interface not ready');
    }
    this.claimed.add(n);
  }

  async releaseInterface(n: number): Promise<void> {
    if (this.strictBorrow && this.pendingReads > 0) throw new Error('releaseInterface error: already borrowed');
    this.claimed.delete(n);
  }

  async selectAlternateInterface(): Promise<void> {}

  async clearHalt(direction: 'in' | 'out', ep: number): Promise<void> {
    this.clearedHalts.push(`${direction}${ep}`);
  }

  async transferIn(ep: number, length: number, timeout = 1000): Promise<{ data?: DataView; status: string }> {
    this.pendingReads++;
    try { return await this.read(ep, length, timeout); } finally { this.pendingReads--; }
  }

  private async read(ep: number, length: number, timeout: number): Promise<{ data?: DataView; status: string }> {
    this.transferInCalls++;
    this.check(ep === IN_EP, 'transferIn');
    if (this.dropReads > 0) { this.dropReads--; throw new Error('transferIn error: Unknown(3758097133)'); }
    const rounded = Math.ceil(length / PACKET) * PACKET;
    const deadline = Date.now() + timeout;
    const connection = this.reconnections;
    const parts: Buffer[] = [];
    let got = 0;

    for (;;) {
      if (connection !== this.reconnections) throw new Error('transferIn error: Unknown(3758097133)');
      if (this.queue.length === 0) {
        const remaining = deadline - Date.now();
        if (remaining <= 0 || !(await this.waitForData(remaining))) {
          if (connection !== this.reconnections) continue;
          if (this.disconnected) throw new Error('transferIn error: Disconnected');
          this.cancelledReads++;
          throw new Error('transferIn error: Cancelled');
        }
        continue;
      }
      const current = this.queue[0]!;
      const take = Math.min(current.length, rounded - got);
      parts.push(current.subarray(0, take));
      got += take;
      if (take < current.length) {
        this.queue[0] = current.subarray(take); // 버퍼가 참 → 전송 완료, 나머지는 다음 전송으로
        break;
      }
      this.queue.shift();
      if (current.length % PACKET !== 0 || got === rounded) break; // 짧은 패킷 or 버퍼 참
      // 패킷 크기 배수로 끝났고(ZLP 없음) 버퍼가 남음 → 실제 USB처럼 다음 데이터를 계속 기다린다.
    }

    const data = Buffer.concat(parts);
    this.truncatedBytes += Math.max(0, data.length - length);
    const result = data.subarray(0, length);
    return { data: new DataView(result.buffer, result.byteOffset, result.byteLength), status: 'ok' };
  }

  async transferOut(ep: number, data: Uint8Array, timeout = 1000): Promise<{ bytesWritten: number; status: string }> {
    this.check(ep === OUT_EP, 'transferOut');
    if (this.stallWrites) {
      await new Promise((r) => setTimeout(r, timeout));
      throw new Error('transferOut error: Cancelled');
    }
    if (this.writeDelayMs > 0) { this.pendingWrites++; await new Promise((r) => setTimeout(r, this.writeDelayMs)); this.pendingWrites--; }
    this.check(true, 'transferOut');
    this.outTransfers.push(data.length);
    try { this.adb.feed(Buffer.from(data)); } catch { this.reconnect(); }
    return { bytesWritten: data.length, status: 'ok' };
  }

  /** 앞 프로세스가 읽다 만 전송들을 IN 엔드포인트에 남긴다. adbd 는 상대가 죽은 줄 모르고 그대로 이어 보낸다 */
  leaveBehind(...transfers: Uint8Array[]): void {
    this.queue.push(...transfers.map((t) => Buffer.from(t)));
    this.wake();
  }

  /** IN 엔드포인트에 아직 읽지 않고 남은 바이트 */
  get unread(): Buffer {
    return Buffer.concat(this.queue);
  }

  /** 폰이 USB 를 놓았다가 잠시 뒤 다시 붙인다 */
  private reconnect(): void {
    this.reconnections++;
    this.absent = true;
    this.adb.restart();
    this.queue.length = 0;
    this.opened = false;
    this.claimed.clear();
    this.wake();
    setTimeout(() => {
      this.absent = false;
      if (this.grabbedOnReturn) this.claimError = new Error('claimInterface error: Busy');
    }, 60);
  }

  /** 케이블 뽑기: 대기 중인 읽기가 Disconnected로 실패한다. */
  unplug(): void {
    this.disconnected = true;
    this.wake();
  }

  // FakeDevice가 보낸 메시지 하나(헤더+payload)를 adbd처럼 두 전송으로 나눈다.
  private fromDevice(bytes: Uint8Array): void {
    const buffer = Buffer.from(bytes);
    if (this.coalesceWrites) {
      this.queue.push(buffer);
    } else {
      this.queue.push(buffer.subarray(0, 24));
      if (buffer.length > 24) this.queue.push(buffer.subarray(24));
    }
    this.wake();
  }

  private waitForData(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== wake);
        resolve(false);
      }, ms);
      const wake = (): void => {
        clearTimeout(timer);
        resolve(!this.disconnected && this.queue.length > 0);
      };
      this.waiters.push(wake);
    });
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    waiters.forEach((w) => w());
  }

  private check(validEndpoint: boolean, op: string): void {
    if (this.disconnected) throw new Error(`${op} error: Disconnected`);
    if (!this.opened || !this.claimed.has(1)) throw new Error(`${op} error: invalid state`);
    if (!validEndpoint) throw new Error(`${op} error: endpoint not found`);
  }
}

/** 돌아오지 않는 네이티브 호출: 약속이 끝나지 않고, 실제처럼 이벤트 루프도 붙잡는다 */
const never = (): Promise<never> => new Promise(() => { setInterval(() => {}, 60_000); });

/**
 * USB 호출 하나가 끝내 돌아오지 않는 기기(맥, node-usb 3.2.1, 2027-01-02).
 * 이름을 읽는 속성(configuration·configurations)은 동기라 부른 스레드를 통째로 멈춘다 — 실제로 메인 스레드가 여기서 멈췄다.
 */
export class StuckUsbDevice extends FakeUsbDevice {
  constructor(services: ServiceHandler, serialNumber: string, readonly stuckAt: 'describe' | 'open' | 'claimInterface' | 'releaseInterface' | 'close') { super(services, serialNumber); }

  private freeze(): void { if (this.stuckAt === 'describe') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); }
  override get configuration(): UsbConfigurationLike { this.freeze(); return super.configuration; }
  override get configurations(): UsbConfigurationLike[] { this.freeze(); return super.configurations; }
  override controlTransferIn(...args: Parameters<FakeUsbDevice['controlTransferIn']>): ReturnType<FakeUsbDevice['controlTransferIn']> { return this.stuckAt === 'describe' ? never() : super.controlTransferIn(...args); }
  /** 몇 번 불렸나 */
  opens = 0;
  override open(): Promise<void> { this.opens++; return this.stuckAt === 'open' ? never() : super.open(); }
  override claimInterface(n: number): Promise<void> { return this.stuckAt === 'claimInterface' ? never() : super.claimInterface(n); }
  override releaseInterface(n: number): Promise<void> { return this.stuckAt === 'releaseInterface' ? never() : super.releaseInterface(n); }
  override close(): Promise<void> { return this.stuckAt === 'close' ? never() : super.close(); }
}

export class FakeUsbBackend implements UsbBackend {
  constructor(public devices: UsbDeviceLike[] = []) {}
  async getDevices(): Promise<UsbDeviceLike[]> {
    return this.devices.filter((d) => !(d as Partial<FakeUsbDevice>).absent);
  }
}
