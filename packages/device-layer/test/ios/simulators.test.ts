// @vitest-environment node
// iOS 시뮬레이터(ios-backend 08): simctl 의 답 읽기, 그리고 iPhone 과 같은 백엔드에서 목록·러너·초기화·권한. simctl 과 시뮬레이터 안 러너는 흉내다.
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createIosBackend, type IosRunnerLauncher } from '../../src/ios/ios-backend.ts';
import { parseBooted, simctlSimulators, type RunCommand } from '../../src/ios/simulators.ts';
import { iosSimulatorsFromEnv, resolveSimulatorXctestrun, resolveXctestrun } from '../../src/ios/xctestrun.ts';
import { createUsbmuxClient, type UsbmuxClient } from '../../src/ios/usbmux.ts';

const cleanups: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });
const tmp = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-sim-')); cleanups.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

const A = 'AAAAAAAA-0000-4000-8000-000000000001', B = 'BBBBBBBB-0000-4000-8000-000000000002';
const APP = 'com.example.shop';
const booted = (...list: Array<[string, string, string]>): string => JSON.stringify({ devices: list.reduce<Record<string, unknown[]>>((all, [runtime, udid, name]) => ({ ...all, [`com.apple.CoreSimulator.SimRuntime.${runtime}`]: [...(all[`com.apple.CoreSimulator.SimRuntime.${runtime}`] ?? []), { udid, name, state: 'Booted', isAvailable: true }] }), {}) });
const missing = (): never => { throw new Error('No such file or directory'); };

/** xcrun simctl·ditto 흉내. 부른 것을 적는다 */
function fakeSimctl(answers: Partial<Record<string, (args: string[]) => string>> = {}) {
  const calls: string[] = [];
  const state = { json: booted(['iOS-26-2', A, 'iPhone 17']) };
  const run: RunCommand = async (file, args) => {
    const [cmd = '', ...rest] = file === 'xcrun' ? args.slice(1) : [file, ...args];
    if (cmd === 'list') return state.json;
    calls.push([cmd, ...rest].join(' '));
    return answers[cmd]?.(rest) ?? '';
  };
  return { run, calls, state };
}

/** 시뮬레이터 안 러너: 시뮬레이터마다 받은 포트에 진짜로 뜬다 */
function fakeRunners() {
  const starts: Array<{ udid: string; port: number }> = [];
  const requests: Array<{ udid: string; url: string; body: unknown }> = [];
  const exits = new Map<string, (d: string) => void>();
  const launcher: IosRunnerLauncher = {
    async start(udid, token, hooks, port) {
      starts.push({ udid, port: port! });
      if (hooks) exits.set(udid, hooks.onExit);
      const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => (raw += c));
        req.on('end', () => {
          const send = (code: number, b: unknown): void => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
          if (req.headers.authorization !== `Bearer ${token}`) return send(401, {});
          if (req.url === '/ping') return send(200, { ok: true, version: '0.4.0', iosVersion: '26.2', model: 'iPhone18,3', screen: { width: 402, height: 874 }, scale: 3 });
          requests.push({ udid, url: req.url!, body: raw ? JSON.parse(raw) : undefined });
          if (req.url?.startsWith('/dump')) return send(200, { root: { type: 'Application', frame: { x: 0, y: 0, width: 402, height: 874 }, enabled: true, selected: false, children: [{ type: 'Button', label: udid === A ? '첫째' : '둘째', identifier: '', frame: { x: 10, y: 10, width: 100, height: 44 }, enabled: true, selected: false, children: [] }] } });
          return send(200, { ok: true });
        });
      });
      await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
      const stop = (): Promise<void> => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });
      cleanups.push(stop);
      return { stop };
    },
  };
  return { launcher, starts, requests, exits };
}
function open(o: { answers?: Parameters<typeof fakeSimctl>[0]; usbmux?: UsbmuxClient | false; ttlMs?: number } = {}) {
  const simctl = fakeSimctl(o.answers);
  const runners = fakeRunners();
  const backend = createIosBackend({ usbmux: o.usbmux ?? false, simulators: simctlSimulators({ launcher: runners.launcher, run: simctl.run, ttlMs: o.ttlMs ?? 0 }), readyTimeoutMs: 3_000, reconnectGraceMs: 100, locked: async () => true });
  cleanups.push(() => backend.close());
  return { backend, simctl, runners };
}

describe('parseBooted', () => {
  it('켜진 iOS 시뮬레이터만: 꺼진 것과 워치·TV 는 뺀다', () => {
    const d = JSON.parse(booted(['iOS-26-2', A, 'iPhone 17'], ['iOS-18-6', B, 'iPad Air'], ['watchOS-26-0', 'W', 'Apple Watch'], ['tvOS-26-0', 'T', 'Apple TV']));
    d.devices['com.apple.CoreSimulator.SimRuntime.iOS-26-2'].push({ udid: 'OFF', name: 'iPhone Air', state: 'Shutdown' });
    expect(parseBooted(JSON.stringify(d))).toEqual([{ udid: A, name: 'iPhone 17', osVersion: '26.2' }, { udid: B, name: 'iPad Air', osVersion: '18.6' }]);
    expect(parseBooted('{}')).toEqual([]);
  });
});

describe('시뮬레이터 · 기기 목록과 러너', () => {
  it('켜져 있으면 목록에 이름과 iOS 버전으로 나오고, 필요할 때 러너를 띄운다. 잠금은 없다', async () => {
    const { backend, runners } = open();
    expect(await backend.listDevices()).toEqual([{ id: A, platform: 'ios', model: 'iPhone 17 (시뮬레이터)', osVersion: '26.2', state: 'device' }]);
    expect(runners.starts).toEqual([]);
    expect(await backend.screenState!(A)).toEqual({ locked: false });
    await backend.tap(A, { x: 30, y: 60 });
    expect(runners.requests).toEqual([{ udid: A, url: '/action', body: { action: 'tap', x: 10, y: 20 } }]);
    // 러너가 준비된 뒤에도 이름은 그대로(모델 번호로 바뀌지 않는다)
    expect((await backend.listDevices())[0]).toMatchObject({ model: 'iPhone 17 (시뮬레이터)', helper: { state: 'ready' } });
  });

  it('둘이면 저마다 다른 포트로 띄워 서로 섞이지 않는다', async () => {
    const { backend, simctl, runners } = open();
    simctl.state.json = booted(['iOS-26-2', A, 'iPhone 17'], ['iOS-26-2', B, 'iPhone Air']);
    const [a, b] = await Promise.all([backend.dumpUi(A), backend.dumpUi(B)]);
    expect([a.children?.[0]?.name, b.children?.[0]?.name]).toEqual(['첫째', '둘째']);
    expect(new Set(runners.starts.map((s) => s.port)).size).toBe(2);
  });

  it('끄면 목록에서 빠지고 러너를 닫는다. 러너가 죽으면 다음 호출이 새 포트로 다시 띄운다', async () => {
    const { backend, simctl, runners } = open();
    await backend.dumpUi(A);
    runners.exits.get(A)!('xcodebuild 종료(코드 65)');
    expect((await backend.info(A)).helper).toEqual({ state: 'unreachable', detail: 'xcodebuild 종료(코드 65)' });
    await backend.dumpUi(A);
    expect(runners.starts).toHaveLength(2);
    expect(runners.starts[0]!.port).not.toBe(runners.starts[1]!.port);
    simctl.state.json = '{}';
    expect(await backend.listDevices()).toEqual([]);
    await expect(backend.dumpUi(A)).rejects.toThrow(/찾을 수 없음/);
  });

  it('simctl 이 한 번 답하지 않아도 쓰던 시뮬레이터를 놓지 않는다', async () => {
    const { backend, simctl, runners } = open();
    await backend.dumpUi(A);
    simctl.state.json = '깨진 답';
    await backend.dumpUi(A);
    expect(runners.starts).toHaveLength(1);
  });

  it('꽂힌 iPhone 과 함께 나온다: 시뮬레이터 때문에 iPhone 이 빠지거나 그 반대가 되지 않는다', async () => {
    const usbmux: UsbmuxClient = { ...createUsbmuxClient({ socketPath: '/none' }), async listDevices() { return [{ deviceId: 3, udid: 'PHONE', connection: 'USB' }]; } };
    expect((await open({ usbmux }).backend.listDevices()).map((d) => [d.id, d.helper?.state])).toEqual([['PHONE', 'unreachable'], [A, undefined]]);
    const { backend } = open({ usbmux: { ...usbmux, listDevices: async () => { throw new Error('usbmuxd 없음'); } } });
    expect((await backend.listDevices()).map((d) => d.id)).toEqual([A]);
  });

  it('러너 빌드가 없으면 목록에는 보이되 빌드 안내가 붙고, 띄워 보지 않는다', async () => {
    const products = tmp();
    fs.writeFileSync(path.join(products, 'R_iphoneos26.2-arm64.xctestrun'), '');
    expect(resolveSimulatorXctestrun({}, products)).toBeUndefined();
    fs.writeFileSync(path.join(products, 'R_iphonesimulator26.2-arm64.xctestrun'), '');
    expect(resolveSimulatorXctestrun({}, products)).toMatch(/iphonesimulator/);
    expect(resolveXctestrun({}, products)).toMatch(/iphoneos/); // 서로 다른 것을 집지 않는다
    expect(resolveSimulatorXctestrun({ SINCLAIR_IOS_SIM_XCTESTRUN: '/s' }, products)).toBe('/s');
    const none = iosSimulatorsFromEnv({}, { productsDir: tmp() });
    const backend = createIosBackend({ usbmux: false, simulators: { ...none, list: async () => [{ udid: A, name: 'iPhone 17', osVersion: '26.2' }] } });
    expect((await backend.listDevices())[0]!.helper).toEqual({ state: 'unreachable', detail: expect.stringContaining('build.sh --simulator') });
    await expect(backend.dumpUi(A)).rejects.toThrow(/build\.sh --simulator/);
  });

  it('실시간 화면은 없다고 답한다', async () => { await expect(open().backend.stream!(A)).rejects.toThrow(/실시간 화면이 없음/); });
});

describe('시뮬레이터 · 앱', () => {
  const installed = (root: string) => ({ get_app_container: ([, id]: string[]) => (id === APP ? `${root}/Containers/Bundle/Application/X/Shop.app\n` : id === 'com.apple.Preferences' ? '/Library/Runtimes/Applications/Preferences.app\n' : missing()) });

  it('데이터 지우기: 앱을 떠 두고 지운 뒤 다시 설치한다', async () => {
    const { backend, simctl, runners } = open({ answers: installed('/sim') });
    await backend.dumpUi(A);
    await backend.clearApp!(A, APP);
    expect(runners.requests.at(-1)).toMatchObject({ url: '/app', body: { action: 'terminate', bundleId: APP } });
    const [copied, removed, added] = simctl.calls.filter((c) => !c.startsWith('get_app_container'));
    expect(copied).toMatch(/^ditto \/sim\/Containers\/Bundle\/Application\/X\/Shop\.app .*\/Shop\.app$/);
    const copy = copied!.split(' ').at(-1)!;
    expect(removed).toBe(`uninstall ${A} ${APP}`);
    expect(added).toBe(`install ${A} ${copy}`);
    expect(fs.existsSync(path.dirname(copy))).toBe(false); // 떠 둔 것은 치운다
  });

  it('뜨지 못하면 지우지 않고, 다시 설치하지 못하면 떠 둔 앱을 남기고 자리를 알린다', async () => {
    const noCopy = open({ answers: { ...installed('/sim'), ditto: () => { throw new Error('디스크가 참'); } } });
    await expect(noCopy.backend.clearApp!(A, APP)).rejects.toThrow(/디스크가 참/);
    expect(noCopy.simctl.calls.some((c) => c.startsWith('uninstall'))).toBe(false);
    const noInstall = open({ answers: { ...installed('/sim'), install: () => { throw new Error('설치 실패'); } } });
    const err = await noInstall.backend.clearApp!(A, APP).catch((e: Error) => e) as Error;
    const copy = /떠 둔 앱: (.*)$/.exec(err.message)![1]!;
    cleanups.push(() => fs.rmSync(path.dirname(copy), { recursive: true, force: true }));
    expect(fs.existsSync(path.dirname(copy))).toBe(true);
  });

  it('시스템 앱과 없는 앱은 지우려 하지 않는다', async () => {
    const { backend, simctl } = open({ answers: installed('/sim') });
    await expect(backend.clearApp!(A, 'com.apple.Preferences')).rejects.toThrow(/시스템 앱/);
    await expect(backend.clearApp!(A, 'com.example.none')).rejects.toThrow(/설치되지 않은 앱/);
    expect(simctl.calls.every((c) => c.startsWith('get_app_container'))).toBe(true);
  });

  it('없는 앱은 러너에 띄우라고 보내지 않는다', async () => {
    const { backend, runners } = open({ answers: installed('/sim') });
    await expect(backend.launchApp(A, 'com.example.none')).rejects.toThrow(/설치되지 않은 앱/);
    await backend.launchApp(A, APP);
    expect(runners.requests.map((r) => r.body)).toEqual([{ action: 'launch', bundleId: APP }]);
  });

  it('권한: simctl 이 아는 것은 미리 허용·거부, 모르는 것은 되돌리기만. 하나라도 못 하면 아무것도 바꾸지 않는다', async () => {
    const { backend, simctl, runners } = open({ answers: installed('/sim') });
    await backend.setPermissions!(A, APP, { location: 'allow', microphone: 'deny', photos: 'ask', camera: 'ask' });
    expect(simctl.calls.filter((c) => c.startsWith('privacy'))).toEqual([`privacy ${A} grant location ${APP}`, `privacy ${A} revoke microphone ${APP}`, `privacy ${A} reset photos ${APP}`]);
    expect(runners.requests.at(-1)!.body).toEqual({ action: 'reset-permission', bundleId: APP, resource: 'camera' });
    const before = simctl.calls.length;
    await expect(backend.setPermissions!(A, APP, { location: 'allow', camera: 'allow' })).rejects.toThrow(/camera/);
    await expect(backend.setPermissions!(A, APP, { location: 'allow', notifications: 'allow' })).rejects.toThrow(/notifications/);
    expect(simctl.calls).toHaveLength(before);
  });

  it('앞 화면 앱 후보는 listapps 의 번들 id', async () => {
    const { backend, runners } = open({ answers: { listapps: () => '{\n    "com.apple.Bridge" =     {\n        ApplicationType = System;\n        CFBundleIdentifier = "com.apple.Bridge";\n    };\n    "com.example.shop" =     {\n        CFBundleIdentifier = "com.example.shop";\n    };\n}\n' } });
    await backend.foregroundApp(A);
    expect(runners.requests.at(-1)).toMatchObject({ url: '/app/foreground', body: { candidates: ['com.apple.Bridge', APP] } });
  });

  it('크래시: 이 Mac 의 기록 가운데 그 시뮬레이터·그 앱·그 뒤의 것만', async () => {
    const dir = tmp();
    const ips = (udid: string, id: string, at: string): string => `${JSON.stringify({ bug_type: '309', bundleID: id })}\n${JSON.stringify({ captureTime: at, procPath: `/Devices/${udid}/data/Shop`, exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' } })}`;
    fs.writeFileSync(path.join(dir, 'a.ips'), ips(A, APP, '2026-01-05 12:00:01.0000 +0900'));
    fs.writeFileSync(path.join(dir, 'b.ips'), ips(B, APP, '2026-01-05 12:00:02.0000 +0900'));
    fs.writeFileSync(path.join(dir, 'c.ips'), ips(A, 'com.example.other', '2026-01-05 12:00:03.0000 +0900'));
    fs.writeFileSync(path.join(dir, 'd.ips'), ips(A, APP, '2026-01-05 11:00:00.0000 +0900'));
    fs.writeFileSync(path.join(dir, 'e.ips'), '깨진 기록');
    const sims = simctlSimulators({ launcher: fakeRunners().launcher, run: fakeSimctl().run, reportsDir: dir });
    expect((await sims.crashes(A, APP, Date.parse('2026-01-05T12:00:00+09:00')))!.map((c) => c.at)).toEqual(['2026-01-05 12:00:01.0000 +0900']);
    expect(await simctlSimulators({ launcher: fakeRunners().launcher, reportsDir: `${dir}/none` }).crashes(A, APP, 0)).toBeUndefined();
  });
});
