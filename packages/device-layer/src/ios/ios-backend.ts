// iOS DeviceBackend(ios-backend 03): usbmux 로 기기를 알고(lockdown 의 모델·iOS 버전), 기기 안 XCUITest 러너(포트 22087)로 화면·입력·앱을 다룬다.
// 러너가 답하지 않으면 실행기(기본 xcodebuild test-without-building)로 띄우고 /ping 까지 기다린다 — 상태는 DeviceInfo.helper(ready·pending·unreachable).
// iOS 에는 하드웨어 뒤로 버튼이 없어 back 은 왼쪽 가장자리 스와이프(시스템 뒤로 제스처)다.
import { iosScreenBinary, spawnIosScreen } from './ios-screen.ts';
import { randomBytes } from 'node:crypto';
import type { DeviceButton, DeviceInfo, HelperInfo, Point, SemanticNode, SnapshotResult } from '@sinclair/protocol';
import type { DeviceBackend } from '../backend.ts';
import { RpcError, RPC_ERRORS } from '../rpc.ts';
import { createUsbmuxClient, forwardPort, readLockdownValues, type UsbmuxClient } from './usbmux.ts';
import { IosRunnerClient, IOS_RUNNER_PORT, type IosRunnerPing } from './runner-client.ts';

/** 기기 안 러너를 띄운다. token 은 러너가 요청을 받을 Bearer 토큰(러너에 환경변수로 전한다) */
export interface IosRunnerLauncher {
  /** hooks.onExit: 러너 프로세스가 스스로 끝났을 때(stop 으로 끝낸 것은 제외) 사람이 읽을 사유 */
  start(udid: string, token: string, hooks?: { onExit(detail: string): void }): Promise<{ stop(): Promise<void> }>;
}
export interface IosBackendOptions {
  usbmux?: UsbmuxClient;
  /** 실시간 화면 도구(ios-live 01). 기본 SINCLAIR_IOS_SCREEN 또는 리포 빌드 */
  screenBinary?: string;
  launcher?: IosRunnerLauncher;
  /** 러너가 /ping 에 답하기까지 기다리는 상한(xcodebuild 기동은 수십 초) */
  readyTimeoutMs?: number;
  onStep?: (udid: string, text: string) => void;
  /** 앱 설치 여부(true·false·모름 undefined). false 인 앱은 러너에 보내지 않는다 — 설치되지 않은 앱의 activate 는 러너를 1분 넘게 붙잡는다. 기본: 확인 안 함(앱은 devicectlAppInstalled 를 넘긴다) */
  appInstalled?: (udid: string, bundleId: string) => Promise<boolean | undefined>;
  /** 설치 앱 목록(앞 화면 앱 후보). 있으면 러너가 띄우지 않은 앱(사람이 연 앱)도 앞 화면 앱으로 안다 — 기기 안에서는 앱 목록을 알 수 없다 */
  installedApps?: (udid: string) => Promise<string[] | undefined>;
  /** 러너를 못 띄운 기기를 기기 목록 읽기에서 다시 띄우기까지의 첫 간격(실패마다 두 배, 상한 RUNNER_RETRY_MAX_MS) */
  runnerRetryBackoffMs?: number;
}

/** 러너 재시도 간격: xcodebuild 기동이 수십 초라 Android 헬퍼(10초)보다 길게 시작해 두 배씩, 잠긴 채 둔 기기를 5분마다만 두드린다 */
const RUNNER_RETRY_BACKOFF_MS = 30_000;
const RUNNER_RETRY_MAX_MS = 5 * 60_000;

const KEYS: Record<string, string> = {
  KEYCODE_ENTER: 'return', KEYCODE_DEL: 'delete', KEYCODE_FORWARD_DEL: 'forwardDelete', KEYCODE_TAB: 'tab', KEYCODE_ESCAPE: 'escape', KEYCODE_SPACE: 'space',
  KEYCODE_DPAD_UP: 'upArrow', KEYCODE_DPAD_DOWN: 'downArrow', KEYCODE_DPAD_LEFT: 'leftArrow', KEYCODE_DPAD_RIGHT: 'rightArrow',
};

interface Tracked {
  deviceId: number;
  info?: { model?: string; osVersion?: string };
  /** 없음 = 아직 띄우지 않음(필요할 때 띄운다). Fleet 후보를 막지 않는다 */
  helper?: HelperInfo;
  client?: IosRunnerClient;
  ping?: IosRunnerPing;
  forward?: { port: number; close(): Promise<void> };
  runner?: { stop(): Promise<void> };
  starting?: Promise<IosRunnerClient>;
  /** 연달아 못 띄운 횟수와 다음 재시도 시각(기기 목록 읽기가 본다). 실행기가 없으면 두지 않는다 — 다시 해도 같다 */
  failures?: number;
  retryAt?: number;
}

/** 실행기 없음: 러너 빌드(.xctestrun)를 지정하라는 안내로 실패 */
const NO_LAUNCHER = 'iOS 러너 실행기가 없음 — Xcode 로 packages/device-layer/ios-runner 를 build-for-testing(build.sh)하고 SINCLAIR_IOS_XCTESTRUN 에 .xctestrun 경로를 지정';
export const noLauncher: IosRunnerLauncher = { async start() { throw new Error(NO_LAUNCHER); } };

export function createIosBackend(opts: IosBackendOptions = {}): DeviceBackend & { foregroundApp(id: string): Promise<string | undefined>; close(): Promise<void> } {
  const usbmux = opts.usbmux ?? createUsbmuxClient();
  const launcher = opts.launcher ?? noLauncher;
  const tracked = new Map<string, Tracked>();
  const step = (udid: string, t: string): void => opts.onStep?.(udid, t);
  const backoffMs = opts.runnerRetryBackoffMs ?? RUNNER_RETRY_BACKOFF_MS;
  /** 러너를 못 띄웠다(또는 떠 있던 러너가 끝났다): 다음 재시도 시각을 정한다 */
  const failed = (t: Tracked): void => {
    if (launcher === noLauncher) return; // 실행기가 없으면 다시 해도 같은 빌드 안내 — 재시도하지 않는다
    t.failures = (t.failures ?? 0) + 1;
    t.retryAt = Date.now() + Math.min(backoffMs * 2 ** (t.failures - 1), RUNNER_RETRY_MAX_MS);
  };

  const refresh = async (): Promise<Array<[string, Tracked]>> => {
    const list = (await usbmux.listDevices().catch(() => [])).filter((d) => d.connection === 'USB');
    for (const d of list) {
      let t = tracked.get(d.udid);
      if (!t) { t = launcher === noLauncher ? { deviceId: d.deviceId, helper: { state: 'unreachable', detail: NO_LAUNCHER } } : { deviceId: d.deviceId }; tracked.set(d.udid, t); }
      t.deviceId = d.deviceId;
      if (!t.info) {
        const v = await readLockdownValues(usbmux, d.deviceId).catch(() => ({} as { productType?: string; productVersion?: string }));
        t.info = { ...(v.productType ? { model: v.productType } : {}), ...(v.productVersion ? { osVersion: v.productVersion } : {}) };
      }
    }
    for (const udid of tracked.keys()) if (!list.some((d) => d.udid === udid)) { void drop(udid); }
    // 못 띄운 러너는 백오프 뒤 뒤에서 다시 띄운다: Fleet 은 unreachable 기기를 후보에서 빼므로 다음 호출을 기다리면 영영 다시 하지 않는다(잠긴 채 연결된 iPhone)
    for (const d of list) {
      const t = tracked.get(d.udid)!;
      if (t.helper?.state === 'unreachable' && t.retryAt !== undefined && t.retryAt <= Date.now() && !t.starting) {
        step(d.udid, `러너 다시 띄우기(${t.failures}번 실패 뒤)`);
        void runner(d.udid).catch(() => {});
      }
    }
    return list.map((d) => [d.udid, tracked.get(d.udid)!]);
  };
  const drop = async (udid: string): Promise<void> => {
    const t = tracked.get(udid);
    tracked.delete(udid);
    await t?.forward?.close().catch(() => {});
    await t?.runner?.stop().catch(() => {});
  };
  const toInfo = (udid: string, t: Tracked): DeviceInfo => ({ id: udid, platform: 'ios', model: t.ping?.model ?? t.info?.model ?? 'iPhone', osVersion: t.ping?.iosVersion ?? t.info?.osVersion ?? '', state: 'device', ...(t.helper ? { helper: t.helper } : {}) });

  const find = async (udid: string): Promise<Tracked> => {
    if (!tracked.has(udid)) await refresh();
    const t = tracked.get(udid);
    if (!t) throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${udid}`);
    return t;
  };

  /** 러너가 답할 때까지(필요하면 띄워서). 동시에 불려도 한 번만 띄운다 */
  const runner = async (udid: string): Promise<IosRunnerClient> => {
    const t = await find(udid);
    if (t.client && t.helper?.state === 'ready') return t.client;
    t.starting ??= (async () => {
      t.helper = { state: 'pending' };
      t.forward ??= await forwardPort(usbmux, t.deviceId, IOS_RUNNER_PORT);
      const token = randomBytes(16).toString('hex');
      step(udid, '러너 실행');
      let exited: string | undefined;
      try {
        t.runner = await launcher.start(udid, token, {
          onExit: (detail) => {
            exited = detail;
            if (tracked.get(udid) !== t) return;
            delete t.client; delete t.runner;
            t.helper = { state: 'unreachable', detail };
            if (!t.starting) failed(t); // 떠 있던 러너가 끝남. 기동 중이면 아래 실패 처리가 센다
            step(udid, detail);
          },
        });
      } catch (err) {
        t.helper = { state: 'unreachable', detail: err instanceof Error ? err.message : String(err) };
        throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너를 띄우지 못함: ${t.helper.detail}`);
      }
      const client = new IosRunnerClient(t.forward.port, token);
      const deadline = Date.now() + (opts.readyTimeoutMs ?? 120_000);
      let last = '';
      for (;;) {
        try {
          t.ping = await client.ping();
          t.client = client;
          t.helper = { state: 'ready', version: t.ping.version };
          step(udid, `러너 준비됨 v${t.ping.version}`);
          return client;
        } catch (err) { last = err instanceof Error ? err.message : String(err); }
        // 기다리는 중에 러너 프로세스가 끝났으면(잠김·신뢰 안 됨 등) 기한까지 기다리지 않는다
        if (exited) throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${exited}`);
        if (Date.now() >= deadline) {
          t.helper = { state: 'unreachable', detail: `러너가 ${opts.readyTimeoutMs ?? 120_000}ms 안에 답하지 않음: ${last}` };
          await t.runner?.stop().catch(() => {});
          throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${t.helper.detail}`);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    })().then((client) => { delete t.failures; delete t.retryAt; return client; }, (err: unknown) => { failed(t); throw err; }).finally(() => { delete t.starting; });
    return t.starting;
  };

  /** 화면 크기(픽셀): 러너 ping 의 포인트 × 배율 */
  const screenPx = async (udid: string): Promise<{ w: number; h: number }> => {
    const t = await find(udid);
    if (!t.ping) await runner(udid);
    const p = t.ping!;
    return { w: Math.round(p.screen.width * p.scale), h: Math.round(p.screen.height * p.scale) };
  };
  /** 시스템 뒤로: 왼쪽 가장자리에서 오른쪽으로 화면 2/3 까지 */
  const back = async (udid: string): Promise<void> => {
    const { w, h } = await screenPx(udid);
    const t = (await find(udid)).ping!;
    await (await runner(udid)).swipe({ x: Math.round(t.scale * 1), y: Math.round(h / 2) }, { x: Math.round((w * 2) / 3), y: Math.round(h / 2) }, 300);
  };

  return {
    platform: 'ios',
    async listDevices() { return (await refresh()).map(([udid, t]) => toInfo(udid, t)); },
    async info(udid) { return toInfo(udid, await find(udid)); },
    async screenshot(udid) { const s = await (await runner(udid)).snapshot(); return Buffer.from(s.screenshot.base64, 'base64'); },
    async dumpUi(udid): Promise<SemanticNode> { return (await runner(udid)).dump(); },
    async snapshot(udid): Promise<SnapshotResult> { const capturedAt = new Date().toISOString(); return { ...(await (await runner(udid)).snapshot()), capturedAt }; },
    async tap(udid, p: Point) { await (await runner(udid)).tap(p); },
    async longPress(udid, p: Point, durationMs: number) { await (await runner(udid)).longPress(p, durationMs); },
    async swipe(udid, a: Point, b: Point, durationMs: number) { await (await runner(udid)).swipe(a, b, durationMs); },
    async text(udid, text: string) { await (await runner(udid)).type(text); },
    async keys(udid, keys: string[]) {
      for (const k of keys) {
        if (k === 'KEYCODE_BACK') { await back(udid); continue; }
        if (k === 'KEYCODE_HOME') { await (await runner(udid)).button('home'); continue; }
        // 칸을 비우기 전 '커서를 끝으로'(engine-mobile clear): iOS 는 칸에 포커스가 오면 커서가 이미 글자 끝이라 할 일이 없다
        if (k === 'KEYCODE_MOVE_END') continue;
        const key = KEYS[k];
        if (!key) throw new RpcError(RPC_ERRORS.invalidParams, `iOS 에서 지원하지 않는 키: ${k}`);
        await (await runner(udid)).key(key);
      }
    },
    async button(udid, name: DeviceButton) {
      if (name === 'back') return back(udid);
      if (name === 'power') throw new RpcError(RPC_ERRORS.invalidParams, 'iOS 에서 전원 버튼은 누를 수 없음');
      await (await runner(udid)).button(name);
    },
    async launchApp(udid, appId) {
      if ((await opts.appInstalled?.(udid, appId)) === false) throw new RpcError(RPC_ERRORS.invalidParams, `설치되지 않은 앱: ${appId}`);
      await (await runner(udid)).app('launch', appId);
    },
    async terminateApp(udid, appId) {
      if ((await opts.appInstalled?.(udid, appId)) === false) return; // 없는 앱은 이미 종료된 것과 같다
      await (await runner(udid)).app('terminate', appId);
    },
    async openUrl() { throw new RpcError(RPC_ERRORS.invalidParams, 'iOS 의 URL 열기는 아직 지원하지 않음'); },
    async foregroundApp(udid) {
      const candidates = await opts.installedApps?.(udid).catch(() => undefined);
      return (await (await runner(udid)).foreground(candidates)) ?? undefined;
    },
    // 실시간 화면(ios-live 01): macOS 화면 캡처(QuickTime 경로) — 러너(XCUITest)와 무관하게 돈다
    stream: (udid, o) => spawnIosScreen(opts.screenBinary ?? iosScreenBinary(process.env), udid, o ?? {}),
    async close() { for (const udid of tracked.keys()) await drop(udid); },
  };
}
