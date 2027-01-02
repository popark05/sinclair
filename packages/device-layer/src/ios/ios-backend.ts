// iOS DeviceBackend(ios-backend 03): usbmux 로 기기를 알고(lockdown 의 모델·iOS 버전), 기기 안 XCUITest 러너(포트 22087)로 화면·입력·앱을 다룬다.
// 러너가 답하지 않으면 실행기(기본 xcodebuild test-without-building)로 띄우고 /ping 까지 기다린다 — 상태는 DeviceInfo.helper(ready·pending·unreachable).
// iOS 에는 하드웨어 뒤로 버튼이 없어 back 은 내비게이션 바의 뒤로 버튼, 없으면 왼쪽 가장자리 스와이프(시스템 뒤로 제스처)다.
import { iosScreenBinary, spawnIosScreen } from './ios-screen.ts';
import { randomBytes } from 'node:crypto';
import type { AppCrash, AppPermission, AppPermissionState, DeviceButton, DeviceInfo, HelperInfo, Point, SemanticNode, SnapshotResult } from '@sinclair/protocol';
import * as net from 'node:net';
import { withoutHold, type DeviceBackend } from '../backend.ts';
import { RpcError, RPC_ERRORS } from '../rpc.ts';
import { createUsbmuxClient, forwardPort, readLockdownValues, type UsbmuxClient } from './usbmux.ts';
import { REBUILD_HINT } from './xctestrun.ts';
import { IosRunnerClient, IOS_RUNNER_PORT, type IosRunnerPing } from './runner-client.ts';
import type { IosSimulators, Simulator } from './simulators.ts';

/** 띄운 러너. stop: 프로세스가 실제로 끝난 뒤에 끝난다. reason: 지금까지의 출력에서 읽은, 아직 못 뜬 까닭(없으면 undefined) */
export interface RunningIosRunner { stop(): Promise<void>; reason?(): string | undefined }
/** 기기 안 러너를 띄운다. token 은 러너가 요청을 받을 Bearer 토큰(러너에 환경변수로 전한다) */
export interface IosRunnerLauncher {
  /** 쓸 러너 빌드가 없으면 그 안내. 있으면 띄워 보지 않는다 */
  readonly missing?: string;
  /** hooks.onExit: 러너 프로세스가 스스로 끝났을 때(stop 으로 끝낸 것은 제외) 사람이 읽을 사유. onLocked: 기기 잠금이 풀리기를 기다리는 중. port: 러너가 열 포트(기본 IOS_RUNNER_PORT) */
  start(udid: string, token: string, hooks?: { onExit(detail: string): void; onLocked?(): void }, port?: number): Promise<RunningIosRunner>;
}
export interface IosBackendOptions {
  /** false 면 꽂힌 iPhone 은 보지 않는다(시뮬레이터만) */
  usbmux?: UsbmuxClient | false;
  /** 있으면 켜져 있는 시뮬레이터도 기기 목록에 넣는다(simctlSimulators) */
  simulators?: IosSimulators;
  /** 실시간 화면 도구(ios-live 01). 기본 SINCLAIR_IOS_SCREEN 또는 리포 빌드 */
  screenBinary?: string;
  launcher?: IosRunnerLauncher;
  /** 러너가 /ping 에 답하기까지 기다리는 상한(xcodebuild 기동은 수십 초) */
  readyTimeoutMs?: number;
  onStep?: (udid: string, text: string) => void;
  /** 앱 설치 여부(true·false·모름 undefined). false 인 앱은 러너에 보내지 않는다 — 설치되지 않은 앱의 activate 는 러너를 1분 넘게 붙잡는다. 기본: 확인 안 함(앱은 devicectlAppInstalled 를 넘긴다) */
  appInstalled?: (udid: string, bundleId: string) => Promise<boolean | undefined>;
  /** 화면이 잠겨 있는가(모름 undefined). 잠긴 iPhone 에서는 러너를 띄우지 않고 바로 사유를 낸다. 기본: 확인 안 함(앱은 devicectlLocked 를 넘긴다) */
  locked?: (udid: string) => Promise<boolean | undefined>;
  /** since(호스트 시각 ms) 뒤에 죽은 그 앱의 크래시 기록. 못 읽으면 undefined. 기본: 없음(앱은 devicectlCrashes 를 넘긴다) */
  crashes?: (udid: string, bundleId: string, since: number) => Promise<AppCrash[] | undefined>;
  /** 앱이 앞 화면에 없는데 기록이 아직 없으면 기다리는 상한(기본 6초). iOS 는 앱이 죽고 몇 초 뒤에 기록을 쓴다 */
  crashWaitMs?: number;
  /** 설치 앱 목록(앞 화면 앱 후보). 있으면 러너가 띄우지 않은 앱(사람이 연 앱)도 앞 화면 앱으로 안다 — 기기 안에서는 앱 목록을 알 수 없다 */
  installedApps?: (udid: string) => Promise<string[] | undefined>;
  /** 목록에서 사라진 기기가 다시 붙기를 기다리는 시간(기본 2초). 실시간 화면을 켜고 끌 때 iPhone 은 USB 를 잠깐 끊었다 새 기기 번호로 붙는다 */
  reconnectGraceMs?: number;
  /** 러너를 못 띄운 기기를 다시 띄우기까지 쉬는 첫 간격. 그동안의 호출은 띄우지 않고 까닭을 답한다(실패마다 두 배, 상한 RUNNER_RETRY_MAX_MS) */
  runnerRetryBackoffMs?: number;
}

/** 러너 재시도 간격: xcodebuild 기동이 수십 초라 Android 헬퍼(10초)보다 길게 시작해 두 배씩, 잠긴 채 둔 기기를 5분마다만 두드린다 */
const RUNNER_RETRY_BACKOFF_MS = 30_000;
const RUNNER_RETRY_MAX_MS = 5 * 60_000;
/** XCUITest 가 되돌릴 수 있는 권한(알림은 없다) */
const IOS_PERMISSIONS: ReadonlySet<string> = new Set(['camera', 'microphone', 'location', 'contacts', 'calendar', 'photos', 'bluetooth']);
const CRASH_WAIT_MS = 6_000;
const CRASH_POLL_MS = 500;
const RECONNECT_GRACE_MS = 2_000;
const RECONNECT_POLL_MS = 100;
/** 띄우는 중에 USB 가 다시 붙었을 때 처음부터 다시 하는 횟수 */
const MAX_RECONNECT_STARTS = 3;
/** 실시간 화면을 다시 열기 전에, 띄우는 중인 러너를 기다리는 상한(보통 10초쯤에 뜬다) */
const RUNNER_SETTLE_MS = 15_000;
/** 시뮬레이터의 기기 번호(usbmux 번호는 양수). 끊겼다 다시 붙는 일이 없어 바뀌지 않는다 */
const SIMULATOR_ID = 0;
/** USB 가 다시 붙은 뒤 이만큼은 Xcode 가 기기를 아직 못 찾을 수 있다(usbmux 목록에는 이미 있다) */
const REATTACH_SETTLE_MS = 30_000;

const KEYS: Record<string, string> = {
  KEYCODE_ENTER: 'return', KEYCODE_DEL: 'delete', KEYCODE_FORWARD_DEL: 'forwardDelete', KEYCODE_TAB: 'tab', KEYCODE_ESCAPE: 'escape', KEYCODE_SPACE: 'space',
  KEYCODE_DPAD_UP: 'upArrow', KEYCODE_DPAD_DOWN: 'downArrow', KEYCODE_DPAD_LEFT: 'leftArrow', KEYCODE_DPAD_RIGHT: 'rightArrow',
};

interface Tracked {
  deviceId: number;
  /** 시뮬레이터면 그 정보 */
  sim?: Simulator;
  info?: { model?: string; osVersion?: string };
  /** 없음 = 아직 띄우지 않음(필요할 때 띄운다). Fleet 후보를 막지 않는다 */
  helper?: HelperInfo;
  client?: IosRunnerClient;
  /** 지금 러너의 토큰: 버린 러너가 늦게 끝났다는 알림을 가려낸다 */
  token?: string;
  ping?: IosRunnerPing;
  forward?: { port: number; close(): Promise<void> };
  runner?: RunningIosRunner;
  starting?: Promise<IosRunnerClient>;
  /** USB 가 다시 붙은 것을 마지막으로 본 시각 */
  reattachedAt?: number;
  /** 연달아 못 띄운 횟수와 다음 재시도 시각(기기 목록 읽기가 본다). 실행기가 없으면 두지 않는다 — 다시 해도 같다 */
  failures?: number;
  retryAt?: number;
  /** 기동이 실패해 쉬는 끝 시각: 이때까지의 호출은 새로 띄우지 않고 까닭을 답한다. 쓰던 러너가 끝난 것은 쉬지 않는다(다음 호출이 바로 다시 띄운다) */
  restUntil?: number;
}

/** 잠겨서 못 띄움: 띄워 보지 않고 아는 것이라 재시도가 싸다 → 간격을 늘리지 않는다(풀면 곧 다시 쓰게) */
const LOCKED_REASON = 'iPhone 이 잠겨 있음 — 잠금을 풀고 다시 실행(설정 → 디스플레이 및 밝기 → 자동 잠금 → 안 함 이면 잠기지 않음)';

/** 실행기 없음: 러너 빌드(.xctestrun)를 지정하라는 안내로 실패 */
const NO_LAUNCHER = 'iOS 러너 실행기가 없음 — Xcode 로 packages/device-layer/ios-runner 를 build-for-testing(build.sh)하고 SINCLAIR_IOS_XCTESTRUN 에 .xctestrun 경로를 지정';
export const missingLauncher = (missing: string): IosRunnerLauncher => ({ missing, async start() { throw new Error(missing); } });
export const noLauncher = missingLauncher(NO_LAUNCHER);

/** 이 Mac 의 빈 포트. 시뮬레이터의 러너는 이 Mac 의 포트를 그대로 연다 */
const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});
const noUsb: UsbmuxClient = { async listDevices() { return []; }, async connect() { throw new Error('usbmux 를 쓰지 않음'); }, async listen() { return () => {}; } };

/** 홈 화면. 앱이 아니라 켜거나 끄지 않고, 켜 달라면 홈으로 간다 */
const SPRINGBOARD = 'com.apple.springboard';

export function createIosBackend(opts: IosBackendOptions = {}): DeviceBackend & { foregroundApp(id: string): Promise<string | undefined>; close(): Promise<void> } {
  const usbmux = opts.usbmux === false ? noUsb : opts.usbmux ?? createUsbmuxClient();
  const sims = opts.simulators;
  const phoneLauncher = opts.launcher ?? noLauncher;
  const launcherOf = (t: Pick<Tracked, 'sim'>): IosRunnerLauncher => (t.sim ? sims!.launcher : phoneLauncher);
  const tracked = new Map<string, Tracked>();
  /** close() 뒤: 기기를 더 보지 않고 러너를 띄우지 않는다. 기기마다 한 줄로 기다리던 호출이 닫은 뒤에 차례가 되어 러너와 포트를 다시 열면 프로세스가 끝나지 않는다 */
  let closed = false;
  /** 닫히는 중인 옛 러너: 다 닫힌 뒤에 새로 띄운다(기기와 기기 안 포트를 다투지 않게). 뽑혔다 다시 꽂히면 Tracked 가 바뀌므로 기기마다 따로 둔다 */
  const closing = new Map<string, Promise<void>>();
  const whileClosing = (udid: string, work: () => Promise<unknown>): Promise<void> => {
    const before = closing.get(udid);
    const p: Promise<void> = Promise.all([before, work().catch(() => {})]).then(() => { if (closing.get(udid) === p) closing.delete(udid); });
    closing.set(udid, p);
    return p;
  };
  const step = (udid: string, t: string): void => opts.onStep?.(udid, t);
  const backoffMs = opts.runnerRetryBackoffMs ?? RUNNER_RETRY_BACKOFF_MS;
  /** 아직 목록을 읽지 않았으면 읽고 답한다(첫 호출이 앱 실행일 수 있다) */
  const isSim = async (udid: string): Promise<boolean> => { if (sims && !tracked.has(udid)) await refresh(); return tracked.get(udid)?.sim !== undefined; };
  const lockedNow = async (udid: string): Promise<boolean | undefined> => ((await isSim(udid)) ? false : opts.locked?.(udid).catch(() => undefined)); // 시뮬레이터에는 암호가 없다
  const appInstalled = async (udid: string, appId: string): Promise<boolean | undefined> => ((await isSim(udid)) ? sims!.appInstalled(udid, appId) : opts.appInstalled?.(udid, appId));
  const installedApps = async (udid: string): Promise<string[] | undefined> => ((await isSim(udid)) ? sims!.installedApps(udid) : opts.installedApps?.(udid))?.catch(() => undefined);
  /** 러너를 못 띄웠다(또는 떠 있던 러너가 끝났다): 다음 재시도 시각을 정한다 */
  const failed = (t: Tracked): void => {
    if (launcherOf(t).missing) return; // 실행기가 없으면 다시 해도 같은 빌드 안내 — 재시도하지 않는다
    if (t.helper?.detail === LOCKED_REASON) { t.retryAt = Date.now() + backoffMs; return; }
    t.failures = (t.failures ?? 0) + 1;
    t.retryAt = Date.now() + Math.min(backoffMs * 2 ** (t.failures - 1), RUNNER_RETRY_MAX_MS);
  };

  const refresh = async (): Promise<Array<[string, Tracked]>> => {
    const read = async (): Promise<Array<{ udid: string; deviceId: number; sim?: Simulator }>> => {
      const [phones, booted] = await Promise.all([usbmux.listDevices().catch(() => []), sims?.list() ?? []]);
      return [...phones.filter((d) => d.connection === 'USB'), ...booted.map((sim) => ({ udid: sim.udid, deviceId: SIMULATOR_ID, sim }))];
    };
    let list = await read();
    const deadline = Date.now() + (opts.reconnectGraceMs ?? RECONNECT_GRACE_MS);
    while ([...tracked.keys()].some((udid) => !list.some((d) => d.udid === udid)) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, RECONNECT_POLL_MS));
      list = await read();
    }
    for (const d of list) {
      if (closed) return [];
      let t = tracked.get(d.udid);
      if (!t) {
        t = { deviceId: d.deviceId, ...(d.sim ? { sim: d.sim, info: { model: `${d.sim.name} (시뮬레이터)`, osVersion: d.sim.osVersion } } : {}) };
        const { missing } = launcherOf(t);
        if (missing) t.helper = { state: 'unreachable', detail: missing };
        tracked.set(d.udid, t);
      }
      if (t.deviceId !== d.deviceId) {
        t.deviceId = d.deviceId;
        t.reattachedAt = Date.now();
        delete t.restUntil; // 케이블을 다시 꽂은 것이 고친 것일 수 있다: 다음 호출은 쉬지 않는다
        // 다시 붙었다: USB 로 떠 있던 러너(xcodebuild)는 곧 죽는다. 기다리지 않고 닫아 다음 호출이 새로 띄우게 한다. 띄우는 중이면 그쪽이 번호를 보고 다시 한다
        if (!t.starting && t.runner) {
          step(d.udid, 'USB 가 다시 연결됨 — 러너를 새로 띄움');
          const old = t.runner;
          delete t.client; delete t.runner; delete t.helper; delete t.token;
          void whileClosing(d.udid, () => old.stop());
        }
      }
      if (!t.info) {
        const v = await readLockdownValues(usbmux, d.deviceId).catch(() => ({} as { productType?: string; productVersion?: string }));
        t.info = { ...(v.productType ? { model: v.productType } : {}), ...(v.productVersion ? { osVersion: v.productVersion } : {}) };
      }
    }
    for (const udid of tracked.keys()) if (!list.some((d) => d.udid === udid)) { void drop(udid); }
    if (closed) return [];
    // 못 띄운 러너는 백오프 뒤 뒤에서 다시 띄운다: Fleet 은 unreachable 기기를 후보에서 빼므로 다음 호출을 기다리면 영영 다시 하지 않는다(잠긴 채 연결된 iPhone)
    for (const d of list) {
      const t = tracked.get(d.udid)!;
      if (t.helper?.state === 'unreachable' && t.retryAt !== undefined && t.retryAt <= Date.now() && !t.starting) {
        step(d.udid, t.failures ? `러너 다시 띄우기(${t.failures}번 실패 뒤)` : '러너 다시 띄우기');
        delete t.retryAt; // runner() 가 띄우기 전에 목록을 다시 읽는다: 그 읽기가 또 부르지 않게. 실패하면 새로 정해진다
        void runner(d.udid).catch(() => {});
      }
    }
    return list.map((d) => [d.udid, tracked.get(d.udid)!]);
  };
  const drop = async (udid: string): Promise<void> => {
    const t = tracked.get(udid);
    tracked.delete(udid);
    if (!t) return;
    await whileClosing(udid, async () => {
      await Promise.allSettled([t.forward?.close(), t.runner?.stop()]);
      await t.starting?.catch(() => {}); // 띄우는 중이었으면 그쪽이 버려진 것을 알고 스스로 닫는다
      await t.forward?.close(); // 그 사이 연 포트
    });
  };
  const toInfo = (udid: string, t: Tracked): DeviceInfo => ({ id: udid, platform: 'ios', model: (t.sim ? undefined : t.ping?.model) ?? t.info?.model ?? 'iPhone', osVersion: t.ping?.iosVersion ?? t.info?.osVersion ?? '', state: 'device', ...(t.helper ? { helper: t.helper } : {}) });

  const find = async (udid: string): Promise<Tracked> => {
    await refresh(); // 호출마다 본다(로컬 소켓 하나, 수 ms): USB 가 다시 붙어 기기 번호가 바뀌었으면 옛 러너에 보내지 않게
    if (closed) throw new RpcError(RPC_ERRORS.helperUnavailable, 'iOS 연결을 닫는 중이라 기기를 쓸 수 없음');
    const t = tracked.get(udid);
    if (!t) throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${udid}`);
    return t;
  };

  /** 러너가 답할 때까지(필요하면 띄워서). 동시에 불려도 한 번만 띄운다 */
  const runner = async (udid: string): Promise<IosRunnerClient> => {
    const t = await find(udid);
    if (t.client && t.helper?.state === 'ready') return t.client;
    // 쉬는 중: 사진을 거듭 달라는 화면이 실패마다 곧바로 다시 띄우면 Xcode 가 기기에 연결할 틈이 없다. 잠겨서였고 이제 풀렸으면 쉬지 않는다
    if (!t.starting && t.restUntil !== undefined && t.restUntil > Date.now() && !(t.helper?.detail === LOCKED_REASON && (await lockedNow(udid)) === false) && !t.starting) {
      const left = Math.max(1, Math.ceil((t.restUntil - Date.now()) / 1000));
      throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${t.helper?.detail ?? '띄우지 못함'} (${left}초 뒤에 다시 띄움${t.sim ? '' : ', 케이블을 다시 꽂으면 바로'})`);
    }
    const attempt = async (left: number): Promise<IosRunnerClient> => {
      t.helper = { state: 'pending' };
      const gone = (): RpcError => new RpcError(RPC_ERRORS.deviceNotFound, `러너를 띄우는 중에 기기가 분리됨: ${udid}`);
      // 그 사이 번호가 바뀌었을 수 있다. 버려진 것을 먼저 본다: 버린 쪽이 이 기동이 끝나기를 기다리므로 여기서 그쪽을 기다리면 서로 멈춘다
      for (;;) {
        await refresh();
        if (tracked.get(udid) !== t) throw gone();
        const old = closing.get(udid);
        if (!old) break;
        await old;
      }
      const startedOn = t.deviceId;
      const lockedOut = (): RpcError => { t.helper = { state: 'unreachable', detail: LOCKED_REASON }; step(udid, LOCKED_REASON); return new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${LOCKED_REASON}`); };
      if (await lockedNow(udid)) throw lockedOut();
      if (tracked.get(udid) !== t) throw gone(); // 잠금을 묻는 사이(몇 초) 뽑혔거나 닫혔다: 띄우지 않는다
      const again = async (why: string): Promise<IosRunnerClient> => {
        step(udid, `${why} — 처음부터 다시`);
        const old = t.runner; delete t.runner;
        await old?.stop().catch(() => {});
        return attempt(left - 1);
      };
      // 시뮬레이터는 띄울 때마다 새 포트로: 닫히는 중인 옛 러너가 아직 쥐고 있을 수 있다
      if (t.sim) t.forward = { port: await freePort(), close: async () => {} };
      else t.forward ??= await forwardPort(usbmux, () => t.deviceId, IOS_RUNNER_PORT);
      const token = randomBytes(16).toString('hex');
      t.token = token;
      step(udid, '러너 실행');
      let exited: string | undefined;
      let waitsUnlock = false;
      try {
        t.runner = await launcherOf(t).start(udid, token, {
          onLocked: () => { waitsUnlock = true; },
          onExit: (detail) => {
            exited = detail;
            if (tracked.get(udid) !== t || token !== t.token) return; // 이미 버린 러너
            delete t.client; delete t.runner;
            t.helper = { state: 'unreachable', detail };
            if (!t.starting) failed(t); // 떠 있던 러너가 끝남. 기동 중이면 아래 실패 처리가 센다
            step(udid, detail);
          },
        }, t.sim ? t.forward.port : IOS_RUNNER_PORT);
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
        await refresh();
        if (tracked.get(udid) !== t) { await t.runner?.stop().catch(() => {}); throw gone(); }
        if (t.deviceId !== startedOn && left > 0) return again('띄우는 중에 USB 가 다시 연결됨');
        if (exited && /기기를 찾지 못함/.test(exited) && left > 0 && t.reattachedAt !== undefined && Date.now() - t.reattachedAt < REATTACH_SETTLE_MS) {
          await new Promise((done) => setTimeout(done, opts.reconnectGraceMs ?? RECONNECT_GRACE_MS));
          return again('다시 붙은 기기를 Xcode 가 아직 못 찾음');
        }
        // xcodebuild 는 풀릴 때까지 기다리며 끝나지 않는다: 기한(120초)까지 두면 "socket hang up" 만 남는다
        if (waitsUnlock) { const old = t.runner; delete t.runner; delete t.token; await old?.stop().catch(() => {}); throw lockedOut(); }
        // 기다리는 중에 러너 프로세스가 끝났으면(잠김·신뢰 안 됨 등) 기한까지 기다리지 않는다
        if (exited) throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${exited}`);
        if (Date.now() >= deadline) {
          const why = t.runner?.reason?.();
          t.helper = { state: 'unreachable', detail: `러너가 ${opts.readyTimeoutMs ?? 120_000}ms 안에 답하지 않음: ${last}${why ? ` — ${why}` : ''}` };
          await t.runner?.stop().catch(() => {});
          throw new RpcError(RPC_ERRORS.helperUnavailable, `iOS 러너 사용 불가: ${t.helper.detail}`);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    };
    t.starting ??= attempt(MAX_RECONNECT_STARTS).then((client) => { delete t.failures; delete t.retryAt; delete t.restUntil; return client; }, (err: unknown) => { failed(t); if (t.retryAt !== undefined) t.restUntil = t.retryAt; throw err; }).finally(() => { delete t.starting; });
    return t.starting;
  };

  /** 두 번 해도 같은 호출(화면 읽기·앱 실행·종료): 하는 도중 USB 가 다시 붙어 끊겼으면 새 러너로 한 번 더. 탭·입력은 이미 됐을 수 있어 쓰지 않는다 */
  const repeatable = async <T>(udid: string, call: (r: IosRunnerClient) => Promise<T>): Promise<T> => {
    const r = await runner(udid);
    const before = tracked.get(udid)?.deviceId;
    try { return await call(r); } catch (err) {
      const deadline = Date.now() + (opts.reconnectGraceMs ?? RECONNECT_GRACE_MS);
      do {
        await refresh();
        const now = tracked.get(udid);
        if (now && now.deviceId !== before) return call(await runner(udid));
        await new Promise((done) => setTimeout(done, RECONNECT_POLL_MS));
      } while (!/HTTP \d/.test(err instanceof Error ? err.message : '') && Date.now() < deadline); // 러너가 답한 오류면 끊긴 것이 아니다
      throw err;
    }
  };

  /**
   * 글자·키 입력. 기기 고장이 아닌 거절 둘을 invalidParams 로 알린다.
   * 시스템 알림창이 떠 있으면 러너가 409 로 거부한다: 그대로 입력하면 XCUITest 가 알림창의 버튼을 스스로 누른다.
   * 키보드 포커스를 받은 칸이 없으면 XCUITest 가 실패한다: 고칠 수 없는 글도 TextView 라 트리에는 입력칸으로 온다(Apple 의 팁 앱, 실기 iOS 27)
   */
  const typing = async (udid: string, call: (r: IosRunnerClient) => Promise<void>): Promise<void> => {
    const r = await runner(udid);
    try { await call(r); } catch (err) {
      const why = err instanceof Error ? err.message : '';
      if (/HTTP 409/.test(why)) throw new RpcError(RPC_ERRORS.invalidParams, '시스템 알림창이 앱을 가려 입력하지 않음 — 알림창을 먼저 치워야 한다');
      if (/HTTP 400.*has keyboard focus/s.test(why)) throw new RpcError(RPC_ERRORS.invalidParams, '키보드 포커스가 가지 않음 — 입력할 수 있는 칸이 아님(읽기만 하는 글일 수 있다)');
      throw err;
    }
  };

  /** 화면 크기(픽셀): 러너 ping 의 포인트 × 배율 */
  const screenPx = async (udid: string): Promise<{ w: number; h: number }> => {
    const t = await find(udid);
    if (!t.ping) await runner(udid);
    const p = t.ping!;
    return { w: Math.round(p.screen.width * p.scale), h: Math.round(p.screen.height * p.scale) };
  };
  /** 시스템 뒤로: 내비게이션 바의 뒤로 버튼이 보이면 누르고, 없으면 왼쪽 가장자리에서 오른쪽으로 화면 2/3 까지 민다. 밀기는 오류 없이 안 듣는 때가 있다(back-button.ts) */
  const back = async (udid: string): Promise<void> => {
    const button = await repeatable(udid, (r) => r.backButton()).catch(() => undefined); // 화면을 못 읽어도 미는 것은 해 본다
    if (button) return (await runner(udid)).tap(button);
    const { w, h } = await screenPx(udid);
    const t = (await find(udid)).ping!;
    await (await runner(udid)).swipe({ x: Math.round(t.scale * 1), y: Math.round(h / 2) }, { x: Math.round((w * 2) / 3), y: Math.round(h / 2) }, 300);
  };

  return {
    platform: 'ios',
    async listDevices() { return (await refresh()).map(([udid, t]) => toInfo(udid, t)); },
    async screenState(udid) { const locked = await lockedNow(udid); return locked === undefined ? {} : { locked }; },
    async info(udid) { return toInfo(udid, await find(udid)); },
    async screenshot(udid) { const s = await repeatable(udid, (r) => r.snapshot()); return Buffer.from(s.screenshot.base64, 'base64'); },
    async dumpUi(udid): Promise<SemanticNode> { return repeatable(udid, (r) => r.dump()); },
    async systemUi(udid) { return repeatable(udid, (r) => r.systemUi()); },
    async snapshot(udid): Promise<SnapshotResult> { const capturedAt = new Date().toISOString(); return { ...(await repeatable(udid, (r) => r.snapshot())), capturedAt }; },
    async tap(udid, p: Point) { await (await runner(udid)).tap(p); },
    async longPress(udid, p: Point, durationMs: number) { await (await runner(udid)).longPress(p, durationMs); },
    // XCUITest 의 끝 멈춤(thenHoldForDuration)은 관성을 없애지 못한다(실기 iOS 18.7: 0.3초 밀고 0.5초 멈춰도 손가락 거리의 두 배를 갔다). 1.2초로 밀면 민 만큼만 간다
    async swipe(udid, a: Point, b: Point, durationMs: number, holdMs?: number) { await (await runner(udid)).swipe(a, b, withoutHold(durationMs, holdMs)); },
    async text(udid, text: string) { await typing(udid, (r) => r.type(text)); },
    async keys(udid, keys: string[]) {
      for (const k of keys) {
        if (k === 'KEYCODE_BACK') { await back(udid); continue; }
        if (k === 'KEYCODE_HOME') { await (await runner(udid)).button('home'); continue; }
        // 칸을 비우기 전 '커서를 끝으로'(engine-mobile clear): iOS 는 칸에 포커스가 오면 커서가 이미 글자 끝이라 할 일이 없다
        if (k === 'KEYCODE_MOVE_END') continue;
        const key = KEYS[k];
        if (!key) throw new RpcError(RPC_ERRORS.invalidParams, `iOS 에서 지원하지 않는 키: ${k}`);
        await typing(udid, (r) => r.key(key));
      }
    },
    async button(udid, name: DeviceButton) {
      if (name === 'back') return back(udid);
      if (name === 'power') throw new RpcError(RPC_ERRORS.invalidParams, 'iOS 에서 전원 버튼은 누를 수 없음');
      await (await runner(udid)).button(name);
    },
    async launchApp(udid, appId) {
      if (appId === SPRINGBOARD) return (await runner(udid)).button('home');
      if ((await appInstalled(udid, appId)) === false) throw new RpcError(RPC_ERRORS.invalidParams, `설치되지 않은 앱: ${appId}`);
      await repeatable(udid, (r) => r.app('launch', appId));
    },
    async terminateApp(udid, appId) {
      if (appId === SPRINGBOARD) return;
      if ((await appInstalled(udid, appId)) === false) return; // 없는 앱은 이미 종료된 것과 같다
      await repeatable(udid, (r) => r.app('terminate', appId));
    },
    async openUrl(udid, url) {
      const r = await runner(udid);
      try { await r.openUrl(url); } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        // 옛 러너에는 이 경로가 없다. 400 은 맡은 앱이 없거나 iOS 가 낮은 것 — 기기 고장이 아니다
        if (/HTTP 404/.test(why)) throw new RpcError(RPC_ERRORS.invalidParams, `러너가 옛 빌드라 URL 을 열 수 없음 — ${REBUILD_HINT}`);
        if (/HTTP 400/.test(why)) throw new RpcError(RPC_ERRORS.invalidParams, `이 URL 을 열지 못함: ${why}`);
        throw err;
      }
      // 러너는 자기가 띄운 앱만 앞 화면으로 안다: 설치 목록을 주어 방금 열린 앱을 알게 해야 다음 화면 트리가 그 앱의 것이다
      const candidates = await installedApps(udid);
      if (candidates?.length) await r.foreground(candidates).catch(() => undefined);
    },
    async foregroundApp(udid) {
      const candidates = await installedApps(udid);
      return (await repeatable(udid, async (r) => (await r.foreground(candidates)) ?? (candidates ? null : r.foregroundFromCards()))) ?? undefined;
    },
    async clearApp(udid, appId) {
      if ((await find(udid)).sim) {
        // 없는 앱을 러너에 종료시키면 1분 넘게 붙잡힌다. 끝내지 못했어도 지울 때 함께 끝난다
        if ((await appInstalled(udid, appId)) !== false && tracked.get(udid)?.client) await repeatable(udid, (r) => r.app('terminate', appId)).catch(() => undefined);
        return sims!.clearApp(udid, appId);
      }
      throw new RpcError(RPC_ERRORS.invalidParams, 'iPhone 에서는 앱 데이터를 지울 수 없음(앱을 지우고 다시 설치해야 함)');
    },
    async setPermissions(udid, appId, permissions) {
      const sim = (await find(udid)).sim !== undefined;
      const wanted = Object.entries(permissions) as Array<[AppPermission, AppPermissionState]>;
      const bySimctl = (name: AppPermission): boolean => sim && sims!.permissions.has(name);
      for (const [name, state] of wanted) {
        if (bySimctl(name)) continue;
        if (!IOS_PERMISSIONS.has(name)) throw new RpcError(RPC_ERRORS.invalidParams, `iPhone 에서 되돌릴 수 없는 권한: ${name}(${[...IOS_PERMISSIONS].join('|')} 만)`);
        if (state !== 'ask') throw new RpcError(RPC_ERRORS.invalidParams, `${sim ? '시뮬레이터' : 'iPhone'} 에서는 이 권한을 미리 ${state === 'allow' ? '허용' : '거부'}할 수 없음(${name}): 'ask' 로 되돌린 뒤 뜨는 창에 답한다`);
      }
      if ((await appInstalled(udid, appId)) === false) throw new RpcError(RPC_ERRORS.internal, `설치되지 않은 앱: ${appId}`);
      for (const [name, state] of wanted) {
        if (bySimctl(name)) { await sims!.setPermission(udid, appId, name, state); continue; }
        await repeatable(udid, (r) => r.resetPermission(appId, name)).catch((err: unknown) => {
          throw /모르는 app action/.test(err instanceof Error ? err.message : '') ? new RpcError(RPC_ERRORS.internal, `러너가 옛 빌드라 권한을 되돌릴 수 없음 — ${REBUILD_HINT}`) : err;
        });
      }
    },
    async logs(udid, appId, sinceMs) {
      const until = Date.now() + (opts.crashWaitMs ?? CRASH_WAIT_MS);
      const since = Date.now() - sinceMs;
      const read = async (): Promise<AppCrash[] | undefined> => ((await isSim(udid)) ? sims!.crashes(udid, appId, since) : opts.crashes?.(udid, appId, since))?.catch(() => undefined);
      let found = await read();
      // 앱이 앞 화면에 있으면 죽지 않았다: 기다리지 않는다. 러너가 없거나 답하지 않으면 알 수 없으니 역시 기다리지 않는다
      const client = found?.length === 0 ? tracked.get(udid)?.client : undefined;
      const gone = client ? await client.foreground([appId]).then((a) => a !== appId, () => false) : false;
      while (gone && found?.length === 0 && Date.now() < until) { await new Promise((r) => setTimeout(r, CRASH_POLL_MS)); found = await read(); }
      return { appId, crashes: found ?? [], text: '', truncated: false, detail: found ? 'iOS 는 앱 로그를 주지 않아 크래시 기록만 봄' : '크래시 기록을 읽지 못함(iOS 는 앱 로그도 주지 않음)' };
    },
    // 실시간 화면(ios-live 01): macOS 화면 캡처(QuickTime 경로) — 러너(XCUITest)와 무관하게 돈다
    // 시뮬레이터는 화면 캡처 장치로 보이지 않는다
    stream: async (udid, o) => {
      if ((await find(udid)).sim) throw new RpcError(RPC_ERRORS.methodNotFound, '시뮬레이터는 실시간 화면이 없음(화면 사진으로 본다)');
      // 도구를 닫으면 USB 가 끊겼다 다시 붙는다: 붙기를 기다리고, 띄우는 중인 러너가 있으면 중간에 끊지 않게 끝나기를 잠깐 기다린다
      const settled = async (): Promise<void> => { await new Promise((r) => setTimeout(r, opts.reconnectGraceMs ?? RECONNECT_GRACE_MS)); await Promise.race([tracked.get(udid)?.starting?.catch(() => {}), new Promise((r) => setTimeout(r, RUNNER_SETTLE_MS).unref())]); };
      return spawnIosScreen(opts.screenBinary ?? iosScreenBinary(process.env), udid, { ...o, beforeRetry: settled });
    },
    async close() { closed = true; await Promise.all([...tracked.keys()].map(drop)); await Promise.all(closing.values()); },
  };
}
