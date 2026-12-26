// @vitest-environment node
// EverMock 과의 USB 약속: 표시를 먼저 남기고, 켜져 있는 EverMock 이 놓은 뒤에야 USB 를 연다
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { holdUsb } from '../src/android/usb-hold.ts';
import { createAndroidBackend } from '../src/android/android-backend.ts';
import { FakeAndroid } from './adb/fake-android.ts';
import { FakeUsbBackend, FakeUsbDevice } from './adb/fake-usb.ts';

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

function data() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-hold-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const holders = () => { const d = path.join(dir, 'sinclair', 'usb-holders'); return fs.existsSync(d) ? fs.readdirSync(d).map((f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')) as { pid: number; owner: string; devices: string[] }) : []; };
  return { dir, holders };
}
async function everMock(dir: string, reply: (res: http.ServerResponse) => void, pid = process.pid) {
  const calls: string[] = [];
  const server = http.createServer((req, res) => { calls.push(`${req.method} ${req.url} ${req.headers.authorization}`); reply(res); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  fs.mkdirSync(path.join(dir, 'EverMock'));
  fs.writeFileSync(path.join(dir, 'EverMock', 'control.json'), JSON.stringify({ port: (server.address() as AddressInfo).port, token: 't', pid }));
  return calls;
}

describe('holdUsb', () => {
  it('EverMock 이 없으면 표시만 남기고, 놓으면 지운다', async () => {
    const { dir, holders } = data();
    const hold = await holdUsb({ dataDir: dir });
    hold.setDevices(['P1']);
    expect(holders()).toEqual([{ pid: process.pid, owner: 'Sinclair', devices: ['P1'] }]);
    hold.release();
    expect(holders()).toEqual([]);
  });

  it('EverMock 이 켜져 있으면, 표시가 있는 상태에서 놓으라고 하고 그 답을 기다린다', async () => {
    const { dir, holders } = data();
    let seen = 0;
    const calls = await everMock(dir, (res) => { seen = holders().length; res.end('{}'); });
    cleanups.push((await holdUsb({ dataDir: dir })).release);
    expect(calls).toEqual(['POST /v1/usb/release Bearer t']);
    expect(seen).toBe(1); // 물어보기 전에 표시가 있었다
  });

  it('놓지 못했다고 하거나 답이 없으면 던지고 표시를 거둔다', async () => {
    const { dir, holders } = data();
    await everMock(dir, (res) => { res.statusCode = 500; res.end('{}'); });
    await expect(holdUsb({ dataDir: dir })).rejects.toThrow(/EverMock/);
    const b = data();
    await everMock(b.dir, () => {});
    await expect(holdUsb({ dataDir: b.dir, timeoutMs: 50 })).rejects.toThrow(/EverMock/);
    expect([...holders(), ...b.holders()]).toEqual([]);
  });

  it('강제 종료된 EverMock 이 남긴 파일은 무시한다', async () => {
    const { dir } = data();
    const calls = await everMock(dir, (res) => res.end('{}'), 2 ** 30);
    cleanups.push((await holdUsb({ dataDir: dir })).release);
    expect(calls).toEqual([]);
  });
});

describe('AndroidBackend 와 USB 약속', () => {
  const usb = () => new FakeUsbBackend([new FakeUsbDevice(new FakeAndroid().services, 'PHONE1')]);
  const options = { helperApkPath: '/없음.apk', dadb: { keyPair: null, includeEmulators: false, usb: { idlePollMs: 20, claimRetries: 0 } } };

  it('처음 열거하기 전에 쥐고, 닫으면 놓는다', async () => {
    const { dir, holders } = data();
    const backend = createAndroidBackend({ ...options, usbBackend: usb(), usbHold: { dataDir: dir } });
    await Promise.all([backend.listDevices(), backend.listDevices()]);
    expect(holders()).toEqual([expect.objectContaining({ devices: ['PHONE1'] })]);
    await backend.close();
    expect(holders()).toEqual([]);
  });

  it('EverMock 이 놓지 않으면 USB 를 열거하지 않는다', async () => {
    const { dir } = data();
    await everMock(dir, (res) => { res.statusCode = 500; res.end('{}'); });
    const fake = usb();
    let listed = 0;
    const list = fake.getDevices.bind(fake);
    fake.getDevices = async () => { listed++; return list(); };
    const backend = createAndroidBackend({ ...options, usbBackend: fake, usbHold: { dataDir: dir } });
    cleanups.push(() => backend.close());
    await expect(backend.listDevices()).rejects.toThrow(/EverMock/);
    expect(listed).toBe(0);
  });
});
