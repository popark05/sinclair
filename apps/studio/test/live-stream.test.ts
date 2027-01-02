// @vitest-environment node
// Studio 실시간 화면 중계(live-stream 03): 작업 프로세스의 로컬 스트림 서버가 /live/:deviceId 를 연다(토큰) —
// 데몬 모드는 데몬 디바이스 RPC 의 /stream 을, 직접 모드는 자기 디스패처를 그대로 흘린다. 형식은 protocol stream-frames.
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createDeviceServer, publishDeviceRpc, serveHttp, unpublishDeviceRpc, type DeviceBackend, type DeviceStream } from '@sinclair/device-layer';
import { rpcOverDispatcher } from '@sinclair/engine-mobile';
import { createStreamFrameParser, type StreamFrame } from '@sinclair/protocol';
import { connectDevices } from '../src/worker/device-session.ts';
import { startLiveServer } from '../src/worker/live-server.ts';

let closed = 0;
const backend = (): DeviceBackend => ({
  platform: 'android',
  listDevices: async () => [{ id: 'SER1', platform: 'android', model: 'M', osVersion: '14', state: 'device' }],
  info: async () => ({ id: 'SER1', platform: 'android', model: 'M', osVersion: '14', state: 'device' }),
  screenshot: async () => new Uint8Array(), dumpUi: async () => ({ ref: '@e0', role: 'root' }),
  tap: async () => {}, longPress: async () => {}, swipe: async () => {}, text: async () => {}, keys: async () => {}, button: async () => {},
  launchApp: async () => {}, terminateApp: async () => {}, openUrl: async () => {},
  stream: async (): Promise<DeviceStream> => {
    let open = true;
    async function* frames(): AsyncGenerator<StreamFrame> {
      yield { kind: 'config', config: { codec: 'h264', width: 8, height: 16, deviceWidth: 80, deviceHeight: 160 } };
      for (let i = 0; open; i++) { yield { kind: 'h264', key: i === 0, data: new Uint8Array([0, 0, 0, 1, i]) }; await new Promise((r) => setTimeout(r, 15)); }
    }
    return { frames: frames(), close: async () => { if (open) { open = false; closed++; } } };
  },
} as unknown as DeviceBackend);
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const c of cleanups.splice(0)) await c(); });

async function readFrames(url: string, n: number, ac: AbortController): Promise<StreamFrame[]> {
  const res = await fetch(url, { signal: ac.signal });
  expect(res.status).toBe(200);
  const parser = createStreamFrameParser();
  const out: StreamFrame[] = [];
  const reader = res.body!.getReader();
  while (out.length < n) { const { value } = await reader.read(); out.push(...parser.push(value!)); }
  return out.slice(0, n); // 한 덩어리에 여러 프레임이 올 수 있다(부하에서)
}

describe('Studio 실시간 화면 중계', () => {
  it('첫 프레임 전에 기기 스트림이 실패하면 503 과 그 사유(헤더를 첫 프레임 뒤에 보낸다)', async () => {
    async function* failing(): AsyncGenerator<StreamFrame> { throw new Error('iPhone 실시간 화면이 15초 동안 프레임을 내지 않음'); }
    const live = await startLiveServer({ openStream: async () => ({ frames: failing(), close: async () => {} }) });
    cleanups.push(() => live.close());
    const res = await fetch(live.urlFor('X'));
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/프레임을 내지 않음/);
  });

  for (const mode of ['daemon', 'own'] as const) {
    it(`${mode}: /live/:deviceId 가 기기 스트림을 흘리고, 끊으면 기기 스트림을 닫는다; 토큰이 틀리면 401`, async () => {
      closed = 0;
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
      cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
      const discoveryFile = path.join(tmp, 'device-rpc.json');
      const server = createDeviceServer([backend()]);
      if (mode === 'daemon') {
        const srv = await serveHttp(server);
        cleanups.push(() => srv.close());
        await publishDeviceRpc(discoveryFile, { port: srv.port, token: srv.token, pid: process.pid, agentId: 'n' });
      }
      const conn = await connectDevices({ discoveryFile, openOwn: async () => ({ rpc: rpcOverDispatcher(server), openStream: (id, o) => server.openStream!(id, o), close: async () => {} }) });
      expect(conn.connection.mode).toBe(mode);
      const live = await startLiveServer({ openStream: (id) => conn.openStream!(id, {}) });
      cleanups.push(() => live.close());
      const ac = new AbortController();
      const frames = await readFrames(live.urlFor('SER1'), 3, ac);
      expect(frames.map((f) => f.kind)).toEqual(['config', 'h264', 'h264']);
      ac.abort();
      for (let i = 0; i < 50 && closed === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(closed).toBe(1);
      expect((await fetch(live.urlFor('SER1').replace(/token=[^&]+/, 'token=bad'))).status).toBe(401);
    });
  }

  it('daemon: 데몬이 다시 켜지면 같은 주소로 다시 열 때 새 데몬의 화면이 나온다(꺼진 동안은 503 과 사유)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const discoveryFile = path.join(tmp, 'device-rpc.json');
    const start = async () => { const s = await serveHttp(createDeviceServer([backend()])); await publishDeviceRpc(discoveryFile, { port: s.port, token: s.token, pid: process.pid }); return s; };
    const a = await start();
    const conn = await connectDevices({ discoveryFile, openOwn: async () => { throw new Error('열면 안 됨'); } });
    const live = await startLiveServer({ openStream: (id) => conn.openStream!(id, {}) });
    cleanups.push(() => live.close());
    const first = await fetch(live.urlFor('SER1'));
    const reader = first.body!.getReader();
    await reader.read();
    await unpublishDeviceRpc(discoveryFile, process.pid);
    await a.close(); // 실시간 화면을 보고 있어도 데몬은 끝난다
    for (;;) if ((await reader.read().catch(() => ({ done: true }))).done) break; // 보던 것은 끝난다
    const gap = await fetch(live.urlFor('SER1'));
    expect([gap.status, await gap.text()]).toEqual([503, expect.stringMatching(/데몬이 꺼져 있음/)]);
    const b = await start();
    cleanups.push(() => b.close());
    const ac = new AbortController();
    expect((await readFrames(live.urlFor('SER1'), 2, ac)).map((f) => f.kind)).toEqual(['config', 'h264']);
    ac.abort();
  });

  it('daemon: 멈춘 화면이라 프레임이 오래 없어도 끊지 않는다 — Node 의 fetch 는 본문이 5분 조용하면 끊는다(여기서는 0.1초로 줄여 본다)', async () => {
    const symbol = Symbol.for('undici.globalDispatcher.1');
    await fetch('data:,').catch(() => {}); // 기본 디스패처를 만든다
    const holder = globalThis as unknown as Record<symbol, { dispatch(o: object, h: object): boolean }>;
    const real = holder[symbol]!;
    holder[symbol] = { dispatch: (o, h) => real.dispatch({ ...o, bodyTimeout: 100 }, h) };
    cleanups.push(() => { holder[symbol] = real; });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    let move: (() => void) | undefined;
    const quiet = { ...backend(), stream: async (): Promise<DeviceStream> => ({
      frames: (async function* (): AsyncGenerator<StreamFrame> {
        yield { kind: 'config', config: { codec: 'h264', width: 8, height: 16, deviceWidth: 80, deviceHeight: 160 } };
        await new Promise<void>((r) => { move = r; });
        yield { kind: 'h264', key: true, data: new Uint8Array([9]) };
      })(), close: async () => {},
    }) } as unknown as DeviceBackend;
    const srv = await serveHttp(createDeviceServer([quiet]));
    cleanups.push(() => srv.close());
    const discoveryFile = path.join(tmp, 'device-rpc.json');
    await publishDeviceRpc(discoveryFile, { port: srv.port, token: srv.token, pid: process.pid, agentId: 'n' });
    const conn = await connectDevices({ discoveryFile, openOwn: async () => { throw new Error('데몬으로 붙어야 한다'); } });
    const stream = await conn.openStream!('SER1', {});
    cleanups.push(() => stream.close());
    const frames = stream.frames[Symbol.asyncIterator]();
    expect((await frames.next()).value).toMatchObject({ kind: 'config' });
    const next = frames.next();
    next.catch(() => {});
    await new Promise((r) => setTimeout(r, 1_500)); // undici 의 시계는 0.5~1초 단위로 본다
    move!();
    expect((await next).value).toMatchObject({ kind: 'h264', key: true });
  });
});
