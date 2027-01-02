// 엔진 팩토리: fake(로그인 시나리오), mobile(디바이스 레이어 Android 백엔드 위 engine-mobile) 또는 web(Chromium, web-node.ts). 엔진 수명은 run 하나,
// 백엔드 수명은 그것을 연 쪽이 정한다(`run` 은 run 하나, 데몬은 데몬 수명 동안 openAndroidNode 로 하나를 연다).
import { existsSync } from 'node:fs';
import type { Engine, NodeDevice } from '@sinclair/protocol';
// testing/index 는 vitest 계약 스위트를 끌어오므로(vitest 밖에서 import 불가) 파일 단위 export 를 쓴다
import { FakeEngine } from '@sinclair/protocol/testing/fake-engine';
import { HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing/login-scenario';
import { createAndroidBackend, createDeviceServer, createIosBackend, devicectlApps, devicectlCrashes, devicectlLocked, iosLauncherFromEnv, iosScreenBinary, iosSimulatorsFromEnv, REBUILD_HINT, routeBackends, serveHttp, type DeviceBackend, type ScreenState } from '@sinclair/device-layer';
import { createMobileEngine, rpcOverDispatcher } from '@sinclair/engine-mobile';
import type { RunArgs } from './args.ts';
import { resolveHelperApk } from './helper-apk.ts';
import { resourcesDir } from './resources.ts';
import { createUnlocker } from './unlock.ts';
import { webEngineHandle } from './web-node.ts';
// 기기 준비(깨우기)·정리(앱 종료, 홈) 시퀀스는 packages/runner/test/runner.device.test.ts 와 같다. device-layer 에 prepare/cleanup 헬퍼로 올리는 것은 05(헬퍼 APK) 에서.

export interface EngineHandle {
  engine: Engine;
  dispose(): Promise<void>;
  /** run.started.deviceId 에 실을 기기 식별자(시리얼). 증거 파일에 쓸 때는 마스킹한다 */
  deviceId?: string;
  /** 그 기기 플랫폼의 세션 앱(앱 노트의 기본 앱 — iOS 트리에는 앱 id 가 없다) */
  app?: string;
  /** 로그용 라벨(모델·마스킹 시리얼·OS) */
  deviceLabel?: string;
}

/** 처음 보는 호스트 키면 "USB 디버깅 허용" 을 사람이 눌러야 하므로 승인 대기를 60초 준다 */
const APPROVAL_WAIT_MS = 60_000;
/** 헬퍼 온보딩(설치·접근성 활성화) 대기: 250ms × 40 = 10초 */
const PENDING_POLL_MS = 250;
const PENDING_POLLS = 40;
/** 기기 목록 재시도: 다른 프로세스가 USB 인터페이스를 막 놓았거나 기기가 방금 꽂힌 직후에는 목록이 잠깐 비어 있다. 500ms × 6 = 3초 */
const LIST_RETRY_MS = 500;
const LIST_RETRIES = 6;
/** 막 켜진 접근성 서비스는 창 이벤트를 하나 받기 전까지 빈 트리를 돌려준다(실기기에서 재설치 직후 확인). HOME 으로 창을 바꾸고 트리가 찰 때까지 500ms × 10 = 5초 */
const TREE_READY_MS = 500;
const TREE_READY_POLLS = 10;
/** 예열: 대상 앱 첫 실행의 트리가 노드 몇 개 이상이 될 때까지 500ms × 20 = 10초(앱 콜드 스타트 포함) */
const WARMUP_POLL_MS = 500;
const WARMUP_POLLS = 20;
const WARMUP_MIN_NODES = 5;
const countNodes = (n: { children?: unknown[] }): number => 1 + ((n.children ?? []) as Array<{ children?: unknown[] }>).reduce((a, c) => a + countNodes(c), 0);

/** 테스트용: APK 해석 단계의 번들·리포 빌드 위치를 바꿔 끼운다 */
export interface EngineOverrides { bundledDir?: string; repoBuild?: string }

/** fake 엔진 노드가 보고하는 가짜 기기(Fleet 테스트·verify 스킬용). 언제나 쓸 수 있는 상태.
 *  기기 id 는 Fleet 전체에서 유일해야 한다(기기 lease 가 id 로 독점을 가른다): 노드마다 `fake-<agentId>` */
export const fakeDevice = (agentId: string): NodeDevice => ({ id: `fake-${agentId}`, platform: 'android', model: 'FakeEngine', osVersion: '0', connection: 'device', helper: 'ready', locked: false });

/** 디바이스 백엔드 하나를 소유하는 Android 노드. 데몬은 하나를 열어 두고 인벤토리와 run 들이 같이 쓴다(직접 USB 는 한 프로세스만 잡을 수 있다).
 *  `run` 명령은 run 하나 동안만 연다(createEngine) */
export interface AndroidNode {
  /** 꽂힌 기기와 연결·헬퍼·화면 잠금 상태(Fleet 보고·클레임 후보용). 잠금 확인이 실패하면 locked 를 비운다(모름).
   *  tryUnlock: 잠긴 기기(쓰는 중이 아닌)를 한 번 깨우고 위로 스와이프해 본다 — 비보안 잠금은 이것으로 풀린다. 못 풀면 보안 잠금으로 보고 화면을 끈 뒤 풀린 것이 보일 때까지 다시 깨우지 않는다(unlock.ts) */
  inventory(opts?: { tryUnlock?: boolean }): Promise<NodeDevice[]>;
  /** 이 노드의 백엔드 위에 run 하나용 엔진을 만든다(같은 프로세스). dispose 는 앱을 정리할 뿐 백엔드를 닫지 않는다. = prepare + 엔진 + cleanup */
  engineFor(args: RunArgs, log: (line: string) => void): Promise<EngineHandle>;
  /** run 하나를 위해 기기를 준비한다: 목록에서 찾기, 헬퍼 대기, 깨우기·잠금 확인, (방금 온보딩했으면) 예열. 이후 cleanup 까지 그 기기는 쓰는 중이다.
   *  워커 프로세스가 엔진을 만들 때(device-fleet 04) 데몬이 워커 전에 부른다 */
  prepare(args: RunArgs, log: (line: string) => void): Promise<{ deviceId: string; label: string; platform: 'android' | 'ios' }>;
  /** run 뒤 정리: 앱 종료, 홈. 쓰는 중 표시를 푼다 */
  cleanup(deviceId: string, appId?: string): Promise<void>;
  /** 이 백엔드를 127.0.0.1 HTTP JSON-RPC(토큰)로 연다 — 워커는 USB 를 잡지 않고 이것으로 기기를 조작한다. 처음 부를 때 한 번 열고 close 에서 닫는다 */
  serveRpc(): Promise<{ port: number; token: string }>;
  close(): Promise<void>;
}

export async function openAndroidNode(args: Pick<RunArgs, 'helperApk' | 'helperCache' | 'iosSimulators' | 'device'>, log: (line: string) => void, overrides: EngineOverrides = {}): Promise<AndroidNode> {
  // USB 를 건드리기 전에 APK 부터: 없으면 기기 상태와 무관하게 "헬퍼 APK 없음" 으로 빨리 실패한다
  const helperApk = await resolveHelperApk({ ...(args.helperApk ? { flag: args.helperApk } : {}), env: process.env, cacheDir: args.helperCache, log, ...overrides });
  // listDevices 가 첫 판정(온보딩 포함)을 기다리므로 "방금 설치·활성화했는지" 는 info 상태가 아니라 온보딩 단계 콜백으로 안다
  // 방금 설치·활성화한 기기들. 그 기기의 첫 run 이 예열까지 마쳐야 지운다(앞선 run 이 예열 전에 실패하면 다음 run 이 이어받는다)
  const needsWarmup = new Set<string>();
  // run 이 쓰는 중인 기기와 그 기기의 마지막 잠금 상태: 인벤토리가 run 도중 그 기기에 dumpsys 를 보내지 않게 한다(쓰는 중이면 잠금 해제 상태다)
  const inUse = new Set<string>();
  const lastLocked = new Map<string, boolean>();
  let firstList = true;
  const android = createAndroidBackend({
    dadb: { includeEmulators: false, authTimeoutMs: APPROVAL_WAIT_MS }, probeWaitMs: APPROVAL_WAIT_MS, helperApkPath: helperApk.path,
    onHelperStep: (serial, text) => { if (/(?<!이미 )설치됨|활성화됨/.test(text)) needsWarmup.add(serial); log(`헬퍼 온보딩(…${serial.slice(-4)}): ${text}`); },
  });
  // iOS(ios-backend 05): macOS 에서만(usbmuxd·Xcode). 러너 빌드는 SINCLAIR_IOS_XCTESTRUN 또는 리포 빌드 산출물, 없으면 iPhone 이 '러너 빌드 없음' 사유로 보인다
  const ios = process.platform === 'darwin' ? openIos(log, args) : undefined;
  let listError = ''; // 목록은 몇 초마다 읽힌다: 같은 이유를 되풀이해 적지 않는다
  const backend = routeBackends([android, ...(ios ? [ios] : [])], { onListError: (p, m) => { if (m !== listError) log(`${p === 'ios' ? 'iOS' : 'Android'} 기기 목록 실패: ${listError = m}`); }, onListTimeout: (p) => log(`${p === 'ios' ? 'iOS' : 'Android'} 기기 목록이 기한 안에 답하지 않음(이번 목록에서 뺌)`) });
  // 같은 프로세스 엔진과 워커용 HTTP 가 같은 디스패처를 쓴다: 기기별 호출 직렬화(rpc.ts)가 둘 사이에도 지켜진다
  // Run 이 쓰는 기기를 devices.list 에 알린다: 같은 기기에 붙은 Studio 가 화면 갱신을 늦추고 세션을 막는다
  const dispatcher = createDeviceServer([...backend.backends], { inUse: (id) => inUse.has(id) });
  let rpcServer: ReturnType<typeof serveHttp> | undefined;
  /** 화면 아래(80%)에서 위(30%)로 스와이프. 화면 크기는 UI 트리 루트의 크기로 안다(모르면 1080×2400 기준) */
  const swipeUp = async (id: string): Promise<void> => {
    const rect = (await backend.dumpUi(id).catch(() => undefined))?.rect;
    const w = rect && rect.width > 0 ? rect.width : 1080;
    const h = rect && rect.height > 0 ? rect.height : 2400;
    await backend.swipe(id, { x: Math.round(w / 2), y: Math.round(h * 0.8) }, { x: Math.round(w / 2), y: Math.round(h * 0.3) }, 300);
  };
  const unlocker = createUnlocker({
    wake: (id) => backend.keys(id, ['KEYCODE_WAKEUP', 'KEYCODE_MENU']),
    swipeUp,
    sleep: (id) => backend.keys(id, ['KEYCODE_SLEEP']),
    lockedNow: async (id) => (await backend.screenState?.(id))?.locked,
  }, { log });
  const node: AndroidNode = {
    async inventory(opts = {}) {
      let devices = await backend.listDevices();
      // 백엔드를 연 직후 첫 목록은 비어 있을 수 있다(다른 프로세스가 USB 를 막 놓았을 때 — engineFor 의 LIST_RETRIES 와 같은 이유).
      // 그대로 보고하면 꽂힌 기기가 Fleet 에 잠깐 offline 으로 보이므로 첫 읽기에서만 잠깐 다시 본다
      const retryEmpty = firstList;
      firstList = false; // 동시에 들어온 다른 읽기(보고 + 클레임 직전 읽기)가 또 기다리지 않게 먼저 내린다
      for (let i = 0; retryEmpty && devices.length === 0 && i < LIST_RETRIES; i++) { await new Promise((r) => setTimeout(r, LIST_RETRY_MS)); devices = await backend.listDevices(); }
      for (const id of lastLocked.keys()) if (!devices.some((d) => d.id === id)) { unlocker.forget(id); lastLocked.delete(id); } // 빠진 기기는 다시 꽂히면 처음부터
      return Promise.all(devices.map(async (d): Promise<NodeDevice> => {
        let screen = d.state !== 'device' ? undefined
          : inUse.has(d.id) ? (lastLocked.has(d.id) ? { locked: lastLocked.get(d.id)! } : undefined)
          : await backend.screenState?.(d.id).catch(() => undefined);
        // iPhone 은 프로그램으로 깨우거나 풀 수 없다(러너가 잠금 해제 상태에서만 뜬다)
        if (opts.tryUnlock && screen && d.platform !== 'ios') {
          const after = await unlocker.maybeUnlock(d.id, screen.locked, inUse.has(d.id));
          if (after !== undefined) screen = { ...screen, locked: after };
        }
        if (screen?.locked !== undefined) lastLocked.set(d.id, screen.locked);
        return { id: d.id, platform: d.platform, model: d.model, osVersion: d.osVersion, connection: d.state, ...(d.helper ? { helper: d.helper.state } : {}), ...(screen?.locked !== undefined ? { locked: screen.locked } : {}) };
      }));
    },
    async prepare(args, log) {
      let devices = await backend.listDevices();
      // 고를 기기가 목록에 나타날 때까지 잠시 다시 읽는다(앞 실행이 놓은 USB 를 다시 잡는 동안 기기가 빠져 보인다)
      const listed = (): boolean => { const id = chooseDevice(devices, args); return id !== undefined && devices.some((d) => d.id === id); };
      for (let i = 0; i < LIST_RETRIES && !listed(); i++) {
        await new Promise((r) => setTimeout(r, LIST_RETRY_MS));
        devices = await backend.listDevices();
      }
      const deviceId = chooseDevice(devices, args);
      const plat = namedPlatform(args);
      if (!deviceId) throw new Error(plat ? `${plat === 'ios' ? 'iOS' : 'Android'} 기기가 없음(목록: ${devices.map((d) => `${d.platform} …${d.id.slice(-4)}`).join(', ') || '없음'})` : '꽂힌 기기가 없음');
      if (!devices.some((d) => d.id === deviceId)) throw new Error(`기기 ${deviceId} 가 목록에 없음(${devices.map((d) => d.id).join(', ') || '없음'})`);
      let info = await backend.info(deviceId);
      for (let i = 0; i < PENDING_POLLS && info.helper?.state === 'pending'; i++) { await new Promise((r) => setTimeout(r, PENDING_POLL_MS)); info = await backend.info(deviceId); }
      const label = `${info.model} (…${deviceId.slice(-4)}) ${info.platform === 'ios' ? 'iOS' : 'Android'} ${info.osVersion}`;
      log(`기기 ${label}, 헬퍼 ${info.helper?.state ?? (info.platform === 'ios' ? '러너 아직 안 띄움' : '알 수 없음')}`);
      if (info.platform === 'ios') {
        // iOS: 잠금·깨우기는 러너(xcodebuild)가 잠금 해제 상태에서만 뜨므로 그 사유로 갈린다. 러너를 띄워(수십 초) 홈에서 시작한다
        log('iOS 러너 준비(처음이면 xcodebuild 로 띄움)');
        await backend.dumpUi(deviceId);
        await backend.button(deviceId, 'home').catch(() => undefined);
        inUse.add(deviceId);
        lastLocked.set(deviceId, false);
        return { deviceId, label, platform: 'ios' };
      }
      // 화면이 꺼져 있거나 잠금화면이면 트리가 비어 모든 locator 가 실패한다. 깨우고(WAKEUP) 비보안 잠금을 넘기고(MENU, 위로 스와이프) 홈으로 간다.
      // 그래도 트리가 비면 보안 잠금(PIN·패턴)이라 프로그램으로 풀 수 없다 — 테스트를 돌려 엉뚱하게 실패시키지 않고 여기서 사유를 밝히고 멈춘다
      await backend.keys(deviceId, ['KEYCODE_WAKEUP', 'KEYCODE_MENU']).catch(() => undefined);
      // 잠금화면도 노드를 가지므로 트리가 비었는지로는 못 가른다. dumpsys 로 직접 본다(비보안 잠금은 위로 스와이프로 풀어 본다)
      let screen: ScreenState = (await backend.screenState?.(deviceId).catch(() => ({}))) ?? {};
      if (screen.locked) {
        await swipeUp(deviceId).catch(() => undefined); // 화면 아래→위(화면 크기에 맞춰)
        await new Promise((r) => setTimeout(r, 500));
        screen = (await backend.screenState?.(deviceId).catch(() => ({}))) ?? {};
        if (screen.locked) throw new Error('기기 화면이 잠겨 있음(보안 잠금은 프로그램으로 풀 수 없음). 기기 잠금을 해제하고 화면 꺼짐 시간을 늘린 뒤 다시 실행');
      }
      log(`화면: ${screen.awake === undefined ? '상태 모름' : screen.awake ? '켜짐' : '꺼짐'}, 잠금 ${screen.locked === undefined ? '모름' : screen.locked ? '있음' : '없음'}`);
      if (info.helper?.state === 'ready') {
        const treeFilled = async (): Promise<boolean> => {
          for (let i = 0; i < TREE_READY_POLLS; i++) {
            const root = await backend.dumpUi(deviceId).catch(() => undefined);
            if (root && (root.children?.length ?? 0) > 0) return true;
            await new Promise((r) => setTimeout(r, TREE_READY_MS));
          }
          return false;
        };
        if (!(await treeFilled())) log('헬퍼 트리가 비어 있음(창 이벤트 전). 계속 진행');
        await backend.keys(deviceId, ['KEYCODE_HOME']).catch(() => undefined); // 홈에서 시작(창 이벤트도 만든다)
      }
      // 여기까지 왔으면 잠금이 풀려 있다. 이제부터 cleanup 까지 인벤토리는 이 기기에 dumpsys 를 보내지 않는다
      inUse.add(deviceId);
      lastLocked.set(deviceId, false);
      if (needsWarmup.has(deviceId) && info.helper?.state === 'ready' && args.app) {
        // 막 설치·활성화된 접근성 서비스는 첫 앱 실행의 창 내용을 한동안(5초 넘게) 비어 있는 트리로 돌려준다(실기기 재설치 직후 반복 확인).
        // 테스트가 그 창을 만나지 않도록 대상 앱을 한 번 열어 트리가 찰 때까지 기다렸다가 닫는다
        log('헬퍼를 방금 켰으므로 대상 앱을 한 번 열어 트리를 예열함');
        await backend.launchApp(deviceId, args.app).catch(() => undefined);
        for (let i = 0; i < WARMUP_POLLS; i++) {
          const root = await backend.dumpUi(deviceId).catch(() => undefined);
          if (root && countNodes(root) >= WARMUP_MIN_NODES) break;
          await new Promise((r) => setTimeout(r, WARMUP_POLL_MS));
        }
        await backend.terminateApp(deviceId, args.app).catch(() => undefined);
        await backend.button(deviceId, 'home').catch(() => undefined);
        needsWarmup.delete(deviceId);
      }
      return { deviceId, label, platform: 'android' };
    },
    async cleanup(deviceId, appId) {
      if (appId) await backend.terminateApp(deviceId, appId).catch(() => undefined);
      await backend.button(deviceId, 'home').catch(() => undefined);
      inUse.delete(deviceId);
      // 백엔드는 닫지 않는다: 노드(데몬)가 소유하고 다음 run·인벤토리가 같이 쓴다
    },
    async engineFor(runArgs, log) {
      const prep = await node.prepare(runArgs, log);
      const { deviceId, label } = prep;
      const args = withPlatformApp(runArgs, prep.platform);
      const engine = createMobileEngine(rpcOverDispatcher(dispatcher), { deviceId, ...(args.app ? { appId: args.app } : {}) });
      return {
        engine, deviceId, deviceLabel: label, ...(args.app ? { app: args.app } : {}),
        dispose: async () => { await engine.session?.restart().catch(() => undefined); await node.cleanup(deviceId, args.app); },
      };
    },
    serveRpc() {
      rpcServer ??= serveHttp(dispatcher);
      return rpcServer.then((r) => ({ port: r.port, token: r.token }));
    },
    async close() {
      if (rpcServer) await (await rpcServer).close().catch(() => undefined);
      await android.close();
      await ios?.close();
    },
  };
  return node;
}

/** iPhone 실시간 화면 도구: SINCLAIR_IOS_SCREEN, 다음 설치본의 자산 폴더(런처가 환경변수를 주지 않아도 번들 옆 resources/), 다음 리포 빌드 */
export const iosScreenTool = (env: NodeJS.ProcessEnv = process.env): string => iosScreenBinary({ ...env, SINCLAIR_RESOURCES_DIR: resourcesDir() });

function openIos(log: (line: string) => void, args: Pick<RunArgs, 'iosSimulators' | 'device'>): DeviceBackend & { close(): Promise<void> } {
  const { launcher, xctestrun, expiresAt } = iosLauncherFromEnv(process.env, { log });
  if (xctestrun) {
    // 무료 팀 서명은 7일: 만료일을 알리고, 하루 안이면 경고(만료됐으면 실행기가 다시 빌드 안내로 실패한다)
    const left = expiresAt ? (expiresAt.getTime() - Date.now()) / 86_400_000 : undefined;
    log(`iOS 러너 빌드: ${xctestrun}${expiresAt ? ` (서명 만료 ${expiresAt.toISOString().slice(0, 16).replace('T', ' ')}Z, ${left! > 0 ? `${left!.toFixed(1)}일 남음` : '만료됨'})` : ''}`);
    if (left !== undefined && left < 1) log(`경고: iOS 러너 서명이 ${left > 0 ? '하루 안에 만료됨' : '만료됨'} — ${REBUILD_HINT}`);
  }
  const screenBinary = iosScreenTool();
  log(existsSync(screenBinary) ? `iPhone 실시간 화면 도구: ${screenBinary}` : `경고: iPhone 실시간 화면 도구가 없음(${screenBinary}) — iPhone 은 화면 사진으로만 보인다`);
  const apps = devicectlApps();
  // 시뮬레이터는 켰을 때만, 또는 --device 로 직접 고른 것만: 실기기로 확인할 Run 을 시뮬레이터가 받지 않게
  const simulators = args.iosSimulators === 'on' ? iosSimulatorsFromEnv(process.env, { log }) : args.device ? iosSimulatorsFromEnv(process.env, { log, only: args.device }) : undefined;
  return createIosBackend({ launcher, screenBinary, ...(simulators ? { simulators } : {}), appInstalled: apps.installed, installedApps: apps.list, locked: devicectlLocked(), crashes: devicectlCrashes(), onStep: (udid, text) => log(`iOS 러너(…${udid.slice(-4)}): ${text}`) });
}

/**
 * 이름 타깃(플랫폼 조건 없음)을 받을 기기의 플랫폼: --app(Android 앱)만 있으면 android, --ios-app 만 있으면 ios, 둘 다·둘 다 없으면 정하지 않는다.
 * 실기기에서 --app 만 준 노드가 이름 타깃 Run 을 함께 꽂힌 iPhone 으로 받아 "설치되지 않은 앱" 으로 막혔다(2026-11-28)
 */
export function namedPlatform(args: Pick<RunArgs, 'app' | 'iosApp'> & { engine?: RunArgs['engine'] }): 'android' | 'ios' | 'web' | undefined {
  if (args.engine === 'web') return 'web'; // 웹 노드의 이름 타깃은 브라우저 슬롯으로(--app 은 시작 URL)
  if (args.app && !args.iosApp) return 'android';
  if (args.iosApp && !args.app) return 'ios';
  return undefined;
}

/** run(run-once) 의 기기: --device, 없으면 앱 설정이 말하는 플랫폼의 첫 기기(그 플랫폼 기기가 없으면 undefined), 앱 설정이 플랫폼을 말하지 않으면 첫 기기 */
export function chooseDevice(devices: ReadonlyArray<{ id: string; platform: string }>, args: Pick<RunArgs, 'device' | 'app' | 'iosApp'>): string | undefined {
  if (args.device) return args.device;
  const plat = namedPlatform(args);
  // 앱 설정이 플랫폼을 말하면 그 플랫폼 기기만: 다른 플랫폼 기기에서는 앱이 없어 엉뚱한 사유로 실패한다(USB 재연결 중 Android 가 빠진 목록에서 iPhone 을 골랐다)
  return plat ? devices.find((d) => d.platform === plat)?.id : devices[0]?.id;
}

/** 그 기기 플랫폼의 세션 앱으로: iOS 기기는 iosApp(없으면 앱 없음), Android 기기는 app */
export function withPlatformApp(args: RunArgs, platform: 'android' | 'ios'): RunArgs {
  if (platform !== 'ios') return args;
  const { app: _android, ...rest } = args;
  return { ...rest, ...(args.iosApp ? { app: args.iosApp } : {}) };
}

export async function createEngine(args: RunArgs, log: (line: string) => void, overrides: EngineOverrides = {}): Promise<EngineHandle> {
  if (args.engine === 'fake') {
    const engine = new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
    // lease 받은 기기로 돈다고 보고한다(run.started.deviceId 가 lease 와 맞아야 Cycle 뷰에 경고가 없다)
    return { engine, dispose: () => engine.dispose(), deviceId: args.device ?? 'fake', deviceLabel: 'fake' };
  }
  if (args.engine === 'web') return webEngineHandle(args, log);
  const node = await openAndroidNode(args, log, overrides);
  try {
    const handle = await node.engineFor(args, log);
    return { ...handle, dispose: async () => { await handle.dispose(); await node.close(); } };
  } catch (err) {
    await node.close().catch(() => undefined);
    throw err;
  }
}
