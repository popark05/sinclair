// @vitest-environment node
// iOS DeviceBackend(ios-backend 03): usbmux 기기 + lockdown 정보 → DeviceInfo, 러너가 없으면 실행기로 띄우고 /ping 까지 기다린 뒤 화면·입력·앱을 러너로.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type * as net from 'node:net';
import { createUsbmuxClient } from '../../src/ios/usbmux.ts';
import { createIosBackend, noLauncher, type IosRunnerLauncher } from '../../src/ios/ios-backend.ts';
import { createDeviceServer } from '../../src/server.ts';
import { startFakeUsbmuxd, fakeLockdownd, type FakeIosDevice } from './fake-usbmuxd.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });
const UDID = '00008020-000000000000002E';

/** 기기 안 러너 흉내: 실행기가 띄워야(토큰을 받아야) 답한다 */
function fakeRunner() {
  const state = { /** 앞 화면 앱을 모를 때의 홈 화면 트리와, 앱을 알게 된 뒤의 트리 */ screens: undefined as undefined | { home: unknown; app: unknown; known: boolean }, token: '' as string, actions: [] as unknown[], apps: [] as unknown[], urls: [] as string[], urlStatus: 200, oldApp: false, alert: undefined as unknown, /** 키보드 포커스를 받은 칸이 없다 */ noFocus: false, foreground: 'com.apple.springboard', candidates: [] as string[], userApp: 'com.apple.calculator', /** 다음 요청(ping 빼고)을 답 없이 끊으며 부른다 */ drop: undefined as undefined | (() => void) };
  const tree = { type: 'Application', frame: { x: 0, y: 0, width: 414, height: 896 }, enabled: true, selected: false, children: [{ type: 'Button', label: '설정', identifier: 'settings', frame: { x: 10, y: 10, width: 100, height: 44 }, enabled: true, selected: false, children: [] }] };
  const shown = (): unknown => (state.screens ? (state.screens.known ? state.screens.app : state.screens.home) : tree);
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code: number, b: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
      if (!state.token || req.headers.authorization !== `Bearer ${state.token}`) return send(401, { error: '토큰' });
      const body = raw ? JSON.parse(raw) : undefined;
      if (state.drop && req.url !== '/ping') { const cut = state.drop; state.drop = undefined; cut(); req.socket.destroy(); return; }
      if (req.url === '/ping') return send(200, { ok: true, version: '0.1.0', iosVersion: '17.6.1', model: 'iPhone11,6', screen: { width: 414, height: 896 }, scale: 3 });
      if (req.url?.startsWith('/dump')) return send(200, { root: shown(), ...(state.alert ? { alert: state.alert } : {}) });
      if (req.url === '/snapshot') return send(200, { root: shown(), ...(state.alert ? { alert: state.alert } : {}), screenshot: Buffer.from('PNG!').toString('base64') });
      if (req.url === '/app/foreground') {
        if (req.method === 'POST') { state.candidates = (body as { candidates: string[] }).candidates; const hit = state.candidates.includes(state.userApp); if (hit && state.screens) state.screens.known = true; return send(200, { bundleId: hit ? state.userApp : null }); }
        return send(200, { bundleId: state.screens ? (state.screens.known ? state.userApp : null) : state.foreground });
      }
      if (req.url === '/action' && state.alert && ['type', 'key'].includes((body as { action: string }).action)) return send(409, { error: '시스템 알림창이 떠 있음' });
      // 실제 러너의 답(실기 iOS 27). 뒤에 화면 트리가 길게 붙는다
      if (req.url === '/action' && state.noFocus && ['type', 'key'].includes((body as { action: string }).action)) return send(400, { error: `Failed to synthesize event: Neither element nor any descendant has keyboard focus. Event dispatch snapshot: ${'x'.repeat(500)}` });
      if (req.url === '/action') { state.actions.push(body); return send(200, { ok: true }); }
      if (req.url === '/url') { state.urls.push((body as { url: string }).url); return send(state.urlStatus, state.urlStatus === 200 ? { ok: true } : { error: '열 앱이 없음' }); }
      if (req.url === '/app' && (body as { action: string }).action === 'reset-permission' && state.oldApp) return send(400, { error: '모르는 app action: reset-permission' });
      if (req.url === '/app') { state.apps.push(body); return send(200, { ok: true }); }
      return send(404, {});
    });
  });
  return { state, handler: (s: net.Socket) => { server.emit('connection', s); } };
}

async function setup(launcherOk = true) {
  const runner = fakeRunner();
  const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ DeviceName: '아이폰', ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
  cleanups.push(() => fake.close());
  const starts: string[] = [];
  const launcher: IosRunnerLauncher = { async start(udid, token) { starts.push(udid); if (launcherOk) runner.state.token = token; else throw new Error('xcodebuild 없음'); return { stop: async () => { runner.state.token = ''; } }; } };
  const usbmux = createUsbmuxClient({ socketPath: fake.socketPath });
  const backend = createIosBackend({ usbmux, launcher, readyTimeoutMs: 2_000 });
  cleanups.push(() => backend.close());
  return { backend, runner, starts, launcher, usbmux };
}

describe('createIosBackend', () => {
  it('기기 목록: UDID·모델·iOS 버전(lockdown), 러너를 띄워 ready', async () => {
    const { backend, starts } = await setup();
    const [d] = await backend.listDevices();
    expect(d).toMatchObject({ id: UDID, platform: 'ios', model: 'iPhone11,6', osVersion: '17.6.1', state: 'device' });
    await backend.dumpUi(UDID);
    expect((await backend.info(UDID)).helper).toEqual({ state: 'ready', version: '0.1.0' });
    expect(starts).toEqual([UDID]);
  });

  it('화면(픽셀 트리·스냅샷)·입력(픽셀 → 포인트)·키·뒤로(왼쪽 가장자리 스와이프)·앱·앞 화면 앱', async () => {
    const { backend, runner } = await setup();
    expect(await backend.dumpUi(UDID)).toMatchObject({ role: 'root', children: [{ role: 'button', name: '설정', testId: 'settings', rect: { x: 30, y: 30 } }] });
    expect(await backend.snapshot(UDID)).toMatchObject({ atomic: false, screenshot: { base64: Buffer.from('PNG!').toString('base64') } });
    expect(await backend.systemUi!(UDID)).toEqual({ platform: 'ios', screen: { width: 1242, height: 2688 }, bars: [{ x: 0, y: 0, width: 1242, height: 144 }, { x: 0, y: 2625, width: 1242, height: 63 }], keyboardShown: false });
    await backend.tap(UDID, { x: 300, y: 600 });
    await backend.text(UDID, 'qa');
    await backend.keys(UDID, ['KEYCODE_ENTER']);
    await backend.button(UDID, 'back');
    await backend.swipe(UDID, { x: 300, y: 900 }, { x: 300, y: 300 }, 300, 150); // 멈춰도 관성이 남는다: 천천히
    await backend.button(UDID, 'home');
    await backend.launchApp(UDID, 'com.apple.Preferences');
    await backend.terminateApp(UDID, 'com.apple.Preferences');
    expect(await backend.foregroundApp!(UDID)).toBe('com.apple.springboard');
    expect(runner.state.actions).toEqual([
      { action: 'tap', x: 100, y: 200 },
      { action: 'type', text: 'qa' },
      { action: 'key', key: 'return' },
      { action: 'swipe', fromX: 1, fromY: 448, toX: 276, toY: 448, durationMs: 300 },
      { action: 'swipe', fromX: 100, fromY: 300, toX: 100, toY: 100, durationMs: 1200 },
      { action: 'button', button: 'home' },
    ]);
    expect(runner.state.apps).toEqual([{ action: 'launch', bundleId: 'com.apple.Preferences' }, { action: 'terminate', bundleId: 'com.apple.Preferences' }]);
    await expect(backend.keys(UDID, ['KEYCODE_CAMERA'])).rejects.toThrow(/iOS 에서 지원하지 않는 키/);
  });

  // 실기 iPhone 11·iOS 27.2.1: 가장자리 밀기는 네 번 중 두 번만 들었다(오류 없음). 뒤로 버튼이 보이면 그것을 누른다
  it('뒤로: 내비게이션 바에 뒤로 버튼이 있으면 밀지 않고 누른다. 시스템 알림창이 떠 있으면 전처럼 민다', async () => {
    const { backend, runner } = await setup();
    const el = (type: string, x: number, y: number, width: number, height: number, more: object = {}) => ({ type, frame: { x, y, width, height }, enabled: true, selected: false, children: [], ...more });
    const app = el('Application', 0, 0, 414, 896, { children: [el('NavigationBar', 0, 48, 414, 44, { children: [el('Button', 0, 48, 80, 44, { identifier: 'BackButton', label: '설정' })] })] });
    runner.state.screens = { home: app, app, known: true };
    await backend.button(UDID, 'back');
    await backend.keys(UDID, ['KEYCODE_BACK']);
    expect(runner.state.actions).toEqual([{ action: 'tap', x: 40, y: 70 }, { action: 'tap', x: 40, y: 70 }]);
    runner.state.actions.length = 0;
    runner.state.alert = { type: 'Alert', label: '알림', frame: { x: 72, y: 364, width: 270, height: 178 }, enabled: true, selected: false, children: [] };
    await backend.button(UDID, 'back');
    expect(runner.state.actions).toEqual([{ action: 'swipe', fromX: 1, fromY: 448, toX: 276, toY: 448, durationMs: 300 }]);
  });

  // 실기 iOS 27.2.1 + Xcode 26.3: devicectl 이 빈 앱 목록을 줘 아이콘으로 연 설정 앱을 러너가 몰랐고, 어느 화면이든 홈 화면의 트리(노드 58개)만 왔다
  describe('설치 앱 목록을 모르는데 사람이 앱을 열었으면', () => {
    const box = { frame: { x: 0, y: 0, width: 414, height: 896 }, enabled: true, selected: false };
    const home = (...cards: string[]) => ({ type: 'Application', ...box, children: [{ type: 'Other', identifier: 'SBSwitcherWindow:Main', ...box, children: cards.map((id) => ({ type: 'Other', identifier: `card:${id}:sceneID:${id}-default`, ...box, children: [] })) }] });
    const app = { type: 'Application', label: '설정', ...box, children: [{ type: 'StaticText', label: '일반', ...box, children: [] }] };
    const text = { role: 'root', children: [{ role: 'text', text: '일반' }] };
    async function opened(...cards: string[]) {
      const s = await setup();
      s.runner.state.userApp = 'com.apple.Preferences';
      s.runner.state.screens = { home: home(...cards), app, known: false };
      return s;
    }
    it('홈 화면 트리의 카드에서 앱을 알아내 그 앱의 트리를 준다', async () => {
      const { backend, runner } = await opened('com.apple.Preferences');
      expect(await backend.dumpUi(UDID)).toMatchObject(text);
      expect(runner.state.candidates).toEqual(['com.apple.Preferences']);
    });
    it('스냅샷과 앞 화면 앱도 같다', async () => {
      const a = await opened('com.shop.old', 'com.apple.Preferences');
      expect((await a.backend.snapshot(UDID)).root).toMatchObject(text);
      const b = await opened('com.apple.Preferences');
      expect(await b.backend.foregroundApp!(UDID)).toBe('com.apple.Preferences');
    });
    it('정말 홈 화면이면(카드의 앱이 앞에 없다) 홈 화면 트리 그대로', async () => {
      const { backend } = await opened('com.shop.old');
      expect(await backend.dumpUi(UDID)).toMatchObject({ role: 'root', children: [{ testId: 'SBSwitcherWindow:Main' }] });
      expect(await backend.foregroundApp!(UDID)).toBeUndefined();
    });
  });

  it('앱 위의 시스템 알림창을 트리·스냅샷에 싣고, 떠 있는 동안의 입력 거부(409)는 invalidParams 로 알린다 — XCUITest 가 입력하려고 알림창 버튼을 스스로 누른다', async () => {
    const { backend, runner } = await setup();
    runner.state.alert = { type: 'Alert', label: '업데이트', frame: { x: 72, y: 364, width: 270, height: 178 }, enabled: true, selected: false, children: [{ type: 'Button', label: '나중에', frame: { x: 72, y: 498, width: 135, height: 44 }, enabled: true, selected: false, children: [] }] };
    const shown = { role: 'root', children: [{ role: 'dialog', testId: 'system-alert', name: '업데이트', children: [{ role: 'button', name: '나중에' }] }, { role: 'button', name: '설정' }] };
    expect(await backend.dumpUi(UDID)).toMatchObject(shown);
    expect((await backend.snapshot(UDID)).root).toMatchObject(shown);
    await expect(backend.text(UDID, 'qa')).rejects.toMatchObject({ code: -32602, message: expect.stringMatching(/시스템 알림창/) });
    await expect(backend.keys(UDID, ['KEYCODE_ENTER'])).rejects.toMatchObject({ code: -32602, message: expect.stringMatching(/시스템 알림창/) });
    expect(runner.state.actions).toEqual([]);
  });

  it('탭해도 키보드 포커스가 가지 않는 글(고칠 수 없는 TextView)에 하는 입력은 기기 고장이 아니라 거절이다: 화면 트리로는 입력칸과 가를 수 없다', async () => {
    const { backend, runner } = await setup();
    runner.state.noFocus = true;
    const refused = { code: -32602, message: expect.stringMatching(/입력할 수 있는 칸이 아님/) };
    await expect(backend.text(UDID, 'qa')).rejects.toMatchObject(refused);
    await expect(backend.keys(UDID, ['KEYCODE_MOVE_END', 'KEYCODE_DEL'])).rejects.toMatchObject(refused);
    // 다른 400 은 그대로 기기 오류다
    runner.state.noFocus = false;
    await backend.text(UDID, 'qa');
    expect(runner.state.actions).toEqual([{ action: 'type', text: 'qa' }]);
  });

  it('권한은 ask 만 되돌리고, 못 하는 것이 하나라도 있으면 아무것도 바꾸지 않는다. 데이터는 지울 수 없다', async () => {
    const { backend, runner } = await setup();
    await expect(backend.clearApp!(UDID, 'com.shop')).rejects.toMatchObject({ code: -32602 });
    await expect(backend.setPermissions!(UDID, 'com.shop', { camera: 'ask', location: 'allow' })).rejects.toMatchObject({ code: -32602, message: expect.stringMatching(/미리 허용할 수 없음\(location\)/) });
    await expect(backend.setPermissions!(UDID, 'com.shop', { camera: 'ask', notifications: 'ask' })).rejects.toMatchObject({ code: -32602, message: expect.stringContaining('notifications') });
    expect(runner.state.apps).toEqual([]);
    await backend.setPermissions!(UDID, 'com.shop', { camera: 'ask' });
    expect(runner.state.apps).toEqual([{ action: 'reset-permission', bundleId: 'com.shop', resource: 'camera' }]);
    runner.state.oldApp = true;
    await expect(backend.setPermissions!(UDID, 'com.shop', { camera: 'ask' })).rejects.toThrow(/옛 빌드/);
  });

  it('logs: 앱이 앞 화면에서 사라졌으면 크래시 기록이 쓰이기를 기다리고, 앞에 있으면 기다리지 않는다. 못 읽으면 이유', async () => {
    const { runner, launcher, usbmux } = await setup();
    const crash = { kind: 'crash' as const, summary: 'SIGABRT', detail: 'x' };
    let reads = 0;
    let answer: (n: number) => Array<typeof crash> | undefined = (n) => (n >= 2 ? [crash] : []);
    const backend = createIosBackend({ usbmux, launcher, readyTimeoutMs: 2_000, crashWaitMs: 3_000, crashes: async () => answer(++reads) });
    cleanups.push(() => backend.close());
    expect(await backend.logs!(UDID, 'com.shop', 1000)).toMatchObject({ crashes: [] }); // 러너가 뜨기 전: 앞 화면을 모르니 한 번만 본다
    expect(reads).toBe(1);
    await backend.dumpUi(UDID);
    reads = 0;
    expect(await backend.logs!(UDID, 'com.shop', 1000)).toMatchObject({ appId: 'com.shop', crashes: [crash], text: '' });
    expect(reads).toBe(2);
    runner.state.userApp = 'com.shop'; reads = 0; answer = () => [];
    expect((await backend.logs!(UDID, 'com.shop', 1000)).crashes).toEqual([]);
    expect(reads).toBe(1);
    answer = () => undefined;
    expect((await backend.logs!(UDID, 'com.shop', 1000)).detail).toMatch(/크래시 기록을 읽지 못함/);
  });

  it('openUrl 은 러너가 열고, 못 열면(맡은 앱 없음·옛 러너) invalidParams — 기기 고장이 아니다', async () => {
    const { backend, runner } = await setup();
    await backend.openUrl(UDID, 'shop://cart');
    expect(runner.state.urls).toEqual(['shop://cart']);
    runner.state.urlStatus = 400;
    await expect(backend.openUrl(UDID, 'nobody://x')).rejects.toMatchObject({ code: -32602, message: expect.stringContaining('열 앱이 없음') });
    runner.state.urlStatus = 404;
    await expect(backend.openUrl(UDID, 'shop://x')).rejects.toMatchObject({ code: -32602, message: expect.stringMatching(/옛 빌드/) });
  });

  // 실기 iPhone: 실시간 화면(macOS 화면 캡처)을 켜고 끌 때마다 USB 가 0.1~0.4초 끊겼다 새 기기 번호로 붙고 러너가 죽었다.
  // 그 순간의 호출이 '기기를 찾을 수 없음' 으로 실패했고, 다시 띄운 러너는 옛 번호로 가는 포워드 때문에 답하지 않았다
  describe('USB 가 잠깐 끊겼다 새 기기 번호로 다시 붙으면', () => {
    async function replug(gapMs: number, during?: (s: { devices: FakeIosDevice[]; starts: string[]; exit: (detail: string) => void }) => void) {
      const runner = fakeRunner();
      let last = 9;
      const phone = (deviceId: number): FakeIosDevice => ({ deviceId, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } });
      const devices = [phone(9)];
      const fake = await startFakeUsbmuxd(devices);
      cleanups.push(() => fake.close());
      const starts: string[] = []; let stops = 0;
      const launcher: IosRunnerLauncher = { async start(_u, token, o) { starts.push(token); runner.state.token = token; during?.({ devices, starts, exit: (detail) => { runner.state.token = ''; o?.onExit?.(detail); } }); return { stop: async () => { stops++; } }; } };
      const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 3_000, reconnectGraceMs: 400 });
      cleanups.push(() => backend.close());
      const cut = () => { devices.length = 0; setTimeout(() => devices.push(phone(++last)), gapMs); };
      return { backend, runner, dropNext: () => { runner.state.drop = cut; }, cut, starts, stops: () => stops };
    }
    it('목록에서 빠지지 않고, 러너를 새로 띄워 새 번호로 이어 간다', async () => {
      const s = await replug(150);
      await s.backend.dumpUi(UDID);
      s.cut();
      expect((await s.backend.listDevices()).map((d) => d.id)).toEqual([UDID]);
      await s.backend.dumpUi(UDID);
      expect([s.starts.length, s.stops()]).toEqual([2, 1]);
    });
    it('끊긴 순간의 호출: 두 번 해도 같은 것(앱 종료·화면 읽기)은 이어서 다시 하고, 탭은 다시 하지 않는다', async () => {
      const s = await replug(100);
      await s.backend.dumpUi(UDID);
      s.dropNext();
      await s.backend.terminateApp(UDID, 'com.x');
      expect(s.runner.state.apps).toEqual([{ action: 'terminate', bundleId: 'com.x' }]);
      s.dropNext();
      await expect(s.backend.tap(UDID, { x: 3, y: 3 })).rejects.toThrow();
      expect(s.runner.state.actions).toEqual([]);
    });
    it('유예를 넘기면 뽑힌 것이다: 목록에서 빠지고 러너를 닫는다', async () => {
      const s = await replug(1_500);
      await s.backend.dumpUi(UDID);
      s.cut();
      expect(await s.backend.listDevices()).toEqual([]);
      await vi.waitFor(() => expect(s.stops()).toBe(1)); // 닫기는 목록을 막지 않고 뒤에서
    });
    it('다시 붙은 직후 xcodebuild 가 아직 기기를 못 찾으면 조금 뒤 다시 띄운다; 다른 사유로 끝나면 바로 실패', async () => {
      let why = 'xcodebuild 종료(코드 70): xcodebuild 가 기기를 찾지 못함(케이블 확인)';
      const s = await replug(100, ({ starts, exit }) => { if (starts.length === 2 || starts.length === 4) exit(why); });
      await s.backend.dumpUi(UDID);
      s.cut();
      await s.backend.dumpUi(UDID);
      expect(s.starts.length).toBe(3);
      why = 'xcodebuild 종료(코드 65): 기기가 잠겨 있음';
      s.cut();
      await expect(s.backend.dumpUi(UDID)).rejects.toThrow(/잠겨/);
      expect(s.starts.length).toBe(4);
    });
    it('러너를 띄우는 중에 다시 붙어도 새 번호로 다시 띄운다', async () => {
      const s = await replug(0, ({ devices, starts }) => { if (starts.length === 1) devices[0] = { ...devices[0]!, deviceId: 10 }; });
      await s.backend.dumpUi(UDID);
      expect((await s.backend.info(UDID)).helper).toMatchObject({ state: 'ready' });
    });
  });

  it('러너를 띄우지 못하면 helper 가 unreachable(사유), 화면 호출은 사유와 함께 실패', async () => {
    const { backend } = await setup(false);
    await expect(backend.dumpUi(UDID)).rejects.toThrow(/xcodebuild 없음/);
    expect((await backend.info(UDID)).helper).toMatchObject({ state: 'unreachable', detail: expect.stringMatching(/xcodebuild 없음/) });
  });

  it('러너를 아직 띄우지 않은 기기는 helper 없음(필요할 때 띄운다 — Fleet 후보를 막지 않는다); 실행기가 없으면 처음부터 unreachable(빌드 안내)', async () => {
    const { backend, starts } = await setup();
    const [d] = await backend.listDevices();
    expect(d!.helper).toBeUndefined();
    expect(starts).toEqual([]);
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }) } }]);
    cleanups.push(() => fake.close());
    const none = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher: noLauncher });
    cleanups.push(() => none.close());
    expect((await none.listDevices())[0]!.helper).toMatchObject({ state: 'unreachable', detail: expect.stringMatching(/SINCLAIR_IOS_XCTESTRUN/) });
  });

  // 실기 버그 배시: 잠긴 iPhone 에서 러너가 두 번 못 뜬 뒤 unreachable 로 굳었다 — Fleet 이 그 기기를 후보에서 빼 다음 호출이 없으니 잠금을 풀어도 다시 띄우지 않았다
  it('러너를 못 띄운 기기는 기기 목록을 읽을 때 백오프 뒤 뒤에서 다시 띄우고(간격은 두 배씩), 되면 ready; 실행기가 없으면 다시 하지 않는다', async () => {
    const runner = fakeRunner();
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
    cleanups.push(() => fake.close());
    let locked = true;
    let starts = 0;
    const launcher: IosRunnerLauncher = { async start(_u, token) { starts++; if (locked) throw new Error('Timed out while enabling automation mode'); runner.state.token = token; return { stop: async () => {} }; } };
    const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 2_000, runnerRetryBackoffMs: 80 });
    cleanups.push(() => backend.close());
    await expect(backend.dumpUi(UDID)).rejects.toThrow(/automation mode/);
    expect((await backend.listDevices())[0]!.helper).toMatchObject({ state: 'unreachable' });
    expect(starts).toBe(1); // 백오프 전에는 다시 하지 않는다
    await new Promise((r) => setTimeout(r, 100));
    await backend.listDevices(); // 80ms 지남 → 다시(아직 잠김: 실패, 다음 간격은 160ms)
    await vi.waitFor(() => expect(starts).toBe(2));
    await new Promise((r) => setTimeout(r, 100));
    await backend.listDevices();
    expect(starts).toBe(2); // 두 배가 된 간격이 아직 안 지났다
    locked = false; // 사람이 잠금을 풀었다
    await new Promise((r) => setTimeout(r, 100));
    await backend.listDevices();
    await vi.waitFor(async () => expect((await backend.info(UDID)).helper).toMatchObject({ state: 'ready' }));
    expect(starts).toBe(3);
  });

  describe('러너 기동이 실패한 뒤', () => {
    const BUSY = 'xcodebuild 종료(코드 70): Xcode 가 iPhone 에 연결하지 못함(Device is busy: Connecting)';
    async function phone(o: { backoffMs: number; readyTimeoutMs?: number; stopMs?: number; graceMs?: number }) {
      const runner = fakeRunner();
      const device = (deviceId: number): FakeIosDevice => ({ deviceId, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } });
      const devices = [device(1)];
      const fake = await startFakeUsbmuxd(devices);
      cleanups.push(() => fake.close());
      // alive: 아직 끝나지 않은 xcodebuild 수, most: 가장 많이 겹친 수
      const n = { starts: 0, alive: 0, most: 0, mode: 'busy' as 'busy' | 'silent' | 'ok' };
      const launcher: IosRunnerLauncher = { async start(_u, token, hooks) {
        n.starts++; n.alive++; n.most = Math.max(n.most, n.alive);
        if (n.mode === 'ok') runner.state.token = token;
        if (n.mode === 'busy') setTimeout(() => { n.alive--; hooks?.onExit(BUSY); }, 10);
        let stopped: Promise<void> | undefined; // 실행기처럼 거듭 불러도 한 번
        return { reason: () => 'Xcode 가 기기를 준비하는 중', stop: () => (stopped ??= (async () => { runner.state.token = ''; if (o.stopMs) await new Promise((r) => setTimeout(r, o.stopMs)); n.alive--; })()) };
      } };
      const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: o.readyTimeoutMs ?? 5_000, runnerRetryBackoffMs: o.backoffMs, reconnectGraceMs: o.graceMs ?? 400 });
      cleanups.push(() => backend.close());
      return { backend, n, devices, device };
    }

    // 실기: iPhone 을 골라 둔 Studio 의 사진 요청이 실패마다 0.5초 만에 xcodebuild 를 다시 띄웠다 — 쉬는 간격은 기기 목록 읽기만 지켰다
    it('쉬는 동안의 호출은 새로 띄우지 않고 까닭과 남은 시간을 바로 답한다. 쉬고 나면 호출이 다시 띄운다', async () => {
      const { backend, n } = await phone({ backoffMs: 1_500 });
      await expect(backend.screenshot(UDID)).rejects.toThrow(/Device is busy/);
      const t0 = Date.now();
      for (let i = 0; i < 5; i++) await expect(backend.screenshot(UDID)).rejects.toMatchObject({ code: -32002, message: expect.stringMatching(/Device is busy.*\d+초 뒤/) });
      await expect(backend.tap(UDID, { x: 3, y: 3 })).rejects.toThrow(/Device is busy/);
      expect(Date.now() - t0).toBeLessThan(1_000);
      expect(n.starts).toBe(1);
      n.mode = 'ok';
      await new Promise((r) => setTimeout(r, 1_550 - (Date.now() - t0)));
      await backend.screenshot(UDID);
      expect(n.starts).toBe(2);
    });

    it('케이블을 다시 꽂으면(새 기기 번호) 쉬지 않고 바로 다시 띄운다', async () => {
      const { backend, n, devices, device } = await phone({ backoffMs: 60_000 });
      await expect(backend.screenshot(UDID)).rejects.toThrow(/Device is busy/);
      n.mode = 'ok';
      devices[0] = device(2);
      await backend.screenshot(UDID);
      expect(n.starts).toBe(2);
    });

    it('기한까지 답하지 않으면 xcodebuild 가 말한 것도 사유에 싣는다', async () => {
      const { backend, n } = await phone({ backoffMs: 60_000, readyTimeoutMs: 300 });
      n.mode = 'silent';
      await expect(backend.screenshot(UDID)).rejects.toThrow(/300ms 안에 답하지 않음.*Xcode 가 기기를 준비하는 중/);
    });

    it('뽑혔다 다시 꽂혀도 옛 러너가 끝난 뒤에 새로 띄운다: 둘이 겹치지 않는다', async () => {
      const { backend, n, devices, device } = await phone({ backoffMs: 60_000, stopMs: 400, graceMs: 50 });
      n.mode = 'ok';
      await backend.screenshot(UDID);
      devices.length = 0;
      expect(await backend.listDevices()).toEqual([]);
      devices.push(device(2));
      await backend.screenshot(UDID);
      expect(n).toMatchObject({ starts: 2, most: 1 });
    });

    // 실기: 러너를 띄우는 중에 SIGTERM 을 받은 데몬이 30초 넘게 끝나지 않았다. 같은 기기의 호출은 한 줄로 기다리는데, 닫은 뒤에 다음 차례가 러너와 포트를 다시 열었다
    it('닫으면 줄에서 기다리던 호출이 러너를 다시 띄우지 않고, 열어 둔 포트도 남지 않는다', async () => {
      const { backend, n } = await phone({ backoffMs: 60_000, graceMs: 50 });
      n.mode = 'silent';
      const ports = (): number => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;
      const before = ports();
      const server = createDeviceServer([backend]);
      const calls = [1, 2, 3].map((id) => server.handle({ jsonrpc: '2.0', id, method: 'device.dump.ui', params: { deviceId: UDID } }));
      await vi.waitFor(() => expect(n.starts).toBe(1));
      await backend.close();
      for (const r of await Promise.all(calls)) expect(r).toHaveProperty('error');
      expect(await backend.listDevices()).toEqual([]);
      expect(n).toMatchObject({ starts: 1, alive: 0 });
      expect(ports()).toBe(before);
    });

    it('띄우는 중에 뽑혔다 다시 꽂혀도 겹치지 않고, 서로 기다리다 멈추지 않는다', async () => {
      const { backend, n, devices, device } = await phone({ backoffMs: 60_000, stopMs: 300, graceMs: 50 });
      n.mode = 'silent';
      const first = backend.screenshot(UDID).catch((err: unknown) => String(err));
      await vi.waitFor(() => expect(n.starts).toBe(1));
      devices.length = 0;
      await vi.waitFor(async () => expect(await backend.listDevices()).toEqual([]));
      n.mode = 'ok';
      devices.push(device(2));
      await backend.screenshot(UDID);
      expect(await first).toMatch(/분리됨/);
      expect(n).toMatchObject({ starts: 2, most: 1 });
    });
  });

  describe('잠긴 iPhone', () => {
    async function phone(o: { locked?: () => Promise<boolean | undefined>; saysLocked?: () => boolean; backoffMs?: number }) {
      const runner = fakeRunner();
      const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
      cleanups.push(() => fake.close());
      const n = { starts: 0, stops: 0 };
      const steps: string[] = [];
      const launcher: IosRunnerLauncher = { async start(_u, token, hooks) { n.starts++; if (o.saysLocked?.()) setTimeout(() => hooks?.onLocked?.(), 20); else runner.state.token = token; return { stop: async () => { n.stops++; } }; } };
      const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 60_000, runnerRetryBackoffMs: o.backoffMs ?? 60, onStep: (_u, t) => steps.push(t), ...(o.locked ? { locked: o.locked } : {}) });
      cleanups.push(() => backend.close());
      return { backend, n, steps };
    }

    it('러너를 띄우지 않고 바로 잠김을 사유로 실패한다(실기: 120초 뒤 "socket hang up"). 풀면 목록 읽기가 첫 간격 그대로 다시 띄운다', async () => {
      let locked = true;
      const { backend, n, steps } = await phone({ locked: async () => locked });
      expect(await backend.screenState!(UDID)).toEqual({ locked: true });
      await expect(backend.dumpUi(UDID)).rejects.toMatchObject({ code: -32002, message: expect.stringMatching(/iPhone 이 잠겨 있음/) });
      expect((await backend.info(UDID)).helper).toMatchObject({ state: 'unreachable', detail: expect.stringMatching(/잠겨 있음/) });
      for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 70)); await backend.listDevices(); } // 잠긴 동안 네 번 더 — 간격이 늘지 않는다
      await new Promise((r) => setTimeout(r, 40)); // 뒤에서 도는 마지막 재시도가 끝난 뒤에 푼다
      expect(n.starts).toBe(0);
      locked = false;
      await new Promise((r) => setTimeout(r, 90));
      steps.length = 0;
      await backend.listDevices();
      await vi.waitFor(async () => expect((await backend.info(UDID)).helper).toMatchObject({ state: 'ready' }));
      expect(n.starts).toBe(1);
      expect(steps.filter((t) => t.includes('다시 띄우기'))).toHaveLength(1); // 띄우는 길에 목록을 다시 읽어도 겹쳐 부르지 않는다(실기 로그에 두 번)
    });

    it('잠금을 물을 수 없어도 xcodebuild 가 잠김을 기다린다고 하면 기한을 기다리지 않고 닫고 실패하며, 쉬고 난 다음 호출은 새로 띄운다', async () => {
      let waits = true;
      const { backend, n } = await phone({ locked: async () => undefined, saysLocked: () => waits, backoffMs: 800 });
      const t0 = Date.now();
      await expect(backend.dumpUi(UDID)).rejects.toThrow(/잠겨 있음/);
      expect(Date.now() - t0).toBeLessThan(5_000);
      expect(n).toEqual({ starts: 1, stops: 1 });
      await expect(backend.dumpUi(UDID)).rejects.toThrow(/잠겨 있음/); // 풀렸는지 모르니 간격을 지킨다
      expect(n.starts).toBe(1);
      waits = false;
      await new Promise((r) => setTimeout(r, 850));
      await backend.dumpUi(UDID);
      expect(n.starts).toBe(2);
    });

    it('잠겨서 못 띄웠다가 풀린 것을 알면 쉬지 않고 바로 띄운다', async () => {
      let locked = true;
      const { backend, n } = await phone({ locked: async () => locked, backoffMs: 60_000 });
      await expect(backend.dumpUi(UDID)).rejects.toThrow(/잠겨 있음/);
      await expect(backend.dumpUi(UDID)).rejects.toThrow(/잠겨 있음/);
      expect(n.starts).toBe(0);
      locked = false;
      await backend.dumpUi(UDID);
      expect(n.starts).toBe(1);
    });

    it('잠금 확인이 없으면 화면 상태를 모른다', async () => {
      const { backend } = await phone({});
      expect(await backend.screenState!(UDID)).toEqual({});
    });
  });

  // 코드 리뷰: '실행기가 없으면 다시 하지 않는다' 인데 한 번 부른 뒤 재시도 대상이 됐다(다시 해도 같은 빌드 안내)
  it('실행기가 없으면(빌드 안내) 호출이 실패해도 기기 목록 읽기에서 다시 띄우지 않는다', async () => {
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }) } }]);
    cleanups.push(() => fake.close());
    const steps: string[] = [];
    const none = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher: noLauncher, runnerRetryBackoffMs: 10, onStep: (_u, t) => steps.push(t) });
    cleanups.push(() => none.close());
    await expect(none.dumpUi(UDID)).rejects.toThrow(/SINCLAIR_IOS_XCTESTRUN/);
    await new Promise((r) => setTimeout(r, 40));
    await none.listDevices();
    await new Promise((r) => setTimeout(r, 40));
    await none.listDevices();
    expect(steps.filter((t) => t.includes('다시 띄우기'))).toEqual([]);
  });

  it('러너 프로세스가 끝나면 unreachable(사유), 다음 호출에서 다시 띄운다', async () => {
    const runner = fakeRunner();
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
    cleanups.push(() => fake.close());
    const exits: Array<(d: string) => void> = [];
    const launcher: IosRunnerLauncher = { async start(_u, token, hooks) { runner.state.token = token; if (hooks) exits.push(hooks.onExit); return { stop: async () => {} }; } };
    const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 2_000 });
    cleanups.push(() => backend.close());
    await backend.dumpUi(UDID);
    runner.state.token = '';
    exits[0]!('xcodebuild 종료(코드 65): 기기 잠금을 풀어야 함');
    expect((await backend.info(UDID)).helper).toMatchObject({ state: 'unreachable', detail: expect.stringMatching(/잠금/) });
    await backend.dumpUi(UDID);
    expect(exits).toHaveLength(2);
    expect((await backend.info(UDID)).helper).toMatchObject({ state: 'ready' });
  });

  it('기다리는 중에 러너 프로세스가 끝나면 기한을 기다리지 않고 그 사유로 실패', async () => {
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }) } }]);
    cleanups.push(() => fake.close());
    const launcher: IosRunnerLauncher = { async start(_u, _t, hooks) { setTimeout(() => hooks?.onExit('xcodebuild 종료(코드 65): 기기 잠금을 풀어야 함'), 50); return { stop: async () => {} }; } };
    const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 60_000 });
    cleanups.push(() => backend.close());
    const t0 = Date.now();
    await expect(backend.dumpUi(UDID)).rejects.toThrow(/잠금을 풀어야/);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it('설치 확인(appInstalled): 없는 앱 실행은 러너에 보내지 않고 바로 실패(러너가 1분 넘게 붙잡히지 않게), 없는 앱 종료는 무시, 모르면 그대로 보낸다', async () => {
    const runner = fakeRunner();
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
    cleanups.push(() => fake.close());
    const launcher: IosRunnerLauncher = { async start(_u, token) { runner.state.token = token; return { stop: async () => {} }; } };
    const known: Record<string, boolean | undefined> = { 'com.apple.Preferences': true, 'com.google.android.youtube': false };
    const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 2_000, appInstalled: async (udid, id) => { expect(udid).toBe(UDID); return known[id]; } });
    cleanups.push(() => backend.close());
    await expect(backend.launchApp(UDID, 'com.google.android.youtube')).rejects.toThrow(/설치되지 않은 앱: com.google.android.youtube/);
    await backend.terminateApp(UDID, 'com.google.android.youtube');
    await backend.launchApp(UDID, 'com.apple.Preferences');
    await backend.launchApp(UDID, 'com.unknown.app');
    expect(runner.state.apps).toEqual([{ action: 'launch', bundleId: 'com.apple.Preferences' }, { action: 'launch', bundleId: 'com.unknown.app' }]);
  });

  it('홈 화면(springboard)은 켜거나 끄지 않는다: 켜기는 홈 버튼, 끄기는 아무것도 하지 않는다', async () => {
    const { backend, runner } = await setup();
    await backend.listDevices();
    await backend.terminateApp(UDID, 'com.apple.springboard');
    await backend.launchApp(UDID, 'com.apple.springboard');
    expect(runner.state.apps).toEqual([]);
    expect(runner.state.actions).toEqual([{ action: 'button', button: 'home' }]);
  });

  it('앞 화면 앱: 설치 앱 목록(installedApps)을 후보로 러너에 넘겨, 러너가 띄우지 않은 앱(사람이 연 앱)도 안다', async () => {
    const runner = fakeRunner();
    const fake = await startFakeUsbmuxd([{ deviceId: 1, udid: UDID, connection: 'USB', ports: { 62078: fakeLockdownd({ ProductType: 'iPhone11,6', ProductVersion: '17.6.1' }), 22087: runner.handler } }]);
    cleanups.push(() => fake.close());
    const launcher: IosRunnerLauncher = { async start(_u, token) { runner.state.token = token; return { stop: async () => {} }; } };
    const backend = createIosBackend({ usbmux: createUsbmuxClient({ socketPath: fake.socketPath }), launcher, readyTimeoutMs: 2_000, installedApps: async () => ['com.apple.Preferences', 'com.apple.calculator'] });
    cleanups.push(() => backend.close());
    expect(await backend.foregroundApp(UDID)).toBe('com.apple.calculator');
    expect(runner.state.candidates).toEqual(['com.apple.Preferences', 'com.apple.calculator']);
  });
});

