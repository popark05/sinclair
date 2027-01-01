// Android DeviceBackend: adb 바이너리 없이 직접 USB(src/adb)로 기기를 찾고 상태를 판정한다.
// 상태 판정 패턴은 EverMock의 direct-adb-adapter를 따른다.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ActParams, ActResult, DeviceButton, HelperInfo, SemanticNode, SnapshotResult } from '@sinclair/protocol';
import { withoutHold } from '../backend.ts';
import type { DeviceBackend, ScreenState, DeviceInfo, DeviceStream, DeviceStreamOptions } from '../backend.ts';
import { createStreamFrameParser, type StreamFrame } from '@sinclair/protocol';
import { randomBytes } from 'node:crypto';
import { clearAndroidApp, setAndroidPermissions } from './app-state.ts';
import { readAndroidLogs } from './app-logs.ts';
import { HELPER_PACKAGE, HELPER_SERVICE, HELPER_VERSION, HelperHttpError, HelperSession, type HelperAction } from './helper-client.ts';
import { ADB_TRACE, adbTrace } from '../adb/trace.ts';
import { Dadb, type DadbListOptions } from '../adb/dadb.ts';
import { holdUsb, type UsbHold, type UsbHoldOptions } from './usb-hold.ts';
import { readSystemBars } from './system-bars.ts';
import { AdbAuthException, AdbConnectException, AdbConnectionClosedException, AdbNoAnswerException, AdbProtocolException, AdbTimeoutException, AdbUsbAccessException } from '../adb/errors.ts';
import type { UsbBackend } from '../adb/transport/usb-discovery.ts';
import { RpcError, RPC_ERRORS } from '../rpc.ts';

/** 첫 목록 응답에서 연결 판정을 기다리는 시간. 넘으면 연결하는 중(connecting)으로 표시한다. */
const FIRST_PROBE_WAIT_MS = 1_500;
/** "USB 디버깅 허용" 승인을 기다리는 시간(연결 시도 1회). 실패하면 다음 목록 갱신에서 다시 시도한다. */
const AUTH_TIMEOUT_MS = 15_000;
/** 이 시간 안의 listDevices 재호출은 USB를 다시 열거하지 않는다(디스패처의 기기 탐색이 호출마다 부른다). */
const LIST_CACHE_MS = 2_000;
/** 접근성 서비스를 켠 뒤 헬퍼 HTTP 서버가 뜨기까지 기다리는 상한. 실기기에서 보통 1~3초. */
const HELPER_START_TIMEOUT_MS = 8_000;
/** /ping 재시도 간격. 서비스 기동(1~3초)을 놓치지 않을 만큼 짧고 기기를 괴롭히지 않을 만큼 길다. */
const HELPER_POLL_MS = 250;
/** 온보딩이 실패한 뒤 같은 기기에 다시 시도하기까지의 간격. 영구 실패(저장소 부족 등)로 호출마다 8초씩 막히는 것을 막는다. */
const HELPER_RETRY_BACKOFF_MS = 10_000;
/** 재검사: 이 안에 성공한 헬퍼 요청이 있으면 ping 하지 않는다(데몬 상태 보고 20초 간격보다 짧게 — 놀고 있는 기기는 매 보고마다 확인된다) */
const HELPER_FRESH_MS = 15_000;
/** 재검사 ping 이 실패하면 이만큼 뒤 한 번 더 */
const HELPER_RECHECK_RETRY_MS = 500;
/** 막 설치한 직후에는 접근성 관리자가 아직 모르는 서비스를 enabled 목록에서 지워 버려 첫 `settings put` 이 무시된다(실기기 SM-N981N 에서 확인).
 *  1초 간격으로 몇 번 다시 쓴다. */
const ACTIVATE_RETRY_MS = 1_000;
const ACTIVATE_RETRIES = 5;
/** 리포 안에서 빌드한 헬퍼 APK(android-helper README 의 빌드 절차). 개발 전용 — 설치본은 helperApkPath 를 넘긴다.
 *  번들에서는 이 상대 경로가 존재하지 않는 곳을 가리켜 자연히 "APK 없음" 이 된다(앱 빌드 설정을 알 필요 없음) */
function devHelperApk(): string | undefined {
  try { return fileURLToPath(new URL('../../android-helper/app/build/outputs/apk/debug/app-debug.apk', import.meta.url)); } catch { return undefined; }
}

/** `device.io.button` 이름 → Android 키코드 */
const BUTTON_KEYCODES: Record<DeviceButton, string> = {
  home: 'KEYCODE_HOME',
  back: 'KEYCODE_BACK',
  power: 'KEYCODE_POWER',
  volume_up: 'KEYCODE_VOLUME_UP',
  volume_down: 'KEYCODE_VOLUME_DOWN',
};

/** `input keyevent` 에 넘길 수 있는 키 이름: KEYCODE_* 상수 또는 숫자 키코드 */
const KEY_NAME = /^(KEYCODE_[A-Z0-9_]+|\d{1,4})$/;

/** `dumpsys power`/`dumpsys window` 출력에서 화면 상태를 읽는다. 못 읽으면 필드를 비운다(기기·버전마다 문구가 다를 수 있다) */
export function parseScreenState(power: string, window: string): ScreenState {
  const wake = /mWakefulness=(\w+)/.exec(power)?.[1];
  const lock = /mDreamingLockscreen=(true|false)/.exec(window)?.[1] ?? /isStatusBarKeyguard=(true|false)/.exec(window)?.[1];
  return { ...(wake ? { awake: wake === 'Awake' } : {}), ...(lock ? { locked: lock === 'true' } : {}) };
}

/** dumpsys 의 resumed 액티비티(`topResumedActivity=`/`mResumedActivity:`) 또는 포커스 창(`mCurrentFocus=`) 줄에서 패키지를 읽는다. 못 읽으면 undefined */
export function parseForegroundApp(out: string): string | undefined {
  return /\bu\d+\s+([A-Za-z][\w.]*)\//.exec(out)?.[1];
}

/** 셸 인자 하나를 작은따옴표로 감싼다. */
/** 권한 요청 창을 띄우는 시스템 앱(옛 버전은 packageinstaller) */
const PERMISSION_UI = /\.(permissioncontroller|packageinstaller)$/;

function shellQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** 열자마자 끊긴 연결을 다시 열기까지(ms) */
const RECONNECT_DELAY_MS = 300;
/** 폰이 USB 를 스스로 다시 붙이는 동안은 더 자주 본다: 늦으면 이 머신의 adb server 가 먼저 잡는다(실기에서 다시 나타난 뒤 0.3초 안) */
const RETURN_POLL_MS = 50;
/** USB 목록에서 사라진 기기가 다시 나타나기를 기다리는 상한(ms) */
const RETURN_WAIT_MS = 3_000;
/** 첫 인사에 답하지 않는 기기에 다시 말을 거는 횟수 */
const NO_ANSWER_RETRIES = 2;

export interface AndroidBackendOptions {
  /** Dadb 옵션(테스트에서 가짜 키/타임아웃을 줄 때). */
  dadb?: DadbListOptions;
  /** USB 백엔드(테스트용). */
  usbBackend?: UsbBackend;
  /** EverMock 과 USB 를 다투지 않는 약속(usb-hold.ts). 기본은 진짜 USB 일 때 켬 */
  usbHold?: UsbHoldOptions | false;
  /** 목록 캐시 유효 시간(ms). 기본 2초. */
  listCacheMs?: number;
  /** 첫 목록 응답에서 연결 판정을 기다리는 시간(ms). */
  probeWaitMs?: number;
  /** 기기에 설치할 헬퍼 APK 경로. 기본은 리포 안 디버그 빌드. */
  helperApkPath?: string;
  /** 온보딩 실패 뒤 재시도 간격(ms). 기본 10초. */
  helperRetryBackoffMs?: number;
  /** 이 안에 성공한 헬퍼 요청이 있으면 재검사 ping 을 생략(ms). 기본 15초. 0 이면 늘 확인 */
  helperFreshMs?: number;
  /** 접근성 활성화 재시도(기본 5회, 1초 간격). 테스트에서 줄인다. */
  helperActivate?: { retries?: number; intervalMs?: number };
  /** 실시간 화면이 이만큼 조용하면 연결이 살아 있는지 물어본다(ms). 기본 10초. 테스트에서 줄인다 */
  streamQuietMs?: number;
  /** 온보딩 단계 알림(설치·활성화 시도·준비). 에이전트가 로그·증거로 남긴다. */
  onHelperStep?: (deviceId: string, step: string) => void;
  /** 진단용: 헬퍼가 준비돼 있어도 입력을 `adb shell input` 경로로 보낸다(두 경로 비교·헬퍼 없는 상황 재현). */
  preferShellInput?: boolean;
  /** 입력 한 건이 어느 경로로 갔는지 알린다(로그·테스트). */
  onInput?: (event: InputRouteEvent) => void;
}

/** 입력이 실제로 탄 경로. shell 이면 fallback 에 헬퍼를 못 쓴 이유가 있다. */
export interface InputRouteEvent {
  deviceId: string;
  action: 'tap' | 'longPress' | 'swipe' | 'text';
  route: 'helper' | 'shell';
  /** refused: 헬퍼가 거부(제스처 취소, 포커스 없음) / unavailable: 헬퍼 미준비·호출 실패 / preferred: preferShellInput 옵션 */
  fallback?: { kind: 'refused' | 'unavailable' | 'preferred'; detail: string };
  /** shell 경로마저 실패했을 때 그 오류 메시지. 호출자에게는 두 이유를 합친 오류가 던져진다 */
  failed?: string;
}

/** 발견한 기기 하나의 연결과 판정 상태. */
interface TrackedDevice {
  dadb: Dadb;
  state: DeviceInfo['state'];
  detail?: string | undefined;
  model?: string | undefined;
  osVersion?: string | undefined;
  probe?: Promise<void> | undefined;
  /** USB 목록에서 잠깐 사라진 기기를 기다리는 중: 그동안은 목록에서 빼지 않는다 */
  awaited?: boolean;
  helper?: HelperInfo | undefined;
  session?: HelperSession | undefined;
  /** 진행 중인 온보딩(중복 실행 방지: probe 와 dumpUi 가 동시에 부를 수 있다). */
  onboarding?: Promise<void> | undefined;
  /** 마지막 온보딩 실패 시각(백오프 기준). */
  helperFailedAt?: number | undefined;
}

export interface AndroidBackend extends DeviceBackend {
  /** 목록 캐시를 버려 다음 listDevices 가 USB 를 다시 열거하게 한다. */
  invalidate(): void;
  /** 연결을 모두 닫고 끝낸다. 그 뒤로는 하던 일도 새 요청도 기기를 다시 열지 않는다. */
  close(): Promise<void>;
  /** 진단용 shell(출력 문자열) */
  shell(deviceId: string, command: string): Promise<string>;
  stream(deviceId: string, opts?: DeviceStreamOptions): Promise<DeviceStream>;
  /**
   * 기기의 127.0.0.1:<devicePort> 를 이 PC 의 127.0.0.1:<hostPort> 로 잇는다(adb reverse). 기본은 같은 번호.
   * 규칙은 이 연결에 묶여 있어 USB 를 놓으면 사라진다 — 그래서 프록시(EverMock)가 아니라 기기를 쥔 쪽이 연다. 재연결하면 다시 깔린다
   */
  openTunnel(deviceId: string, hostPort: number, devicePort?: number): Promise<DeviceTunnel>;
}
export interface DeviceTunnel { readonly devicePort: number; close(): Promise<void> }

export function createAndroidBackend(options: AndroidBackendOptions = {}): AndroidBackend {
  const entries = new Map<string, TrackedDevice>();
  const dadbOptions: DadbListOptions = {
    authTimeoutMs: AUTH_TIMEOUT_MS, ...options.dadb,
    onApprovalRequested: (serial) => { const entry = entries.get(serial); if (entry?.probe) needsApproval(entry); },
  };
  const usbBackendOption = options.usbBackend ? { usbBackend: options.usbBackend } : {};
  const listCacheMs = options.listCacheMs ?? LIST_CACHE_MS;
  const probeWaitMs = options.probeWaitMs ?? FIRST_PROBE_WAIT_MS;
  const helperRetryBackoffMs = options.helperRetryBackoffMs ?? HELPER_RETRY_BACKOFF_MS;
  const helperFreshMs = options.helperFreshMs ?? HELPER_FRESH_MS;
  let lastList: { at: number; devices: DeviceInfo[] } | undefined;
  /** 진행 중인 USB 열거(동시 listDevices/dumpUi 가 열거를 겹치지 않게). */
  let refreshing: Promise<DeviceInfo[]> | undefined;
  let closed = false;
  const closedError = (): Error => new Error('기기 연결을 닫았음');

  function needsApproval(entry: TrackedDevice): void {
    entry.state = 'unauthorized';
    entry.detail = '기기 화면에서 "USB 디버깅 허용"을 승인하세요.';
  }

  function classify(entry: TrackedDevice, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof AdbAuthException) needsApproval(entry);
    else {
      entry.state = 'offline';
      entry.detail = error instanceof AdbUsbAccessException ? message : `연결 실패: ${message}`;
    }
  }

  async function readProps(entry: TrackedDevice): Promise<void> {
    if (entry.model !== undefined) return;
    const prop = async (key: string) => (await entry.dadb.shell(`getprop ${key}`)).output.trim();
    entry.model = await prop('ro.product.model');
    entry.osVersion = await prop('ro.build.version.release');
  }

  /**
   * 연결하되, 다시 하면 되는 실패는 여기서 다시 한다. 승인 대기·점유와 핸드셰이크 도중의 시간 초과는 다시 하지 않는다.
   * - 열자마자 끊김: 새 프로세스의 첫 연결이 그런 기기가 있다(SM-F956N, macOS kIOReturnNotResponding). 한 번 다시 열면 된다
   * - 어긋난 메시지: 앞 세션의 조각이 뒤늦게 온 것이다. 한 번 다시 열면 된다
   * - 첫 인사에 답이 없음: AdbNoAnswerException 참고. 다시 말을 걸면 폰이 약 1초 뒤 USB 를 끊었다가 다시 붙인다(실기 SM-F936N)
   */
  async function connectEntry(entry: TrackedDevice): Promise<void> {
    let cuts = 1, silences = NO_ANSWER_RETRIES, delayMs = RECONNECT_DELAY_MS, goneAt: number | undefined;
    try {
      for (;;) {
        try { await entry.dadb.connect(); return; } catch (e) {
          // USB 목록에 없다(그 오류에는 cause 가 없다). 처음부터 없던 기기는 기다리지 않는다
          const absent = e instanceof AdbConnectException && !(e instanceof AdbUsbAccessException) && e.cause === undefined;
          if (e instanceof AdbNoAnswerException) {
            if (silences-- <= 0) throw e;
            cuts = 1; // 이어서 한 번 끊기는 것이 정상이다
            delayMs = RETURN_POLL_MS;
          } else if (absent && entry.awaited) {
            goneAt ??= Date.now();
            if (Date.now() - goneAt >= RETURN_WAIT_MS) throw e;
            delayMs = RETURN_POLL_MS;
          } else if ((e as Error).cause instanceof AdbConnectionClosedException || e instanceof AdbProtocolException) { // 끊김은 핸드셰이크 실패로 감싸여 온다
            if (cuts-- <= 0) throw e;
            goneAt = undefined;
          } else throw e;
          entry.awaited = true;
          await new Promise((r) => setTimeout(r, delayMs));
          if (entries.get(entry.dadb.serial) !== entry) throw e; // 그 사이 목록에서 빠졌거나 백엔드가 닫혔다
        }
      }
    } finally { entry.awaited = false; }
  }

  /** 연결 시도를 시작한다(이미 진행 중이면 그 시도를 반환). */
  function probe(entry: TrackedDevice): Promise<void> {
    if (!entry.probe) {
      // 이미 실패한 기기는 목록을 읽을 때마다 다시 해 본다: 그동안 까닭을 지우지 않는다
      if (entry.state !== 'offline') { entry.state = 'connecting'; entry.detail = '기기에 연결하는 중'; }
      entry.probe = connectEntry(entry)
        .then(() => readProps(entry))
        .then(() => {
          entry.state = 'device';
          entry.detail = undefined;
        })
        // 연결 판정 직후 헬퍼 온보딩. 실패는 helper 상태로 드러내고 연결 상태에는 영향을 주지 않는다.
        .then(() => ensureHelper(entry))
        .catch((e) => classify(entry, e))
        .finally(() => {
          entry.probe = undefined;
        });
    }
    return entry.probe;
  }

  function entryFor(serial: string, dadb?: Dadb): TrackedDevice {
    let entry = entries.get(serial);
    if (!entry) {
      const emulator = /^emulator-(\d+)$/.exec(serial);
      const created =
        dadb ??
        (emulator
          ? Dadb.fromEmulator(Number(emulator[1]) + 1, dadbOptions)
          : Dadb.fromUsb(serial, { ...dadbOptions, ...usbBackendOption }));
      // 허용이 필요한지는 기기가 말해 주기 전에는 모른다. 헬퍼는 온보딩 전이므로 pending.
      entry = { dadb: created, state: 'connecting', helper: { state: 'pending' } };
      entries.set(serial, entry);
    }
    return entry;
  }

  function toInfo(id: string, entry: TrackedDevice): DeviceInfo {
    return {
      id,
      platform: 'android',
      model: entry.model ?? '',
      osVersion: entry.osVersion ?? '',
      state: entry.state,
      ...(entry.detail === undefined ? {} : { stateDetail: entry.detail }),
      ...(entry.helper === undefined ? {} : { helper: entry.helper }),
    };
  }

  function refresh(): Promise<DeviceInfo[]> {
    refreshing ??= refreshNow().finally(() => { refreshing = undefined; });
    return refreshing;
  }

  const holdOptions = options.usbHold ?? (options.usbBackend ? false : {});
  let hold: UsbHold | undefined;
  let heldSerials = '';
  async function refreshNow(): Promise<DeviceInfo[]> {
    if (closed) throw closedError();
    if (holdOptions && !hold) hold = await holdUsb(holdOptions); // 열거보다 먼저. 실패하면 다음 목록에서 다시 한다
    const found = closed ? [] : await Dadb.list({ ...dadbOptions, ...usbBackendOption });
    if (closed) { hold?.release(); hold = undefined; throw closedError(); } // 열거하는 사이에 닫았다
    const serials = new Set(found.map((d) => d.serial));
    if (hold && [...serials].join() !== heldSerials) { heldSerials = [...serials].join(); hold.setDevices([...serials]); }
    for (const [serial, entry] of entries) {
      if (!serials.has(serial) && !entry.awaited) {
        entries.delete(serial);
        void entry.session?.close();
        void entry.dadb.dispose();
      }
    }
    for (const dadb of found) {
      if (entries.has(dadb.serial)) void dadb.dispose(); // 이미 추적 중이면 새로 만든 핸들은 버린다
      else entryFor(dadb.serial, dadb);
    }

    const pending: Promise<void>[] = [];
    for (const entry of entries.values()) {
      if (entry.dadb.connectionKind) {
        entry.state = 'device';
        entry.detail = undefined;
      } else {
        pending.push(probe(entry));
      }
    }
    // 빠르게 끝나는 연결(이미 승인된 기기)은 이번 응답에 반영하고, 승인 대기는 기다리지 않는다.
    // 대기 타이머는 경쟁이 끝나면 지운다: 데몬은 승인 대기를 60초로 주는데, 프로브가 먼저 끝나도 타이머가 남아 프로세스가 '데몬 종료' 뒤에도 최대 60초 살아 있었다
    let waitTimer: NodeJS.Timeout | undefined;
    try { await Promise.race([Promise.allSettled(pending), new Promise((r) => { waitTimer = setTimeout(r, probeWaitMs); })]); }
    finally { clearTimeout(waitTimer); }

    // 준비 안 된 헬퍼(잠긴 채 연결돼 서버가 못 떴다 등)는 목록만 읽혀도 다시 온보딩한다(백오프 안이면 건너뜀).
    // Fleet 은 준비 안 된 기기를 후보에서 빼 기기 호출이 오지 않으므로, 여기서 안 하면 잠금을 풀어도 영영 돌아오지 않는다. 기다리지 않는다
    for (const entry of entries.values()) {
      if (entry.state === 'device' && entry.helper && entry.helper.state !== 'ready' && !entry.onboarding && !entry.probe) void ensureHelper(entry);
    }
    const devices = [...entries.entries()].map(([id, entry]) => toInfo(id, entry));
    lastList = { at: Date.now(), devices };
    return devices;
  }

  /** 온보딩을 한 기기당 하나만 돌린다. 진행 중이면 그 결과를 기다리고, 방금 실패했으면 백오프 동안 다시 돌리지 않는다. */
  function ensureHelper(entry: TrackedDevice): Promise<void> {
    if (!entry.onboarding && entry.helperFailedAt !== undefined && Date.now() - entry.helperFailedAt < helperRetryBackoffMs) {
      return Promise.resolve();
    }
    entry.onboarding ??= onboardHelper(entry)
      .then(() => { entry.helperFailedAt = entry.helper?.state === 'ready' ? undefined : Date.now(); })
      .finally(() => { entry.onboarding = undefined; });
    return entry.onboarding;
  }

  /** ready 로 기록된 헬퍼가 지금도 응답하는지 가볍게 확인하고, 아니면 온보딩으로 상태를 갱신한다(device.info 가 stale 하지 않도록). */
  async function recheckHelper(entry: TrackedDevice): Promise<void> {
    if (entry.helper?.state !== 'ready' || !entry.session) return;
    // 방금 응답한 헬퍼는 살아 있다: 다른 요청(Studio 스냅샷 등)으로 바쁜 헬퍼를 ping 으로 더 두드리지 않는다
    if (Date.now() - entry.session.lastOkAt < helperFreshMs) return;
    const session = entry.session;
    try {
      await session.ping();
    } catch {
      // 한 번의 실패(바쁨·일시 지연)로 죽었다고 보지 않는다: 잠깐 뒤 한 번 더 — 그래도 안 되면 온보딩으로 상태를 갱신
      await new Promise((r) => setTimeout(r, HELPER_RECHECK_RETRY_MS));
      try { await session.ping(); return; } catch { /* 아래에서 온보딩 */ }
      entry.helper = { state: 'pending' };
      await ensureHelper(entry);
    }
  }

  /**
   * 헬퍼 온보딩: 설치 → 접근성 서비스 활성화(--user 0) → 포워드 → 토큰 → /ping. 결과는 entry.helper 에 남는다.
   * 어느 단계가 실패해도 던지지 않고 상태(not-installed/disabled/unreachable)로 기록한다. ensureHelper 를 통해서만 부른다.
   */
  async function onboardHelper(entry: TrackedDevice): Promise<void> {
    const sh = async (command: string) => (await entry.dadb.shell(command)).output;
    const fail = (state: HelperInfo['state'], detail: string) => { entry.helper = { state, detail }; };
    const step = (text: string) => options.onHelperStep?.(entry.dadb.serial, text);
    const retries = options.helperActivate?.retries ?? ACTIVATE_RETRIES;
    const intervalMs = options.helperActivate?.intervalMs ?? ACTIVATE_RETRY_MS;
    try {
      if (!(await sh(`pm path ${shellQuote(HELPER_PACKAGE)}`)).includes('package:')) {
        const apk = options.helperApkPath ?? devHelperApk();
        if (!apk || !existsSync(apk)) return fail('not-installed', `헬퍼 APK 가 없음: ${apk ?? '(경로 없음)'} (android-helper 를 빌드하거나 helperApkPath 를 지정)`);
        step(`헬퍼 설치 중: ${apk}`);
        const installed = await entry.dadb.install(apk, '-r');
        if (!installed.success) return fail('not-installed', `헬퍼 설치 실패: ${installed.reason}`);
        step('헬퍼 설치됨');
      } else {
        // 다른 버전이면 이 빌드의 APK 로 바꿔 깐다(live-stream 01 — 옛 헬퍼에는 StreamServer 가 없다). 버전을 모르면(줄이 없음) 그대로
        const installedVersion = /versionName=(\S+)/.exec(await sh(`dumpsys package ${shellQuote(HELPER_PACKAGE)} | grep -m1 versionName`).catch(() => ''))?.[1];
        const apk = options.helperApkPath ?? devHelperApk();
        if (installedVersion && installedVersion !== HELPER_VERSION && apk && existsSync(apk)) {
          step(`헬퍼 갱신 중: ${installedVersion} → ${HELPER_VERSION}`);
          const installed = await entry.dadb.install(apk, '-r');
          if (!installed.success) return fail('not-installed', `헬퍼 갱신 실패: ${installed.reason}`);
          step('헬퍼 설치됨');
        } else step('헬퍼 이미 설치됨');
      }

      // 배터리 최적화에서 뺀다: Samsung(Freecess)은 백그라운드 앱을 몇 초 만에 얼리고, 언 헬퍼에 연결하려는 adbd 가 멈춰 기기의 모든 adb 가 막힌다. 안 되는 기기에서는 그대로 간다
      await sh(`cmd deviceidle whitelist +${HELPER_PACKAGE}`).catch(() => '');

      // Secure Folder 가 있는 Samsung 은 --user 0 이 없으면 다른 사용자에 쓰여 서비스가 켜지지 않는다.
      let activated = false;
      for (let attempt = 0; attempt < retries && !activated; attempt++) {
        if (attempt > 0) { step(`접근성 활성화 재시도 ${attempt}/${retries - 1}`); await new Promise((r) => setTimeout(r, intervalMs)); }
        const current = (await sh('settings get --user 0 secure enabled_accessibility_services')).trim();
        if (!current.includes(HELPER_SERVICE)) {
          const list = current && current !== 'null' ? `${current}:${HELPER_SERVICE}` : HELPER_SERVICE;
          await sh(`settings put --user 0 secure enabled_accessibility_services ${shellQuote(list)}`);
        }
        await sh('settings put --user 0 secure accessibility_enabled 1');
        activated = (await sh('settings get --user 0 secure enabled_accessibility_services')).includes(HELPER_SERVICE);
      }
      if (!activated) {
        return fail('disabled', '접근성 서비스 활성화 설정이 적용되지 않음(settings put --user 0 거부). 기기의 접근성 설정에서 Sinclair Helper 를 켜세요');
      }
      step('접근성 서비스 활성화됨');

      entry.session ??= await HelperSession.open(entry.dadb);
      await entry.session.sendToken();

      const deadline = Date.now() + HELPER_START_TIMEOUT_MS;
      let last: unknown;
      let tokenResent = false;
      for (;;) {
        try {
          const ping = await entry.session.ping();
          entry.helper = { state: 'ready', version: ping.version };
          step(`헬퍼 준비됨 v${ping.version}`);
          return;
        } catch (e) {
          last = e;
          // 서버는 떠 있다(HTTP 응답). 401 이면 토큰이 사라진 것일 수 있어 한 번 다시 보내고, 그래도 401 이면 기다릴 이유가 없다.
          // 그 밖의 HTTP 오류는 기동 중 일시 오류일 수 있어 기한까지 다시 묻는다.
          if (e instanceof HelperHttpError && e.status === 401) {
            if (tokenResent) break;
            tokenResent = true;
            await entry.session.sendToken();
          }
          if (Date.now() >= deadline) break;
          await new Promise((r) => setTimeout(r, HELPER_POLL_MS));
        }
      }
      if (last instanceof HelperHttpError) return fail('unreachable', `헬퍼가 응답했지만 요청을 거부함(HTTP ${last.status}): ${last.body}`);
      return fail('disabled', `접근성 서비스가 켜졌지만 헬퍼 서버가 뜨지 않음: ${last instanceof Error ? last.message : String(last)}`);
    } catch (e) {
      return fail('unreachable', `헬퍼 온보딩 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** 추적 중인 기기를 돌려준다. 모르는 id 면 한 번 열거한다(디스패처의 find 가 먼저 listDevices 를 부르지만 직접 호출도 지원). */
  async function tracked(deviceId: string): Promise<TrackedDevice> {
    let entry = entries.get(deviceId);
    if (!entry) {
      await refresh();
      entry = entries.get(deviceId);
    }
    if (!entry) throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${deviceId}`);
    return entry;
  }

  /**
   * 헬퍼가 준비된 세션으로 요청을 보낸다. 실패하면 온보딩을 다시 돌려 상태를 갱신하고 한 번 더 시도한다(서비스 꺼짐·토큰 소실 복구).
   * fallback 을 주면 헬퍼 경로가 안 될 때 던지는 대신 그것을 쓴다(screencap 등 대체 경로가 있는 호출용).
   */
  async function withHelper<T>(deviceId: string, call: (session: HelperSession) => Promise<T>, fallback?: () => Promise<T>): Promise<T> {
    const entry = await tracked(deviceId);
    await entry.probe; // 연결 판정(과 그에 딸린 온보딩)이 진행 중이면 끝날 때까지
    if (entry.helper?.state !== 'ready' && !fallback) await ensureHelper(entry);
    let firstError: unknown;
    if (entry.helper?.state === 'ready' && entry.session) {
      try {
        return await call(entry.session);
      } catch (e) {
        firstError = e;
        if (fallback) return fallback();
        // 헬퍼가 ping 에 답하면 살아 있다(바쁘거나 그 요청만 실패): 온보딩 없이 같은 세션으로 한 번 더. 온보딩은 기기에 셸 명령을 여럿 보내 경합을 키운다
        const session = entry.session;
        const alive = await session.ping().then(() => true, () => false);
        if (alive) return call(session);
        await ensureHelper(entry);
        if (entry.helper?.state === 'ready' && entry.session) return call(entry.session);
      }
    }
    if (fallback) return fallback();
    const cause = firstError instanceof Error ? ` (첫 시도: ${firstError.message})` : '';
    throw new RpcError(RPC_ERRORS.helperUnavailable, `헬퍼 사용 불가(${entry.helper?.state}): ${entry.helper?.detail ?? ''}${cause}`);
  }

  const dumpUi = (deviceId: string): Promise<SemanticNode> => withHelper(deviceId, (s) => s.dump());

  /** 같은 순간의 스크린샷+트리. 헬퍼가 스크린샷을 못 주면(Android 11 미만, 간격 제한) screencap 으로 따로 찍고 atomic:false. */
  async function snapshot(deviceId: string): Promise<SnapshotResult> {
    const capturedAt = new Date().toISOString();
    const r = await withHelper(deviceId, (s) => s.snapshot());
    if (r.screenshot && r.atomic) return { screenshot: r.screenshot, root: r.root, atomic: true, capturedAt };
    const png = await runBinary(deviceId, 'screencap -p');
    return {
      screenshot: { format: 'png', base64: Buffer.from(png).toString('base64') },
      root: r.root,
      atomic: false,
      capturedAt,
      detail: r.detail ?? '헬퍼가 스크린샷 없이 응답함',
    };
  }

  /** 헬퍼가 준비돼 있으면 헬퍼 경로(원자 캡처의 스크린샷)를 쓰고, 아니면 screencap. 헬퍼 상태 갱신은 다음 info/dump 에서. */
  function screenshot(deviceId: string): Promise<Uint8Array> {
    const screencap = () => runBinary(deviceId, 'screencap -p');
    return withHelper(deviceId, async (s) => {
      const r = await s.snapshot();
      return r.screenshot ? Buffer.from(r.screenshot.base64, 'base64') : screencap();
    }, screencap);
  }

  const notImplemented = (name: string) => async (..._args: unknown[]): Promise<never> => {
    throw new Error(`AndroidBackend.${name} 은 아직 구현되지 않았습니다`);
  };

  function dadbFor(deviceId: string): Dadb {
    const entry = entries.get(deviceId);
    if (!entry) throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${deviceId}`);
    return entry.dadb;
  }

  /** 오류 문구에 실을 명령. input text 는 입력한 글자(비밀번호일 수 있다)를 싣지 않는다 */
  const shownCommand = (command: string): string => (command.startsWith('input text ') ? 'input text <입력값>' : command);

  /** 셸 명령을 실행하고 종료 코드가 0이 아니면 출력을 담아 던진다. */
  async function run(deviceId: string, command: string): Promise<string> {
    const r = await dadbFor(deviceId).shell(command);
    if (r.exitCode !== 0) throw new Error(`셸 명령 실패(exit ${r.exitCode}): ${shownCommand(command)}\n${r.allOutput.trim()}`);
    return r.allOutput;
  }

  const foreground = async (id: string): Promise<string | undefined> => {
    const sh = async (cmd: string) => (await dadbFor(id).shell(cmd)).output;
    return parseForegroundApp(await sh('dumpsys activity activities | grep -m1 -E "topResumedActivity=|mResumedActivity:"')) ?? parseForegroundApp(await sh('dumpsys window | grep -m1 mCurrentFocus='));
  };
  /** 이 폰의 기본 홈 화면 앱(패키지). 정하지 않았으면 undefined */
  const homeApp = async (id: string): Promise<string | undefined> =>
    /^([\w.]+)\/\S+\s*$/m.exec(await run(id, 'cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME'))?.[1];
  const keyboardShown = async (id: string): Promise<boolean | undefined> => {
    const m = /\bmInputShown=(true|false)\b/.exec(await run(id, 'dumpsys input_method'));
    return m ? m[1] === 'true' : undefined;
  };
  const runVoid = (deviceId: string, command: string) => run(deviceId, command).then(() => undefined);
  const stopApp = async (id: string, appId: string): Promise<void> => {
    await runVoid(id, `am force-stop ${shellQuote(appId)}`);
    // 앱이 띄운 권한 요청 창은 다른 앱(권한 관리자)의 화면이라 남아서, 다시 띄운 앱을 덮는다(실기 Android 17)
    const front = await foreground(id).catch(() => undefined);
    if (front && PERMISSION_UI.test(front)) await runVoid(id, `am force-stop ${shellQuote(front)}`);
  };
  const input = (deviceId: string, args: string) => runVoid(deviceId, `input ${args}`);

  function reportInput(event: InputRouteEvent): void {
    if (ADB_TRACE) adbTrace(`input ${event.deviceId} ${event.action} via ${event.route}${event.fallback ? ` (${event.fallback.kind}: ${event.fallback.detail})` : ''}`);
    options.onInput?.(event);
  }

  /**
   * 입력 경로 선택(ADR 0003): 헬퍼가 ready 면 접근성 제스처/setText, 아니면 `adb shell input`. 헬퍼가 거부하면(제스처 취소,
   * 포커스 없음 등) 같은 호출을 shell 로 한 번 재시도한다. shell 경로가 불가한 입력(비ASCII 텍스트)은 shellFallback 이 던진다.
   * 전제: 같은 기기의 입력은 겹치지 않는다. JSON-RPC 를 거치면 디스패처가 기기별로 직렬화한다. 백엔드를 직접 쓰는 호출자는
   * 스스로 직렬화해야 한다(진행 중인 제스처가 있으면 dispatchGesture 가 거부해 shell 로 떨어진다).
   * 지연: 헬퍼 호출이 timeout(5초) 으로 실패하면 shell 재시도까지 그만큼 더 걸린다. 그 사실은 fallback 으로만 드러난다.
   */
  async function routedInput(deviceId: string, action: InputRouteEvent['action'], helperBody: HelperAction, shellFallback: () => Promise<void>): Promise<void> {
    const entry = await tracked(deviceId);
    await entry.probe;
    let fallback: NonNullable<InputRouteEvent['fallback']>;
    if (options.preferShellInput) {
      fallback = { kind: 'preferred', detail: 'preferShellInput 옵션' };
    } else if (entry.helper?.state === 'ready' && entry.session) {
      try {
        await entry.session.action(helperBody);
        reportInput({ deviceId, action, route: 'helper' });
        return;
      } catch (e) {
        // 423: 다른 앱의 떠 있는 창이 그 점을 덮고 있다. shell 로 눌러도 그 창이 받으므로 대체하지 않는다
        if (e instanceof HelperHttpError && e.status === 423) throw new RpcError(RPC_ERRORS.invalidParams, `누를 자리를 ${e.detail}. 누르지 않았다`);
        fallback = e instanceof HelperHttpError && e.status === 409
          ? { kind: 'refused', detail: e.detail }
          : { kind: 'unavailable', detail: `헬퍼 호출 실패: ${e instanceof Error ? e.message : String(e)}` };
      }
    } else {
      fallback = { kind: 'unavailable', detail: `헬퍼 ${entry.helper?.state ?? 'none'}${entry.helper?.detail ? `: ${entry.helper.detail}` : ''}` };
    }
    try {
      await shellFallback();
    } catch (e) {
      // 두 경로 모두 실패: 헬퍼를 왜 못 썼는지가 없으면 "헬퍼가 필요합니다" 류 메시지가 오해를 부른다. 두 이유를 함께 던진다.
      const message = e instanceof Error ? e.message : String(e);
      reportInput({ deviceId, action, route: 'shell', fallback, failed: message });
      const combined = `${message} (헬퍼 경로 불가: ${fallback.detail})`;
      throw e instanceof RpcError ? new RpcError(e.code, combined, e.data) : new Error(combined);
    }
    reportInput({ deviceId, action, route: 'shell', fallback });
  }

  /**
   * 조작하고 화면이 잠잠해진 뒤의 화면(헬퍼 /act). 실패해도 다시 보내지 않는다: 눌렸는데 답만 못 받았을 수 있다.
   * 거부(409: 제스처를 받지 않음)는 refused 로 알려 부르는 쪽이 shell 대체가 있는 보통 길로 하게 하고, 덮은 창(423)은 tap 과 같이 거부한다.
   */
  async function act(deviceId: string, params: Omit<ActParams, 'deviceId'>): Promise<ActResult> {
    const entry = await tracked(deviceId);
    await entry.probe;
    if (entry.helper?.state !== 'ready') await ensureHelper(entry);
    if (entry.helper?.state !== 'ready' || !entry.session) throw new RpcError(RPC_ERRORS.helperUnavailable, `헬퍼 사용 불가(${entry.helper?.state}): ${entry.helper?.detail ?? ''}`);
    try { return await entry.session.act(params); } catch (e) {
      if (!(e instanceof HelperHttpError)) throw e;
      if (e.status === 404 || e.status === 405) throw new RpcError(RPC_ERRORS.methodNotFound, '설치된 헬퍼가 /act 를 모름(옛 버전)');
      if (e.status === 423) throw new RpcError(RPC_ERRORS.invalidParams, `누를 자리를 ${e.detail}. 누르지 않았다`);
      if (e.status === 409) return { outcome: 'refused', detail: e.detail };
      throw e;
    }
  }
  async function capture(deviceId: string, id: number): Promise<Uint8Array | undefined> {
    const session = entries.get(deviceId)?.session;
    if (!session) return undefined;
    try { return Buffer.from((await session.capture(id)).base64, 'base64'); } catch (e) {
      if (e instanceof HelperHttpError && e.status === 404) return undefined; // 밀려난 그림
      throw e;
    }
  }

  /** am/monkey 는 실패해도 종료 코드 0 으로 "Error: ..." 만 출력하는 경우가 있어 출력으로도 판정한다. */
  async function runActivityManager(deviceId: string, command: string): Promise<void> {
    // 종료 코드보다 출력을 먼저 본다: 같은 오류에 옛 Android 는 0, Android 17 은 1 로 끝난다
    const r = await dadbFor(deviceId).shell(command);
    const error = /^(Error:.*|\*\* No activities found.*)$/m.exec(r.allOutput);
    if (!error) {
      if (r.exitCode !== 0) throw new Error(`셸 명령 실패(exit ${r.exitCode}): ${command}\n${r.allOutput.trim()}`);
      return;
    }
    // 열 앱이 없는 URL: 기기 고장이 아니라 이 기기에서 할 수 없는 요청
    if (/unable to resolve Intent/i.test(error[0])) throw new RpcError(RPC_ERRORS.invalidParams, `이 URL 을 열 앱이 없음: ${error[0]}`);
    throw new Error(`앱 실행 실패: ${error[0]}`);
  }

  /** 바이너리 출력을 내는 명령. shell() 은 utf-8 로 디코딩하므로 패킷을 직접 모은다. */
  async function runBinary(deviceId: string, command: string): Promise<Uint8Array> {
    const stream = await dadbFor(deviceId).openShell(command);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    try {
      for (;;) {
        const packet = await stream.read();
        if (packet.type === 'exit') {
          if (packet.exitCode !== 0) throw new Error(`셸 명령 실패(exit ${packet.exitCode}): ${shownCommand(command)}\n${Buffer.concat(err).toString('utf-8').trim()}`);
          return Buffer.concat(out);
        }
        (packet.type === 'stdout' ? out : err).push(packet.payload);
      }
    } finally {
      await stream.close();
    }
  }

  return {
    platform: 'android',
    async listDevices(): Promise<DeviceInfo[]> {
      if (lastList && Date.now() - lastList.at < listCacheMs) return lastList.devices;
      return refresh();
    },
    async info(deviceId: string): Promise<DeviceInfo> {
      const entry = await tracked(deviceId);
      await recheckHelper(entry);
      return toInfo(deviceId, entry);
    },
    screenshot,
    dumpUi,
    snapshot,
    tap: (id, p) => routedInput(id, 'tap', { action: 'tap', x: p.x, y: p.y }, () => input(id, `tap ${p.x} ${p.y}`)),
    longPress: (id, p, durationMs) => routedInput(id, 'longPress', { action: 'long_press', x: p.x, y: p.y, durationMs },
      () => input(id, `swipe ${p.x} ${p.y} ${p.x} ${p.y} ${durationMs}`)),
    swipe: (id, from, to, durationMs, holdMs = 0) => routedInput(id, 'swipe', { action: 'swipe', fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, durationMs, ...(holdMs > 0 ? { holdMs } : {}) },
      () => input(id, `swipe ${from.x} ${from.y} ${to.x} ${to.y} ${withoutHold(durationMs, holdMs)}`)),
    text: (id, text) => routedInput(id, 'text', { action: 'type', text }, async () => {
      // `input text` 는 ASCII 만 받는다(비ASCII 는 기기에서 무시되거나 깨진다). 한글 등은 접근성 헬퍼 경로(setText)가 맡는다.
      // 알려진 한계: `input text` 는 `%s` 를 공백으로 해석하므로 리터럴 "%s" 는 전달할 수 없다(이스케이프 수단 없음).
      if (!/^[\x20-\x7e]*$/.test(text)) {
        throw new RpcError(RPC_ERRORS.invalidParams, 'input text 는 ASCII 만 지원합니다. 비ASCII 텍스트는 접근성 헬퍼가 필요합니다');
      }
      await input(id, `text ${shellQuote(text.replace(/ /g, '%s'))}`);
    }),
    keys: async (id, keys) => {
      // 키 이름은 인용 없이 보간되므로 화이트리스트로만 허용한다(셸 명령 삽입 방지).
      const bad = keys.find((k) => !KEY_NAME.test(k));
      if (bad !== undefined) throw new RpcError(RPC_ERRORS.invalidParams, `허용되지 않는 키 이름: ${bad} (KEYCODE_* 또는 숫자 키코드만)`);
      return input(id, `keyevent ${keys.join(' ')}`);
    },
    act,
    capture,
    button: (id, name) => input(id, `keyevent ${BUTTON_KEYCODES[name]}`),
    // 화면 키보드: InputMethodManagerService 의 mInputShown. 그 줄이 없는 기기·버전이면 모른다(undefined) — 에이전트는 그러면 키보드를 내리지 않는다
    keyboardShown: (id) => keyboardShown(id),
    systemUi: async (id) => {
      const found = await readSystemBars(async (cmd) => (await dadbFor(id).shell(cmd)).output);
      if (!found) return undefined;
      const shown = await keyboardShown(id).catch(() => undefined);
      return { platform: 'android', ...found, ...(shown === undefined ? {} : { keyboardShown: shown }) };
    },
    // 앞 화면 앱: resumed 액티비티(안드로이드 10+ topResumedActivity, 그 전 mResumedActivity), 없으면 포커스 창. 출력이 커서 grep 으로 줄만
    foregroundApp: (id) => foreground(id),
    screenState: async (id) => {
      const sh = async (cmd: string) => (await dadbFor(id).shell(cmd)).output;
      // dumpsys window 전체는 수백 KB 라 grep 으로 줄만 뽑는다
      return parseScreenState(await sh('dumpsys power | grep -m1 mWakefulness='), await sh('dumpsys window | grep -m1 -E "mDreamingLockscreen=|isStatusBarKeyguard="'));
    },
    // appId 만 받으므로 액티비티 이름이 필요한 `am start -n` 대신 런처 카테고리로 여는 monkey 를 쓴다.
    // 홈 화면 앱은 그 카테고리의 화면이 없을 수 있다(실기 SM-F936N): 지금 폰의 홈 화면 앱이면 홈으로 가는 것이 그 앱을 여는 것이다
    launchApp: async (id, appId) => {
      try { await runActivityManager(id, `monkey -p ${shellQuote(appId)} -c android.intent.category.LAUNCHER 1`); } catch (err) {
        if ((await homeApp(id).catch(() => undefined)) !== appId) throw err;
        await input(id, `keyevent ${BUTTON_KEYCODES.home}`);
      }
    },
    terminateApp: (id, appId) => stopApp(id, appId),
    openUrl: (id, url) => runActivityManager(id, `am start -W -a android.intent.action.VIEW -d ${shellQuote(url)}`),
    clearApp: async (id, appId) => { await clearAndroidApp((c) => dadbFor(id).shell(c), appId); await stopApp(id, appId); },
    setPermissions: (id, appId, permissions) => setAndroidPermissions((c) => dadbFor(id).shell(c), appId, permissions),
    logs: (id, appId, sinceMs) => readAndroidLogs(async (c) => (await dadbFor(id).shell(c)).output, appId, sinceMs),
    invalidate(): void {
      lastList = undefined;
    },
    shell: async (id, command) => (await dadbFor(id).shell(command)).output,
    stream: (id, opts) => openStream(dadbFor(id), opts ?? {}, options.streamQuietMs ?? STREAM_QUIET_MS),
    openTunnel: async (id, hostPort, devicePort = hostPort) => {
      const rule = await dadbFor(id).reverse(`tcp:${devicePort}`, `tcp:${hostPort}`);
      return { devicePort: rule.devicePort, close: () => rule.close() };
    },
    async close(): Promise<void> {
      closed = true;
      const all = [...entries.values()];
      entries.clear();
      lastList = undefined;
      // 헬퍼 터널을 닫으면 하던 요청이 실패해 shell 로 다시 보내려 한다. 그보다 먼저 연결부터 끝낸다
      await Promise.allSettled(all.flatMap((e) => [e.dadb.dispose(), e.session?.close()]));
      hold?.release(); // USB 를 다 닫은 뒤에
      hold = undefined;
      heldSerials = '';
    },
  };
}

export { HELPER_VERSION };

/** 실시간 화면 서버가 소켓을 열 때까지 기다리는 상한·간격 */
const STREAM_CONNECT_MS = 5_000;
const STREAM_CONNECT_POLL_MS = 150;
/**
 * 이만큼 조용하면 폰에 살아 있는지 묻는다. 조용한 것이 끊긴 것은 아니다: Android 인코더는 화면이 멈추면 마지막 프레임을 10번만 더 내고
 * (KEY_REPEAT_PREVIOUS_FRAME_AFTER 0.2초 간격, AOSP GraphicBufferSource 의 kRepeatLastFrameCount) 화면이 바뀔 때까지 아무것도 내지 않는다
 */
const STREAM_QUIET_MS = 10_000;
/** 물음에 이만큼 답이 없으면 끊긴 것 */
const STREAM_ANSWER_MS = 10_000;

/** 기한 안에 끝나지 않으면 던진다(타이머를 남기지 않는다) */
async function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]); }
  finally { clearTimeout(timer); }
}

/**
 * 실시간 화면(live-stream 01): 헬퍼 APK 의 StreamServer 를 app_process 로 띄우고(shell 권한) 그 abstract 소켓에 붙어 프레임을 읽는다.
 * 기기 쪽 서버는 연결이 끊기면 스스로 끝나고, close 는 그래도 남았으면 지운다. 헬퍼가 옛 버전이면(StreamServer 없음) 서버 출력으로 사유를 알린다
 */
async function openStream(dadb: Dadb, opts: DeviceStreamOptions, quietMs: number): Promise<DeviceStream> {
  const answerMs = Math.min(quietMs, STREAM_ANSWER_MS);
  const apk = /package:(\S+)/.exec((await dadb.shell(`pm path ${shellQuote(HELPER_PACKAGE)}`)).output)?.[1];
  if (!apk) throw new Error('헬퍼 APK 가 설치되지 않음 — 기기를 먼저 연결(온보딩)한다');
  const name = `sinclair-stream-${randomBytes(6).toString('hex')}`;
  const server = await dadb.open(`shell:CLASSPATH=${shellQuote(apk)} app_process / io.sinclair.helper.StreamServer ${name} ${opts.maxSize ?? 1080} ${opts.bitRate ?? 4_000_000}`);
  let serverOut = '';
  void (async () => { try { for (let c = await server.read(60_000); c; c = await server.read(60_000)) serverOut = (serverOut + c.toString('utf8')).slice(-2000); } catch { /* 끝남 */ } })();
  let socket: Awaited<ReturnType<Dadb['open']>> | undefined;
  const deadline = Date.now() + STREAM_CONNECT_MS;
  while (!socket) {
    try { socket = await dadb.open(`localabstract:${name}`); } catch (err) {
      if (Date.now() > deadline || /ClassNotFound|Exception/.test(serverOut)) {
        await server.close().catch(() => undefined);
        throw new Error(`실시간 화면 서버에 붙지 못함: ${/ClassNotFound/.test(serverOut) ? `헬퍼 APK 가 옛 버전(StreamServer 없음, ${HELPER_VERSION} 이 필요) — 기기를 다시 연결해 갱신` : serverOut.trim().slice(-300) || (err instanceof Error ? err.message : String(err))}`);
      }
      await new Promise((r) => setTimeout(r, STREAM_CONNECT_POLL_MS));
    }
  }
  const sock = socket;
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await sock.close().catch(() => undefined);
    await server.close().catch(() => undefined);
    // 서버는 연결이 끊기면 스스로 끝난다 — 그래도 남았으면(쓰기 전에 끊김) 지운다
    // 답하지 않는 폰을 기다리느라 끊긴 것을 알리지 못하면 안 된다
    await within(dadb.shell(`pkill -f ${shellQuote(name)} || true`), answerMs, '').catch(() => undefined);
  };
  async function* frames(): AsyncGenerator<StreamFrame> {
    const parser = createStreamFrameParser();
    let drawn = false; // 지금 설정으로 그림이 한 번이라도 왔나
    try {
      while (!closed) {
        let chunk: Awaited<ReturnType<typeof sock.read>>;
        try { chunk = await sock.read(quietMs); } catch (err) {
          if (!(err instanceof AdbTimeoutException)) throw err;
          if (closed) return;
          if (!drawn) throw new Error(`실시간 화면의 첫 그림이 오지 않음${/Exception|실패/.test(serverOut) ? `: ${serverOut.trim().slice(-300)}` : ''}`);
          await within(dadb.shell('echo ok'), answerMs, '실시간 화면이 조용하고 폰도 답하지 않음');
          continue;
        }
        if (!chunk) return; // 서버가 끝남
        for (const f of parser.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))) { drawn = f.kind !== 'config'; yield f; }
      }
    } catch (err) {
      if (!closed) throw err;
    } finally {
      await close();
    }
  }
  return { frames: frames(), close };
}
