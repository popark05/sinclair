// rpcOverHttp: 디바이스 레이어가 멈추거나 죽으면 테스트 실패가 아니라 기기 문제(device-unavailable → blocked)다
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMobileEngine, httpTimeoutMs, rpcOverHttp } from '../src/index.ts';

let server: http.Server | undefined;
afterEach(async () => { server?.closeAllConnections(); await new Promise((r) => (server ? server.close(r) : r(undefined))); server = undefined; });
const listen = (h: http.RequestListener): Promise<number> => new Promise((r) => { server = http.createServer(h).listen(0, '127.0.0.1', () => r((server!.address() as AddressInfo).port)); });

describe('rpcOverHttp 의 전송 실패', () => {
  it('답하지 않으면 기한 뒤 device-unavailable', async () => {
    const port = await listen(() => { /* 답하지 않음 */ });
    const engine = createMobileEngine(rpcOverHttp({ port, token: 't', timeoutMs: () => 100 }), { deviceId: 'PHONE1' });
    await expect(engine.observe()).rejects.toMatchObject({ code: 'device-unavailable', message: expect.stringContaining('PHONE1') });
  });
  it('연결할 수 없으면 device-unavailable', async () => {
    const port = await listen(() => {});
    server!.close(); server = undefined;
    const engine = createMobileEngine(rpcOverHttp({ port, token: 't' }), { deviceId: 'PHONE1' });
    await expect(engine.observe()).rejects.toMatchObject({ code: 'device-unavailable' });
  });
  it('앱 실행·종료·URL 은 온보딩과 겹쳐 더 오래 기다리고 나머지는 30초', () => {
    expect(httpTimeoutMs('device.dump.ui')).toBe(30_000);
    // 입력은 디바이스 레이어(iOS 러너 75초)보다 먼저 포기하지 않는다: 포기한 뒤 눌리면 실패라고 해 놓은 일이 일어난다
    for (const m of ['device.io.tap', 'device.io.swipe', 'device.io.text'] as const) expect(httpTimeoutMs(m), m).toBeGreaterThan(75_000);
    for (const m of ['device.apps.launch', 'device.apps.terminate', 'device.url'] as const) expect(httpTimeoutMs(m), m).toBeGreaterThan(120_000);
  });
});
