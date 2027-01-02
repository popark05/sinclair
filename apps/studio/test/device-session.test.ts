// @vitest-environment node
// Studio 작업 프로세스의 기기 연결(studio 02, ADR 0005): 살아 있는 데몬의 디바이스 RPC 가 있으면 거기 붙고, 없으면 직접 연다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { createDeviceServer, publishDeviceRpc, serveHttp, unpublishDeviceRpc, type DeviceBackend } from '@sinclair/device-layer';
import { rpcOverDispatcher } from '@sinclair/engine-mobile';
import { connectDevices } from '../src/worker/device-session.ts';

const fakeBackend = (id: string, model: string): DeviceBackend => ({
  platform: 'android',
  listDevices: async () => [{ id, platform: 'android', model, osVersion: '13', state: 'device', helper: { state: 'ready', version: '0.1.0' } }],
  info: async () => ({ id, platform: 'android', model, osVersion: '13', state: 'device', helper: { state: 'ready', version: '0.1.0' } }),
}) as unknown as DeviceBackend;

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-studio-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('기기 조작(studio 03)', () => {
  it('스냅샷은 스크린샷(base64 PNG)과 트리, 입력은 디바이스 RPC 로(키 이름은 KEYCODE 로)', async () => {
    const calls: string[] = [];
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    const backend = {
      ...fakeBackend('OWN0000002', 'Pixel 7'),
      snapshot: async () => ({ screenshot: { format: 'png', base64: png }, root: { ref: '@e0', role: 'root' }, atomic: true, capturedAt: '2026-11-14T00:00:00.000Z' }),
      tap: async (_: string, p: { x: number; y: number }) => { calls.push(`tap ${p.x},${p.y}`); },
      swipe: async (_: string, a: { x: number; y: number }, b: { x: number; y: number }, d: number) => { calls.push(`swipe ${a.x},${a.y}->${b.x},${b.y} ${d}`); },
      text: async (_: string, t: string) => { calls.push(`text ${t}`); },
      keys: async (_: string, k: string[]) => { calls.push(`keys ${k.join('+')}`); },
      button: async (_: string, b: string) => { calls.push(`button ${b}`); },
    } as unknown as DeviceBackend;
    const c = await connectDevices({ discoveryFile: path.join(dir, 'none.json'), openOwn: async () => ({ rpc: rpcOverDispatcher(createDeviceServer([backend])), close: async () => {} }) });
    expect(await c.snapshot('OWN0000002')).toEqual({ png, root: { ref: '@e0', role: 'root' }, capturedAt: '2026-11-14T00:00:00.000Z' });
    await c.tap('OWN0000002', 10, 20);
    await c.swipe('OWN0000002', { x: 1, y: 2 }, { x: 3, y: 4 }, 300);
    await c.text('OWN0000002', 'abc');
    await c.key('OWN0000002', 'enter');
    await c.key('OWN0000002', 'backspace');
    await c.button('OWN0000002', 'back');
    expect(calls).toEqual(['tap 10,20', 'swipe 1,2->3,4 300', 'text abc', 'keys KEYCODE_ENTER', 'keys KEYCODE_DEL', 'button back']);
  });
});

describe('현재 앱', () => {
  const open = (backend: DeviceBackend) => connectDevices({ discoveryFile: path.join(dir, 'none.json'), openOwn: async () => ({ rpc: rpcOverDispatcher(createDeviceServer([backend])), close: async () => {} }) });
  it('기기가 알려 주는 앞 화면 앱을 쓴다(화면 트리에 resource-id 가 없는 지도 앱도)', async () => {
    const c = await open({ ...fakeBackend('OWN0000002', 'Pixel 7'), foregroundApp: async () => 'com.google.android.apps.maps', dumpUi: async () => ({ ref: '@e0', role: 'root' }) } as unknown as DeviceBackend);
    expect(await c.foregroundApp('OWN0000002')).toBe('com.google.android.apps.maps');
  });
  it('홈 화면(런처)은 앱이 아니다 — 기기가 런처를 알려 줘도 null(실기: 홈에서 현재 앱 → com.sec.android.app.launcher 가 세션·내보내기·Cycle 의 앱이 돼 monkey 실행 실패)', async () => {
    const c = await open({ ...fakeBackend('OWN0000002', 'SM-N981N'), foregroundApp: async () => 'com.sec.android.app.launcher', dumpUi: async () => ({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', testId: 'com.sec.android.app.launcher:id/icon' }] }) } as unknown as DeviceBackend);
    expect(await c.foregroundApp('OWN0000002')).toBeNull();
  });
  it('onHome: 앞 화면이 홈 화면 앱이면 참. 다른 앱이거나 기기가 모르면 거짓', async () => {
    const at = async (foregroundApp: () => Promise<string | undefined>) => (await open({ ...fakeBackend('OWN0000002', 'SM-N981N'), foregroundApp } as unknown as DeviceBackend)).onHome('OWN0000002');
    expect(await at(async () => 'com.sec.android.app.launcher')).toBe(true);
    expect(await at(async () => 'com.android.settings')).toBe(false);
    expect(await at(async () => undefined)).toBe(false);
    expect(await at(async () => { throw new Error('기기가 답하지 않음'); })).toBe(false);
  });
  it('기기 목록에 플랫폼을 싣는다(툴바가 플랫폼이 바뀐 기기 전환을 안다)', async () => {
    const c = await open(fakeBackend('OWN0000002', 'Pixel 7'));
    expect(await c.listDevices()).toEqual([expect.objectContaining({ id: 'OWN0000002', platform: 'android' })]);
  });
  it('기기 목록에 inUse(Run 이 쓰는 중)를 싣는다', async () => {
    const c = await open({ ...fakeBackend('OWN0000002', 'Pixel 7'), listDevices: async () => [{ id: 'OWN0000002', platform: 'android', model: 'Pixel 7', osVersion: '13', state: 'device', inUse: true }] } as unknown as DeviceBackend);
    expect(await c.listDevices()).toEqual([expect.objectContaining({ id: 'OWN0000002', inUse: true })]);
  });

  it('기기가 모르면(구버전 데몬 포함) 화면 트리의 resource-id 패키지로', async () => {
    const c = await open({ ...fakeBackend('OWN0000002', 'Pixel 7'), dumpUi: async () => ({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', testId: 'com.google.android.youtube:id/search' }] }) } as unknown as DeviceBackend);
    expect(await c.foregroundApp('OWN0000002')).toBe('com.google.android.youtube');
  });
});

describe('connectDevices', () => {
  it('발견 파일의 데몬이 살아 있고 응답하면 데몬 RPC 에 붙는다(직접 열지 않음)', async () => {
    const server = await serveHttp(createDeviceServer([fakeBackend('DAEMON0001', 'SM-N981N')]));
    const file = path.join(dir, 'device-rpc.json');
    await publishDeviceRpc(file, { port: server.port, token: server.token, pid: process.pid, agentId: 'node-1' });
    let opened = 0;
    const c = await connectDevices({ discoveryFile: file, openOwn: async () => { opened++; throw new Error('열면 안 됨'); } });
    expect(c.connection).toMatchObject({ mode: 'daemon', detail: expect.stringMatching(/node-1/) });
    expect((await c.listDevices()).map((d) => [d.id, d.model])).toEqual([['DAEMON0001', 'SM-N981N']]);
    expect(opened).toBe(0);
    await c.close();
    await server.close();
  });

  it('발견 파일이 없거나 데몬이 응답하지 않으면 직접 연다', async () => {
    const file = path.join(dir, 'device-rpc.json');
    await publishDeviceRpc(file, { port: 1, token: 't', pid: process.pid }); // 살아 있는 pid 지만 포트가 닫혀 있다
    let closed = 0;
    const c = await connectDevices({ discoveryFile: file, probeTimeoutMs: 500, openOwn: async () => ({ rpc: rpcOverDispatcher(createDeviceServer([fakeBackend('OWN0000002', 'Pixel 7')])), close: async () => { closed++; } }) });
    expect(c.connection).toMatchObject({ mode: 'own' });
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['OWN0000002']);
    await c.close();
    expect(closed).toBe(1);
  });

  it('직접 열기도 실패하면 none 과 사유(기기 목록은 빈 배열)', async () => {
    const c = await connectDevices({ discoveryFile: path.join(dir, 'none.json'), openOwn: async () => { throw new Error('USB 를 열 수 없음'); } });
    expect(c.connection).toEqual({ mode: 'none', detail: expect.stringMatching(/USB 를 열 수 없음/) });
    expect(await c.listDevices()).toEqual([]);
  });
});

// 데몬은 켤 때마다 포트와 토큰이 바뀐다. 처음 읽은 주소만 쓰던 Studio 는 데몬만 다시 켜면 Studio 도 다시 켜야 했다(맥, 2027-01-02)
describe('데몬이 다시 켜지면 Studio 를 켜 둔 채 새 데몬에 붙는다', () => {
  const daemon = async (id: string, over: Partial<DeviceBackend> = {}) => {
    const srv = await serveHttp(createDeviceServer([{ ...fakeBackend(id, 'Pixel 7'), ...over } as DeviceBackend]));
    const file = path.join(dir, 'device-rpc.json');
    return { srv, file, publish: () => publishDeviceRpc(file, { port: srv.port, token: srv.token, pid: process.pid, agentId: id }), stop: async () => { await unpublishDeviceRpc(file, process.pid); await srv.close(); } };
  };
  const neverOwn = async (): Promise<never> => { throw new Error('데몬의 USB 를 다투면 안 됨'); };

  it('꺼진 동안은 사유를 알리고(직접 열지 않는다), 켜지면 다음 호출부터 새 데몬으로', async () => {
    const a = await daemon('OLD'); await a.publish();
    const c = await connectDevices({ discoveryFile: a.file, openOwn: neverOwn });
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['OLD']);
    await a.stop();
    await expect(c.listDevices()).rejects.toThrow(/데몬이 꺼져 있음.*저절로/);
    const taps: string[] = [];
    const b = await daemon('NEW', { tap: async (_id, p) => { taps.push(`${p.x},${p.y}`); } } as Partial<DeviceBackend>); await b.publish();
    await c.tap('NEW', 3, 4); // 보내지 못한 입력은 새 데몬에 한 번
    expect(taps).toEqual(['3,4']);
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['NEW']);
    expect(c.connection).toMatchObject({ mode: 'daemon', detail: expect.stringMatching(/NEW/) });
    await b.stop();
  });

  it('한꺼번에 부른 것도 모두 새 데몬에서 답을 받는다', async () => {
    const a = await daemon('OLD'); await a.publish();
    const c = await connectDevices({ discoveryFile: a.file, openOwn: neverOwn });
    await a.stop();
    const b = await daemon('NEW'); await b.publish();
    expect((await Promise.all([1, 2, 3, 4].map(() => c.listDevices()))).map((l) => l[0]!.id)).toEqual(['NEW', 'NEW', 'NEW', 'NEW']);
    await b.stop();
  });

  it('옛 포트를 다른 프로그램이 쓰고 있어도(토큰 거절) 새 데몬으로', async () => {
    const a = await daemon('OLD'); await a.publish();
    const c = await connectDevices({ discoveryFile: a.file, openOwn: neverOwn });
    await a.stop();
    const other = http.createServer((_q, r) => { r.writeHead(401).end(); });
    await new Promise<void>((r) => other.listen(a.srv.port, '127.0.0.1', r));
    const b = await daemon('NEW'); await b.publish();
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['NEW']);
    other.closeAllConnections(); other.close();
    await b.stop();
  });

  it('데몬이 받은 뒤 끊긴 입력은 다시 보내지 않는다(두 번 눌릴 수 있다). 그다음 것부터 새 데몬으로', async () => {
    const got: string[] = [];
    const dying = http.createServer((q, r) => { let t = ''; q.on('data', (d) => { t += d; }); q.on('end', () => { const m = JSON.parse(t) as { id: number; method: string }; if (m.method === 'devices.list') { r.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: [] })); return; } got.push(`옛 ${m.method}`); q.socket.destroy(); }); });
    await new Promise<void>((r) => dying.listen(0, '127.0.0.1', r));
    const file = path.join(dir, 'device-rpc.json');
    await publishDeviceRpc(file, { port: (dying.address() as { port: number }).port, token: 't', pid: process.pid });
    const c = await connectDevices({ discoveryFile: file, openOwn: neverOwn });
    const b = await daemon('NEW', { tap: async () => { got.push('새 tap'); } } as Partial<DeviceBackend>); await b.publish();
    await expect(c.tap('NEW', 1, 1)).rejects.toThrow(/연결하지 못함/);
    expect(got).toEqual(['옛 device.io.tap']);
    await c.tap('NEW', 1, 1);
    expect(got).toEqual(['옛 device.io.tap', '새 tap']);
    dying.closeAllConnections(); dying.close();
    await b.stop();
  });

  it('붙어 있는 데몬이 살아 있으면 다른 데몬이 파일을 새로 써도 옮겨 가지 않는다', async () => {
    const a = await daemon('OLD'); await a.publish();
    const c = await connectDevices({ discoveryFile: a.file, openOwn: neverOwn });
    const b = await daemon('NEW'); await b.publish();
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['OLD']);
    await a.srv.close(); await b.stop();
  });
});
