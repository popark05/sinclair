import { describe, it, expect } from 'vitest';
import { createDeviceServer, serveHttp, RPC_ERRORS } from '../src/index.ts';
import { FakeBackend } from './fake-backend.ts';
import type { DeviceBackend } from '../src/backend.ts';

type ActParamsOf = Parameters<NonNullable<DeviceBackend['act']>>[1];

const req = (method: string, params?: Record<string, unknown>, id = 1) => ({ jsonrpc: '2.0', id, method, params });

describe('디바이스 JSON-RPC 서버', () => {
  it('devices.list 는 모든 백엔드의 기기를 합친다', async () => {
    const d = createDeviceServer([new FakeBackend(['A']), new FakeBackend(['B'])]);
    const r = await d.handle(req('devices.list'));
    expect((r.result as unknown[]).map((x: any) => x.id)).toEqual(['A', 'B']);
  });

  it('한 백엔드의 목록이 실패해도 다른 백엔드의 기기는 보이고 쓸 수 있다', async () => {
    const broken = new FakeBackend(['A']);
    broken.listDevices = async () => { throw new Error('EverMock 이 Android USB 를 놓지 않음'); };
    const d = createDeviceServer([broken, new FakeBackend(['IPHONE'])]);
    expect(((await d.handle(req('devices.list'))).result as Array<{ id: string }>).map((x) => x.id)).toEqual(['IPHONE']);
    expect((await d.handle(req('device.dump.ui', { deviceId: 'IPHONE' }))).result).toMatchObject({ ref: '@e0' });
    // 못 찾은 기기는 실패한 백엔드의 것일 수 있다: '없음' 이 아니라 그 까닭을 알린다
    expect((await d.handle(req('device.dump.ui', { deviceId: 'A' }))).error?.message).toContain('EverMock');
    // 보일 기기가 하나도 없으면 빈 목록이 아니라 까닭을 준다
    const none = createDeviceServer([broken, new FakeBackend([])]);
    expect((await none.handle(req('devices.list'))).error?.message).toContain('EverMock');
  });

  it('알 수 없는 메서드와 미구현 메서드는 -32601', async () => {
    const d = createDeviceServer([new FakeBackend()]);
    expect((await d.handle(req('device.hack'))).error?.code).toBe(RPC_ERRORS.methodNotFound);
    expect((await d.handle(req('device.screenrecord'))).error?.code).toBe(RPC_ERRORS.methodNotFound);
  });

  it('없는 기기는 -32000, 빠진 파라미터는 -32602', async () => {
    const d = createDeviceServer([new FakeBackend()]);
    expect((await d.handle(req('device.io.tap', { deviceId: 'NOPE', x: 1, y: 2 }))).error?.code).toBe(RPC_ERRORS.deviceNotFound);
    expect((await d.handle(req('device.io.tap', { deviceId: 'FAKE1', x: 1 }))).error?.code).toBe(RPC_ERRORS.invalidParams);
  });

  it('같은 기기의 호출은 도착 순서대로 직렬 실행된다', async () => {
    const b = new FakeBackend();
    b.delayMs = 10;
    const d = createDeviceServer([b]);
    await Promise.all([
      d.handle(req('device.io.tap', { deviceId: 'FAKE1', x: 1, y: 1 })),
      d.handle(req('device.io.text', { deviceId: 'FAKE1', text: 'a' })),
      d.handle(req('device.io.button', { deviceId: 'FAKE1', button: 'back' })),
    ]);
    expect(b.calls).toEqual(['tap 1,1', 'text a', 'button back']);
  });

  it('dump.ui 는 @ref 를 가진 트리를 돌려준다', async () => {
    const d = createDeviceServer([new FakeBackend()]);
    const r = await d.handle(req('device.dump.ui', { deviceId: 'FAKE1' }));
    expect((r.result as any).children[0]).toMatchObject({ ref: '@e1', name: '로그인' });
  });

  it('HTTP 전송은 토큰 없이는 401, 토큰이 있으면 응답한다', async () => {
    const srv = await serveHttp(createDeviceServer([new FakeBackend()]));
    try {
      const url = `http://127.0.0.1:${srv.port}/rpc`;
      const body = JSON.stringify(req('server.info'));
      expect((await fetch(url, { method: 'POST', body })).status).toBe(401);
      const ok = await fetch(url, { method: 'POST', body, headers: { authorization: `Bearer ${srv.token}` } });
      expect(((await ok.json()) as any).result.platforms).toEqual(['android']);
    } finally { await srv.close(); }
  });
});

describe('device.io.act·device.capture (spec 0011)', () => {
  const rect = { x: 0, y: 10, width: 100, height: 40 };
  const act = { kind: 'tap', expect: { role: 'button', name: '담기', rect } };
  const limits = { changeMs: 1000, quietMs: 150, totalMs: 4000 };
  const able = () => {
    const b = new FakeBackend(), got: ActParamsOf[] = [];
    return { got, d: createDeviceServer([Object.assign(b, { act: async (_: string, p: ActParamsOf) => { got.push(p); return { outcome: 'done' as const }; }, capture: async (_: string, id: number) => (id === 1 ? new Uint8Array([1, 2]) : undefined) })]) };
  };

  it('정한 필드만 골라 넘기고, 못 하는 기기는 -32601', async () => {
    const { d, got } = able();
    expect((await d.handle(req('device.io.act', { deviceId: 'FAKE1', act: { ...act, extra: 1 }, ...limits, loose: true, capture: 'yes' }))).result).toEqual({ outcome: 'done' });
    await d.handle(req('device.io.act', { deviceId: 'FAKE1', act: { kind: 'back' }, ...limits }));
    await d.handle(req('device.io.act', { deviceId: 'FAKE1', act: { kind: 'swipe', fromX: 0, fromY: 9, toX: 0, toY: 1, durationMs: 300 }, ...limits, capture: true }));
    expect(got).toEqual([{ act, ...limits, loose: true }, { act: { kind: 'back' }, ...limits }, { act: { kind: 'swipe', fromX: 0, fromY: 9, toX: 0, toY: 1, durationMs: 300 }, ...limits, capture: true }]);
    expect((await createDeviceServer([new FakeBackend()]).handle(req('device.io.act', { deviceId: 'FAKE1', act, ...limits }))).error?.code).toBe(RPC_ERRORS.methodNotFound);
  });

  it('누를 것의 자리나 기다릴 시간이 빠지면 기기에 보내지 않고 -32602', async () => {
    const { d, got } = able();
    for (const bad of [{ act: { kind: 'press' }, ...limits }, { act: { kind: 'tap' }, ...limits }, { act: { kind: 'tap', expect: { role: 'button', name: '담기' } }, ...limits }, { ...limits }, { act }]) {
      expect((await d.handle(req('device.io.act', { deviceId: 'FAKE1', ...bad }))).error?.code).toBe(RPC_ERRORS.invalidParams);
    }
    expect(got).toEqual([]);
  });

  it('그림은 base64 PNG, 없으면 null. 기기의 줄에 서지 않아 받는 동안 다음 조작이 기다리지 않는다', async () => {
    const { d } = able();
    expect((await d.handle(req('device.capture', { deviceId: 'FAKE1', id: 1 }))).result).toEqual({ format: 'png', base64: 'AQI=' });
    expect((await d.handle(req('device.capture', { deviceId: 'FAKE1', id: 2 }))).result).toBeNull();
    const b = new FakeBackend();
    let give!: () => void;
    const slow = createDeviceServer([Object.assign(b, { capture: () => new Promise<Uint8Array>((ok) => { give = () => ok(new Uint8Array([1])); }) })]);
    const picture = slow.handle(req('device.capture', { deviceId: 'FAKE1', id: 1 }));
    await slow.handle(req('device.io.tap', { deviceId: 'FAKE1', x: 1, y: 1 }, 2));
    expect(b.calls).toEqual(['tap 1,1']);
    give();
    expect((await picture).result).toMatchObject({ format: 'png' });
  });
});

describe('device.io.swipe 파라미터 키', () => {
  it('fromX/fromY/toX/toY(camelCase) 를 받고, 소문자 키는 어떤 키가 필요한지 알려주며 -32602 다', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    const ok = await d.handle(req('device.io.swipe', { deviceId: 'FAKE1', fromX: 0, fromY: 100, toX: 0, toY: 10 }));
    expect(ok.error).toBeUndefined();
    expect(b.calls).toEqual(['swipe 0,100->0,10']);
    await d.handle(req('device.io.swipe', { deviceId: 'FAKE1', fromX: 0, fromY: 100, toX: 0, toY: 10, holdMs: 150 }));
    expect(b.calls.at(-1)).toBe('swipe 0,100->0,10 hold 150');
    const bad = await d.handle(req('device.io.swipe', { deviceId: 'FAKE1', fromx: 0, fromy: 100, tox: 0, toy: 10 }));
    expect(bad.error?.code).toBe(RPC_ERRORS.invalidParams);
    expect(bad.error?.message).toContain('fromX');
  });
});

describe('device.io.button 파라미터', () => {
  it('알 수 없는 버튼 이름은 백엔드에 넘기지 않고 -32602 다', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    const bad = await d.handle(req('device.io.button', { deviceId: 'FAKE1', button: 'menu' }));
    expect(bad.error?.code).toBe(RPC_ERRORS.invalidParams);
    expect(b.calls).toEqual([]);
    const ok = await d.handle(req('device.io.button', { deviceId: 'FAKE1', button: 'home' }));
    expect(ok.error).toBeUndefined();
    expect(b.calls).toEqual(['button home']);
  });
});

describe('inUse(Run 이 쓰는 기기)', () => {
  it('createDeviceServer 의 inUse 가 참인 기기는 devices.list·device.info 에 inUse: true, 아니면 필드 없음', async () => {
    const using = new Set<string>();
    const d = createDeviceServer([new FakeBackend()], { inUse: (id) => using.has(id) });
    expect((await d.handle(req('devices.list', {}))).result).toEqual([expect.not.objectContaining({ inUse: expect.anything() })]);
    using.add('FAKE1');
    expect((await d.handle(req('devices.list', {}))).result).toEqual([expect.objectContaining({ id: 'FAKE1', inUse: true })]);
    expect((await d.handle(req('device.info', { deviceId: 'FAKE1' }))).result).toMatchObject({ inUse: true });
  });
});

describe('device.apps.foreground', () => {
  it('백엔드가 알면 { appId }, 모르면(구현 없음·undefined) { appId: null }', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    expect((await d.handle(req('device.apps.foreground', { deviceId: 'FAKE1' }))).result).toEqual({ appId: null });
    (b as unknown as { foregroundApp: () => Promise<string> }).foregroundApp = async () => 'com.google.android.apps.maps';
    expect((await d.handle(req('device.apps.foreground', { deviceId: 'FAKE1' }))).result).toEqual({ appId: 'com.google.android.apps.maps' });
  });
});

describe('device.logs', () => {
  it('앱·구간을 백엔드에 넘기고, 로그가 없는 백엔드는 methodNotFound, 틀린 구간은 invalidParams', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    const p = { deviceId: 'FAKE1', appId: 'com.shop', sinceMs: 1500 };
    expect((await d.handle(req('device.logs', p))).error?.code).toBe(-32601);
    const result = { appId: 'com.shop', crashes: [], text: '', truncated: false };
    const seen: unknown[] = [];
    (b as unknown as { logs: (...a: unknown[]) => Promise<unknown> }).logs = async (...a) => { seen.push(a); return result; };
    expect((await d.handle(req('device.logs', p))).result).toEqual(result);
    expect(seen).toEqual([['FAKE1', 'com.shop', 1500]]);
    expect((await d.handle(req('device.logs', { ...p, sinceMs: -1 }))).error?.code).toBe(-32602);
    expect((await d.handle(req('device.logs', { ...p, sinceMs: '1' }))).error?.code).toBe(-32602);
  });
});

describe('device.apps.clear · device.apps.permissions', () => {
  it('백엔드에 넘기고, 모르는 권한·상태는 invalidParams, 못 하는 백엔드는 methodNotFound', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    const app = { deviceId: 'FAKE1', appId: 'com.shop' };
    expect((await d.handle(req('device.apps.clear', app))).error?.code).toBe(-32601);
    expect((await d.handle(req('device.apps.permissions', { ...app, permissions: { camera: 'allow' } }))).error?.code).toBe(-32601);
    const seen: unknown[] = [];
    Object.assign(b, { clearApp: async (...a: unknown[]) => { seen.push(a); }, setPermissions: async (...a: unknown[]) => { seen.push(a); } });
    expect((await d.handle(req('device.apps.clear', app))).result).toBeNull();
    expect((await d.handle(req('device.apps.permissions', { ...app, permissions: { camera: 'allow' } }))).result).toBeNull();
    expect(seen).toEqual([['FAKE1', 'com.shop'], ['FAKE1', 'com.shop', { camera: 'allow' }]]);
    for (const permissions of [{ camara: 'allow' }, { camera: 'yes' }, ['camera'], undefined]) expect((await d.handle(req('device.apps.permissions', { ...app, permissions }))).error?.code).toBe(-32602);
    expect(seen).toHaveLength(2);
  });
});

describe('device.screen.system', () => {
  it('백엔드가 알면 { system }, 모르면(구현 없음·undefined) { system: null }', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    expect((await d.handle(req('device.screen.system', { deviceId: 'FAKE1' }))).result).toEqual({ system: null });
    const system = { platform: 'android' as const, screen: { width: 100, height: 200 }, bars: [] };
    Object.assign(b, { systemUi: async () => system });
    expect((await d.handle(req('device.screen.system', { deviceId: 'FAKE1' }))).result).toEqual({ system });
  });
});

describe('device.io.keyboard', () => {
  it('백엔드가 알면 { shown }, 모르면(구현 없음·undefined) { shown: null }', async () => {
    const b = new FakeBackend();
    const d = createDeviceServer([b]);
    expect((await d.handle(req('device.io.keyboard', { deviceId: 'FAKE1' }))).result).toEqual({ shown: null });
    (b as unknown as { keyboardShown: () => Promise<boolean> }).keyboardShown = async () => true;
    expect((await d.handle(req('device.io.keyboard', { deviceId: 'FAKE1' }))).result).toEqual({ shown: true });
  });
});
