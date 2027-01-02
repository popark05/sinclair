// @vitest-environment node
// 웹 기기 라우팅(studio-web 01): 기기 목록 = 디바이스 연결의 기기 + (브라우저가 있으면) 웹 기기, deviceId 'web' 의 조작은 웹 기기로, 나머지는 디바이스 RPC 로.
// 디바이스 연결이 없어도(none) 웹 기기는 쓸 수 있다.
import { describe, it, expect } from 'vitest';
import type { DeviceConnection } from '../src/worker/device-session.ts';
import { withWebDevice, WEB_DEVICE_ID, type WebDevice } from '../src/worker/web-device.ts';

const calls: string[] = [];
const conn = (mode: 'own' | 'none'): DeviceConnection => ({
  connection: { mode, detail: mode === 'none' ? '기기를 열 수 없음: x' : '직접' },
  listDevices: async () => (mode === 'none' ? [] : [{ id: 'SER1', platform: 'android', model: 'P', osVersion: '14', state: 'device' }]),
  foregroundApp: async (id) => { calls.push(`rpc fg ${id}`); return 'com.app'; }, onHome: async (id) => { calls.push(`rpc home ${id}`); return true; },
  snapshot: async (id) => { calls.push(`rpc snap ${id}`); return { png: 'r', root: { ref: '@e0', role: 'root' }, capturedAt: 'x' }; },
  tap: async (id) => { calls.push(`rpc tap ${id}`); },
  swipe: async (id) => { calls.push(`rpc swipe ${id}`); },
  text: async (id) => { calls.push(`rpc text ${id}`); },
  key: async (id) => { calls.push(`rpc key ${id}`); },
  button: async (id, b) => { calls.push(`rpc ${b} ${id}`); },
  close: async () => { calls.push('rpc close'); },
});
const web = (available: boolean): WebDevice => ({
  info: async () => (available ? { available: true, device: { id: WEB_DEVICE_ID, platform: 'web', model: 'Chromium', osVersion: '158', state: 'device' } } : { available: false, reason: '브라우저 없음' }),
  snapshot: async () => { calls.push('web snap'); return { png: 'w', root: { ref: '@w0', role: 'root' }, capturedAt: 'x' }; },
  tap: async (x, y) => { calls.push(`web tap ${x},${y}`); },
  swipe: async () => { calls.push('web swipe'); },
  text: async (t) => { calls.push(`web text ${t}`); },
  key: async (k) => { calls.push(`web key ${k}`); },
  button: async (b) => { calls.push(`web ${b}`); },
  navigate: async (u) => { calls.push(`web go ${u}`); },
  currentUrl: async () => 'https://shop.example.com/cart',
  engine: async () => { throw new Error('unused'); },
  openStream: async () => { throw new Error('unused'); },
  close: async () => { calls.push('web close'); },
});

describe('withWebDevice', () => {
  it('목록에 웹 기기를 붙이고, web 은 웹 기기로·나머지는 RPC 로 보낸다. 현재 앱 = 지금 URL', async () => {
    calls.length = 0;
    const c = withWebDevice(conn('own'), web(true));
    expect((await c.listDevices()).map((d) => d.id)).toEqual(['SER1', 'web']);
    await c.tap('web', 10, 20); await c.tap('SER1', 1, 1);
    await c.swipe('web', { x: 0, y: 0 }, { x: 0, y: 1 }, 100); await c.text('web', 'qa'); await c.key('web', 'enter');
    await c.button('web', 'back'); await c.button('SER1', 'home');
    await c.navigate('web', 'https://shop.example.com/');
    expect((await c.snapshot('web')).png).toBe('w');
    expect(await c.foregroundApp('web')).toBe('https://shop.example.com/cart');
    expect(await c.foregroundApp('SER1')).toBe('com.app');
    expect([await c.onHome('web'), await c.onHome('SER1')]).toEqual([false, true]); // 웹에는 홈 화면이 없다
    await c.close();
    expect(calls).toEqual(['web tap 10,20', 'rpc tap SER1', 'web swipe', 'web text qa', 'web key enter', 'web back', 'rpc home SER1', 'web go https://shop.example.com/', 'web snap', 'rpc fg SER1', 'rpc home SER1', 'web close', 'rpc close']);
  });
  it('연결 정보는 물을 때의 것이다(데몬이 다시 켜지면 바뀐다)', () => {
    let pid = 1;
    const c = withWebDevice({ ...conn('own'), get connection() { return { mode: 'daemon' as const, detail: `pid ${pid}` }; } }, web(true));
    pid = 2;
    expect(c.connection.detail).toBe('pid 2');
  });
  it('주소 이동은 웹 기기에만', async () => {
    await expect(withWebDevice(conn('own'), web(true)).navigate('SER1', 'https://x.example')).rejects.toThrow(/웹 기기/);
  });
  it('디바이스 연결이 없어도 웹 기기는 목록에 있고, 브라우저가 없으면 목록에 없다', async () => {
    expect((await withWebDevice(conn('none'), web(true)).listDevices()).map((d) => d.id)).toEqual(['web']);
    expect(await withWebDevice(conn('own'), web(false)).listDevices()).toHaveLength(1);
  });
});
