// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import * as crypto from 'node:crypto';
import { Dadb } from '../../src/adb/dadb.ts';
import { UsbTransport, accessHint, findAdbInterface } from '../../src/adb/transport/usb.ts';
import { listUsbAdbDevices } from '../../src/adb/transport/usb-discovery.ts';
import {
  AdbConnectException,
  AdbConnectionClosedException,
  AdbTimeoutException,
  AdbUsbAccessException
} from '../../src/adb/errors.ts';
import { FakeAndroid } from './fake-android.ts';
import { FakeUsbBackend, FakeUsbDevice } from './fake-usb.ts';
import { msg } from './fake-adbd.ts';
import { AdbKeyPair } from '../../src/adb/protocol/key-pair.ts';
import { encodeHeader } from '../../src/adb/protocol/message.ts';
import { CMD_CLSE, CMD_WRTE } from '../../src/adb/protocol/constants.ts';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function setup(options: { idlePollMs?: number; writeTimeoutMs?: number } = {}) {
  const phone = new FakeAndroid();
  const usbDevice = new FakeUsbDevice(phone.services);
  const backend = new FakeUsbBackend([usbDevice]);
  const dadb = Dadb.fromUsb('FAKE123', {
    keyPair: null,
    usbBackend: backend,
    ...(options.writeTimeoutMs === undefined ? {} : { writeTimeoutMs: options.writeTimeoutMs }),
    usb: { idlePollMs: options.idlePollMs ?? 50 },
    // 테스트가 실제 adb server(5037)에 닿지 않도록. 대체 경로는 adb-server.test.ts에서 검증.
    adbServerFallback: false
  });
  cleanups.push(() => dadb.close());
  return { phone, usbDevice, backend, dadb };
}

/** 목록에서 찾은 대로의 기기(UsbTransport.open 이 받는 것) */
const found = async (device: FakeUsbDevice) => (await listUsbAdbDevices(new FakeUsbBackend([device])))[0]!;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('findAdbInterface / listUsbAdbDevices', () => {
  it('MTP 등 다른 인터페이스 사이에서 ADB 인터페이스(0xff/0x42/0x01)와 bulk 엔드포인트를 찾음', () => {
    const device = new FakeUsbDevice(() => undefined);
    expect(findAdbInterface(device)).toEqual({
      configurationValue: 1,
      needsConfiguration: false,
      interfaceNumber: 1,
      alternateSetting: 0,
      inEndpoint: 1,
      outEndpoint: 2,
      packetSize: 512
    });
  });

  it('구성이 선택되지 않은 기기(macOS 0xEF 등)는 전체 구성 목록에서 찾고 선택 필요로 표시', () => {
    const device = new FakeUsbDevice(() => undefined);
    device.configurationSelected = false;
    expect(findAdbInterface(device)).toMatchObject({
      configurationValue: 1,
      needsConfiguration: true,
      interfaceNumber: 1
    });
  });

  it('ADB 인터페이스가 없거나 configuration을 읽을 수 없으면 undefined', () => {
    const noAdb = new FakeUsbDevice(() => undefined);
    noAdb.hasAdb = false;
    const locked = new FakeUsbDevice(() => undefined);
    locked.configurationThrows = true;
    expect(findAdbInterface(noAdb)).toBeUndefined();
    expect(findAdbInterface(locked)).toBeUndefined();
  });

  it('ADB 기기만 나열, 시리얼이 없으면 버스 위치로 식별', async () => {
    const a = new FakeUsbDevice(() => undefined, 'SERIAL_A');
    const keyboard = new FakeUsbDevice(() => undefined, 'KBD');
    keyboard.hasAdb = false;
    const noSerial = Object.assign(new FakeUsbDevice(() => undefined, null), { bus: '1-2', address: 7 });
    const list = await listUsbAdbDevices(new FakeUsbBackend([a, keyboard, noSerial]));
    expect(list.map((d) => d.serial)).toEqual(['SERIAL_A', 'usb:1-2-7']);
    expect(list[0]).toMatchObject({ vendorId: 0x18d1, productName: 'Fake Pixel' });
  });

  it('Dadb.list: USB 기기(에뮬레이터 제외 옵션)', async () => {
    const backend = new FakeUsbBackend([new FakeUsbDevice(() => undefined, 'A'), new FakeUsbDevice(() => undefined, 'B')]);
    const list = await Dadb.list({
      usbBackend: backend,
      includeEmulators: false,
      includeAdbServer: false,
      keyPair: null
    });
    expect(list.map((d) => d.serial)).toEqual(['A', 'B']);
  });
});

describe('UsbTransport + Dadb.fromUsb', () => {
  it('인터페이스를 점유하고 halt를 지운 뒤 shell 왕복', async () => {
    const { dadb, usbDevice } = setup();
    expect((await dadb.shell('echo hello')).output).toBe('hello\n');
    expect(usbDevice.claimed.has(1)).toBe(true);
    expect(usbDevice.clearedHalts).toEqual(['in1', 'out2']);
  });

  it('큰 push/pull(3MB): payload가 패킷 크기 배수여도 잘림·교착 없이 전송', async () => {
    const { dadb, phone, usbDevice } = setup();
    const content = crypto.randomBytes(3 * 1024 * 1024 + 123);
    expect((await dadb.push(content, '/data/local/tmp/big')).success).toBe(true);
    expect(phone.files.get('/data/local/tmp/big')!.data.equals(content)).toBe(true);

    const chunks: Buffer[] = [];
    expect((await dadb.pull((c) => void chunks.push(c), '/data/local/tmp/big')).success).toBe(true);
    expect(Buffer.concat(chunks).equals(content)).toBe(true);
    expect(usbDevice.truncatedBytes).toBe(0);
  });

  it('기기가 ZLP 없이 패킷 크기 배수 payload(512/4096)를 보내도 교착 없이 받음', async () => {
    // 큰 버퍼로 뭉뚱그려 읽으면 전송이 끝나지 않고, 기기는 우리 OKAY를 기다려 교착된다.
    const usbDevice = new FakeUsbDevice((destination) => {
      const m = /^blob:(\d+)$/.exec(destination);
      return m ? (s) => void s.send(Buffer.alloc(Number(m[1]), 7)).then(() => s.close()) : undefined;
    });
    const dadb = Dadb.fromUsb('FAKE123', {
      keyPair: null,
      usbBackend: new FakeUsbBackend([usbDevice]),
      usb: { idlePollMs: 50, payloadTimeoutMs: 500 }
    });
    cleanups.push(() => dadb.close());
    for (const size of [512, 4096, 1024 * 3]) {
      const out = await (await dadb.open(`blob:${size}`)).readAll(2000);
      expect(out.length).toBe(size);
    }
    expect(usbDevice.truncatedBytes).toBe(0);
  });

  it('패킷 크기 배수 길이의 쓰기 뒤에는 ZLP(길이 0 전송)를 보냄', async () => {
    const { dadb, usbDevice } = setup();
    // 256KB(= maxPayload, 512의 배수) WRTE가 생기도록 큰 데이터를 보낸다.
    await dadb.push(crypto.randomBytes(600_000), '/data/local/tmp/z');
    const transfers = usbDevice.outTransfers;
    const zlpAfter = transfers.flatMap((len, i) => (transfers[i + 1] === 0 ? [len] : []));
    expect(zlpAfter.length).toBeGreaterThan(0);
    expect(zlpAfter.every((len) => len > 0 && len % 512 === 0)).toBe(true);
    // 배수가 아닌 전송 뒤에는 ZLP가 없다.
    transfers.forEach((len, i) => {
      if (len % 512 !== 0) expect(transfers[i + 1]).not.toBe(0);
    });
  });

  it('유휴 상태에서는 헤더 읽기를 재시도하고, 이후 데이터도 정상 수신', async () => {
    const { dadb, usbDevice } = setup({ idlePollMs: 20 });
    await dadb.shell('echo a');
    await wait(120);
    expect(usbDevice.cancelledReads).toBeGreaterThan(2);
    expect((await dadb.shell('echo b')).output).toBe('b\n');
    expect(usbDevice.truncatedBytes).toBe(0);
  });

  it('다른 프로그램이 인터페이스를 점유 중이면 AdbUsbAccessException(adb kill-server 안내)', async () => {
    const { usbDevice } = setup();
    usbDevice.claimError = new Error('claimInterface error: Busy');
    // adb server 대체 경로를 끈 상태에서 원래 오류가 그대로 나오는지.
    const dadb = Dadb.fromUsb('FAKE123', {
      keyPair: null,
      usbBackend: new FakeUsbBackend([usbDevice]),
      adbServerFallback: false,
      usb: { claimRetries: 0 }
    });
    cleanups.push(() => dadb.close());
    const thrown = await dadb.shell('echo x').catch((e) => e);
    expect(thrown).toBeInstanceOf(AdbUsbAccessException);
    expect(thrown).toBeInstanceOf(AdbConnectException);
    expect(thrown.message).toContain('adb kill-server');
    expect(usbDevice.opened).toBe(false);
  });

  it('구성이 선택되지 않은 기기는 열 때 구성을 선택하고 연결', async () => {
    const { dadb, usbDevice } = setup();
    usbDevice.configurationSelected = false;
    expect((await dadb.shell('echo configured')).output).toBe('configured\n');
    expect(usbDevice.selectedConfigurations).toEqual([1]);
  });

  it('점유가 일시적으로 실패하면 claimRetries만큼 재시도(Windows 인터페이스 준비 지연)', async () => {
    const phone = new FakeAndroid();
    const usbDevice = new FakeUsbDevice(phone.services);
    usbDevice.claimFailures = 2;
    const transport = await UsbTransport.open(await found(usbDevice), { claimRetries: 2, idlePollMs: 20 });
    expect(usbDevice.claimed.has(1)).toBe(true);
    await transport.close();

    usbDevice.claimFailures = 1;
    await expect(UsbTransport.open(await found(usbDevice), { claimRetries: 0 })).rejects.toBeInstanceOf(AdbUsbAccessException);
  });

  it('점유 실패 안내는 Windows에서 WinUSB 드라이버를 함께 안내', () => {
    expect(accessHint('darwin')).toContain('adb kill-server');
    expect(accessHint('darwin')).not.toContain('WinUSB');
    expect(accessHint('win32')).toContain('WinUSB');
    expect(accessHint('win32')).toContain('adb kill-server');
  });

  it('시리얼로 기기를 찾지 못하면 AdbConnectException', async () => {
    const { dadb, backend } = setup();
    backend.devices = [];
    await expect(dadb.shell('echo x')).rejects.toBeInstanceOf(AdbConnectException);
  });

  it('케이블을 뽑으면 대기 작업이 실패하고, 다시 꽂으면 다음 작업에서 재연결', async () => {
    const { dadb, usbDevice, backend, phone } = setup();
    const sh = await dadb.openShell();
    const pending = sh.read();
    usbDevice.unplug();
    await expect(pending).rejects.toBeInstanceOf(AdbConnectionClosedException);

    // 재연결: 같은 시리얼의 새 USBDevice 객체.
    backend.devices = [new FakeUsbDevice(phone.services)];
    expect((await dadb.shell('echo back')).output).toBe('back\n');
  });

  it('쓰기가 멈추면 writeTimeout 후 AdbTimeoutException', async () => {
    const { dadb, usbDevice } = setup({ writeTimeoutMs: 50 });
    await dadb.shell('echo warmup');
    usbDevice.stallWrites = true;
    await expect(dadb.shell('echo x')).rejects.toBeInstanceOf(AdbTimeoutException);
  });

  it('close는 읽기 루프를 멈추고 인터페이스를 놓고 기기를 닫음', async () => {
    const phone = new FakeAndroid();
    const usbDevice = new FakeUsbDevice(phone.services);
    const transport = await UsbTransport.open(await found(usbDevice), { idlePollMs: 20 });
    let closed = false;
    transport.onClose(() => (closed = true));

    await transport.close();
    expect(closed).toBe(true);
    expect(usbDevice.claimed.size).toBe(0);
    expect(usbDevice.opened).toBe(false);
    const calls = usbDevice.transferInCalls;
    await wait(60);
    expect(usbDevice.transferInCalls).toBe(calls);
  });

  it('reverse도 USB 위에서 동작', async () => {
    const { dadb, phone } = setup();
    const net = await import('node:net');
    const sockets: import('node:net').Socket[] = [];
    const server = net.createServer((s) => {
      sockets.push(s);
      s.on('error', () => {});
      s.on('data', (d) => s.write(d.toString().toUpperCase()));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(
      () =>
        new Promise<void>((r) => {
          sockets.forEach((s) => s.destroy());
          server.close(() => r());
        })
    );
    const port = (server.address() as import('node:net').AddressInfo).port;

    await dadb.reverse('tcp:8080', `tcp:${port}`);
    const app = (await phone.connectReverse(8080))!;
    await app.send('via usb');
    expect((await app.readBytes(7))?.toString()).toBe('VIA USB');
  });
});

describe('UsbTransport.open: 이전 세션 잔여 데이터', () => {
  it('IN 엔드포인트에 이전 세션의 패킷(CLSE 등)이 남아 있어도 비우고 정상 연결한다', async () => {
    const { phone, usbDevice, dadb } = setup({ idlePollMs: 20 });
    // 이전 프로세스가 닫히며 adbd 가 보낸 CLSE 가 아직 파이프에 남아 있는 상황
    usbDevice.adb.send(msg(CMD_CLSE, 0x5b, 0x0b));
    usbDevice.adb.send(msg(CMD_CLSE, 0x5c, 0x0c));
    const r = await dadb.shell('echo hi');
    expect(r.output).toBe('hi\n');
    expect(phone.shellCommands).toEqual(['echo hi']);
  });

  /** 실제 설정(유휴 읽기 60초, 본문 30초)에 가깝게: 어긋난 연결이 시간 초과로 저절로 풀리지 않는다 */
  const real = (usbDevice: FakeUsbDevice, keyPair: AdbKeyPair | null = null, authTimeoutMs = 60_000): Dadb => {
    usbDevice.strictBorrow = true;
    const dadb = Dadb.fromUsb('FAKE123', { keyPair, authTimeoutMs, usbBackend: new FakeUsbBackend([usbDevice]), usb: { idlePollMs: 60_000, payloadTimeoutMs: 30_000 } });
    cleanups.push(() => dadb.close());
    return dadb;
  };

  it('앞 프로세스가 메시지 본문을 읽다 만 채 죽었어도 곧바로 연결한다 — 남은 본문을 헤더로 읽어 엉뚱한 길이를 30초 넘게 기다렸다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    usbDevice.leaveBehind(Buffer.alloc(5_000, 0x41)); // 헤더로 읽으면 본문이 1GB 라고 한다
    expect((await real(usbDevice).shell('echo hi')).output).toBe('hi\n');
  }, 3_000);

  it('실시간 화면처럼 메시지가 계속 오는 중에 닫아도, 받던 메시지는 끝까지 읽어 다음 연결에 조각을 남기지 않는다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    const transport = await UsbTransport.open(await found(usbDevice), { idlePollMs: 60_000 });
    const frame = Buffer.alloc(4_000, 0x41);
    const closing = transport.close();
    usbDevice.leaveBehind(encodeHeader(CMD_WRTE, 7, 1, frame), frame);
    await closing;
    expect(usbDevice.pendingReads).toBe(0);
    // 남은 것이 있으면 메시지의 처음부터다
    const rest = usbDevice.unread;
    if (rest.length) expect(rest.readUInt32LE(20)).toBe((rest.readUInt32LE(0) ^ 0xffffffff) >>> 0);
  });

  it('허용을 기다리다 닫은 연결이 다음 연결의 응답을 가로채지 않는다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    usbDevice.adb.requireAuth = true;
    const keyPair = new AdbKeyPair(crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, Buffer.from('KEY\0'));
    const dadb = real(usbDevice, keyPair, 50);
    await expect(dadb.shell('echo hi')).rejects.toThrow(/허용/);
    expect([usbDevice.pendingReads, usbDevice.opened]).toEqual([0, false]);
    usbDevice.adb.trusted = true; // 그 사이 사용자가 허용했다
    expect((await dadb.shell('echo hi')).output).toBe('hi\n');
  }, 5_000);

  it('메시지를 보내는 중에 닫아도 그 메시지는 끝까지 보낸다 — 헤더만 보내고 끝나면 폰이 나머지를 기다리며 다음 연결의 인사를 그 본문으로 삼킨다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    const dadb = real(usbDevice);
    await dadb.connect();
    usbDevice.writeDelayMs = 20;
    const working = dadb.shell('echo hi').catch((e: unknown) => e);
    await expect.poll(() => usbDevice.pendingWrites, { interval: 1 }).toBe(1); // 헤더가 가는 중이다
    await dadb.close();
    expect(await working).toBeInstanceOf(Error);
    expect([usbDevice.adb.midMessage, usbDevice.reconnections, usbDevice.opened]).toEqual([false, 0, false]);
    expect((await dadb.shell('echo again')).output).toBe('again\n');
  }, 3_000);

  it('끝낸 연결은 다시 붙지 않는다: 붙는 순간에 끝내도 새 연결을 남기지 않는다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    const dadb = real(usbDevice);
    await dadb.connect();
    usbDevice.writeDelayMs = 5;
    // 연결을 쓰던 일은 끊기면 스스로 다시 연결한다
    const working = [dadb.shell('echo 1').catch(() => dadb.shell('echo 2')), dadb.close().then(() => dadb.shell('echo 3'))].map((p) => p.catch((e: unknown) => e));
    await new Promise((r) => setTimeout(r, 160)); // 닫힌 뒤 새 연결이 잔여 입력을 비우는 중이다
    await dadb.dispose();
    const sent = usbDevice.outTransfers.length;
    expect((await Promise.all(working)).every((r) => r instanceof AdbConnectionClosedException)).toBe(true);
    await expect(dadb.shell('echo late')).rejects.toBeInstanceOf(AdbConnectionClosedException);
    expect([usbDevice.outTransfers.length, usbDevice.opened, usbDevice.adb.midMessage]).toEqual([sent, false, false]);
  }, 3_000);

  it('연결하는 중에 닫으면 그 연결도 닫는다: 반쯤 연 연결을 두고 끝나지 않는다', async () => {
    const usbDevice = new FakeUsbDevice(new FakeAndroid().services);
    usbDevice.adb.requireAuth = true;
    const keyPair = new AdbKeyPair(crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, Buffer.from('KEY\0'));
    const dadb = real(usbDevice, keyPair);
    const connecting = dadb.connect().catch((e: unknown) => e);
    await expect.poll(() => usbDevice.adb.approvalPrompts).toBe(1);
    await dadb.close();
    expect(await connecting).toBeInstanceOf(Error);
    expect([usbDevice.pendingReads, usbDevice.opened]).toEqual([0, false]);
  }, 5_000);
});

describe('UsbTransport: 헤더와 payload 가 한 전송에 섞여 와도 읽는다', () => {
  it('짧은 응답과 패킷 여러 개짜리 큰 응답 모두 정확히 받고 다음 메시지와 어긋나지 않는다', async () => {
    const { phone, usbDevice, dadb } = setup({ idlePollMs: 20 });
    usbDevice.coalesceWrites = true;
    expect((await dadb.shell('echo hi')).output).toBe('hi\n');
    const big = 'x'.repeat(3000);
    expect((await dadb.shell(`echo ${big}`)).output).toBe(`${big}\n`);
    expect((await dadb.shell('echo after')).output).toBe('after\n');
    expect(phone.shellCommands).toEqual(['echo hi', `echo ${big}`, 'echo after']);
  });
});
