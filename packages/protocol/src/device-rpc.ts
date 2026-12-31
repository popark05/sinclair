import type { SemanticNode } from './engine.ts';
// 디바이스 레이어 JSON-RPC 메서드 이름. OpenRPC 문서는 이 목록에서 생성한다.
// 명명 체계는 mobilecli(FSL)의 설계를 참고했으며 구현은 독자적으로 한다.

export const DEVICE_RPC_METHODS = [
  'devices.list',
  'device.info',
  'device.screenshot',
  'device.screencapture',
  'device.dump.ui',
  'device.snapshot',
  'device.io.tap',
  'device.io.longpress',
  'device.io.swipe',
  'device.io.gesture',
  'device.io.text',
  'device.io.keys',
  'device.io.button',
  'device.io.keyboard',
  'device.io.act',
  'device.capture',
  'device.screen.system',
  'device.apps.launch',
  'device.apps.terminate',
  'device.apps.install',
  'device.apps.uninstall',
  'device.apps.clear',
  'device.apps.permissions',
  'device.apps.foreground',
  'device.logs',
  'device.screenrecord',
  'device.clipboard.get',
  'device.clipboard.set',
  'device.url',
  'server.info',
] as const;
export type DeviceRpcMethod = (typeof DEVICE_RPC_METHODS)[number];

export interface JsonRpcRequest<M extends DeviceRpcMethod = DeviceRpcMethod> {
  jsonrpc: '2.0';
  id: number | string;
  method: M;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0';
  id: number | string;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

// ---- devices.list / device.info 응답 ----

/** web 은 기기가 아니라 에이전트 노드의 브라우저 슬롯(spec 0004) — 같은 Fleet·lease·타깃 조건을 쓴다 */
export const DEVICE_PLATFORMS = ['android', 'ios', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/** 디바이스 레이어가 보는 연결 상태. 제어 평면의 Device(idle/leased/…)와는 다른 축이다. */
export const DEVICE_CONNECTION_STATES = ['device', 'connecting', 'unauthorized', 'offline'] as const;
export type DeviceConnectionState = (typeof DEVICE_CONNECTION_STATES)[number];

/**
 * 온디바이스 헬퍼(접근성 서비스) 상태. ready 가 아니면 UI 트리·제스처를 쓸 수 없어 러너는 Run 을 blocked 처리한다.
 * pending: 온보딩 진행 중(판정 전) / not-installed: APK 없음·설치 실패 / disabled: 설치됐지만 접근성 서비스 꺼짐 /
 * unreachable: 켜졌지만 요청 거부 / ready. 필드 자체가 없으면 그 플랫폼에 헬퍼 개념이 없는 것이며 ready 로 취급하지 않는다.
 */
export const HELPER_STATES = ['pending', 'not-installed', 'disabled', 'unreachable', 'ready'] as const;
export type HelperState = (typeof HELPER_STATES)[number];

export interface HelperInfo {
  state: HelperState;
  /** ready 일 때 헬퍼 버전 */
  version?: string;
  /** ready 가 아닐 때 원인 */
  detail?: string;
}

/** `devices.list` 의 원소이자 `device.info` 의 결과. */
export interface DeviceInfo {
  id: string;
  platform: DevicePlatform;
  model: string;
  osVersion: string;
  state: DeviceConnectionState;
  /** device 가 아닐 때 사용자에게 보여줄 원인 */
  stateDetail?: string;
  /** 기기가 Sinclair CA를 신뢰하는지. 프록시 모드 blocked 판정에 쓴다 */
  caTrusted?: boolean;
  /** 온디바이스 헬퍼 상태(Android). 연결 판정 뒤 온보딩이 끝나면 채워진다 */
  helper?: HelperInfo;
  /** 기기를 소유한 노드에서 Run 이 이 기기를 쓰는 중. 같은 기기에 붙은 Studio 는 화면 갱신을 늦추고 세션을 막는다(기기 호출은 기기마다 한 줄이라 경합한다) */
  inUse?: boolean;
}

/** `device.io.*` 의 좌표 */
export interface Point { x: number; y: number }

// ---- 메서드별 파라미터 ----

export const DEVICE_BUTTONS = ['home', 'back', 'power', 'volume_up', 'volume_down'] as const;
export type DeviceButton = (typeof DEVICE_BUTTONS)[number];

export interface DeviceParams { deviceId: string }
export interface TapParams extends DeviceParams { x: number; y: number }
export interface LongPressParams extends TapParams { /** 기본 800 */ durationMs?: number }
/** 좌표 키는 camelCase (durationMs 와 같은 규칙) */
export interface SwipeParams extends DeviceParams { fromX: number; fromY: number; toX: number; toY: number; /** 기본 300 */ durationMs?: number; /** 떼기 전에 끝점에서 멈추는 시간(기본 0). 관성이 없어 민 만큼만 움직인다. 멈출 수 없는 기기 경로는 대신 천천히 민다 */ holdMs?: number }
export interface TextParams extends DeviceParams { text: string }
/** KEYCODE_* 상수 또는 숫자 키코드 */
export interface KeysParams extends DeviceParams { keys: string[] }
export interface ButtonParams extends DeviceParams { button: DeviceButton }
export interface AppParams extends DeviceParams { appId: string }
/** 두 플랫폼에서 같은 이름으로 부르는 권한. 기기 층이 플랫폼의 이름으로 바꾼다 */
export const APP_PERMISSIONS = ['camera', 'microphone', 'location', 'contacts', 'calendar', 'photos', 'bluetooth', 'notifications', 'phone'] as const;
export type AppPermission = (typeof APP_PERMISSIONS)[number];
/** allow: 이미 허용됨 · deny: 이미 거부됨(앱이 물어도 창이 뜨지 않음) · ask: 아직 답하지 않음(앱이 물으면 창이 뜸) */
export const APP_PERMISSION_STATES = ['allow', 'deny', 'ask'] as const;
export type AppPermissionState = (typeof APP_PERMISSION_STATES)[number];
export type AppPermissions = Partial<Record<AppPermission, AppPermissionState>>;
export interface AppPermissionsParams extends AppParams { permissions: AppPermissions }
export interface UrlParams extends DeviceParams { url: string }
/** sinceMs: 지금부터 얼마 전까지(ms). 시각이 아니라 길이로 준다: 기기와 호스트의 시계가 달라도 구간이 어긋나지 않게 */
export interface LogsParams extends DeviceParams { appId: string; sinceMs: number }

/** 누르려는 바로 그것. 기기가 누르기 직전에 다시 읽은 화면에 이것이 이 자리에 없으면 누르지 않는다 */
export type ActTarget = Pick<SemanticNode, 'role' | 'name' | 'text' | 'testId'> & { rect: NonNullable<SemanticNode['rect']> };
export type DeviceAct =
  | { kind: 'tap'; expect: ActTarget }
  | { kind: 'swipe'; fromX: number; fromY: number; toX: number; toY: number; durationMs: number }
  | { kind: 'back' }
  /** 아무것도 하지 않고 기다리기만 */
  | { kind: 'wait' };
/** 조작하고 화면이 잠잠해진 뒤의 화면까지 한 번에(specs/0011). 기기 안에서 화면 변화 이벤트로 기다린다. 못 하는 기기는 methodNotFound */
export interface ActParams extends DeviceParams {
  act: DeviceAct;
  /** 화면이 바뀌기를 기다리는 상한 */
  changeMs: number;
  /** 이만큼 화면 이벤트가 없으면 잠잠한 것으로 본다 */
  quietMs: number;
  /** 전체 상한 */
  totalMs: number;
  /** 잠잠해진 순간의 그림도 잡아 둔다. 압축은 뒤에서 하고 `device.capture` 로 받는다 */
  capture?: boolean;
  /** true 면 마지막으로 준 화면과 달라졌어도, 누를 것이 그 자리에 그대로 있으면 누른다(저절로 계속 바뀌는 화면) */
  loose?: boolean;
}
export interface ActResult {
  /** done: 했다. moved: 마지막으로 준 뒤 화면이 바뀌어 **하지 않았다**(root 는 지금 화면). refused: 기기가 입력을 받지 않아 하지 않았다(root 없음) */
  outcome: 'done' | 'moved' | 'refused';
  root?: SemanticNode;
  /** 앞 화면 앱·화면 키보드. 모르면 뺀다 */
  app?: string;
  keyboardShown?: boolean;
  /** 화면(뼈대·글자·상태)이 달라졌는가 */
  changed?: boolean;
  /** 조작이 끝난 뒤 처음 달라지기까지 ms */
  changedAfterMs?: number;
  /** `device.capture` 로 받을 그림의 번호. 못 찍었으면 뺀다 */
  captureId?: number;
  /** refused 의 까닭 */
  detail?: string;
}
export interface CaptureParams extends DeviceParams { id: number }

/** 메서드 → 파라미터. 목록에 있지만 아직 파라미터가 정해지지 않은 메서드는 포함하지 않는다. */
export interface DeviceRpcParams {
  'server.info': Record<string, never>;
  'devices.list': Record<string, never>;
  'device.info': DeviceParams;
  'device.screenshot': DeviceParams;
  'device.dump.ui': DeviceParams;
  'device.snapshot': DeviceParams;
  'device.io.tap': TapParams;
  'device.io.longpress': LongPressParams;
  'device.io.swipe': SwipeParams;
  'device.io.text': TextParams;
  'device.io.keys': KeysParams;
  'device.io.button': ButtonParams;
  'device.io.keyboard': DeviceParams;
  'device.io.act': ActParams;
  'device.capture': CaptureParams;
  'device.screen.system': DeviceParams;
  'device.apps.launch': AppParams;
  'device.apps.terminate': AppParams;
  'device.apps.clear': AppParams;
  'device.apps.permissions': AppPermissionsParams;
  'device.apps.foreground': DeviceParams;
  'device.url': UrlParams;
  'device.logs': LogsParams;
}

export const APP_CRASH_KINDS = ['crash', 'anr'] as const;
/** 앱이 죽었거나(crash) 응답이 없던(anr) 기록 하나 */
export interface AppCrash {
  kind: (typeof APP_CRASH_KINDS)[number];
  /** 기기가 적은 시각 그대로(형식은 플랫폼마다 다르다) */
  at?: string;
  /** 한 줄 사유: 예외 이름과 메시지, 또는 신호 */
  summary: string;
  /** 스택 등 전체 기록 */
  detail: string;
}

/** 앱이 죽지는 않았지만 로그에 남은 오류: 잡아서 적은 예외, 실패한 요청. 보통의 경고는 넣지 않는다 */
export interface AppLogError {
  /** 로그 줄의 시각. text 의 줄 앞에 있는 것과 같은 형식(MM-DD HH:MM:SS.mmm) */
  at: string;
  /** 예외 이름과 메시지, 또는 응답 코드와 주소(질의는 뺀다) */
  summary: string;
}

/** `device.logs` 결과: 그 앱의 로그와 크래시. 다른 앱의 로그는 싣지 않는다 */
export interface DeviceLogsResult {
  appId: string;
  crashes: AppCrash[];
  /** 앱 로그(오래된 것부터). 상한을 넘으면 뒤쪽만 남기고 truncated */
  text: string;
  truncated: boolean;
  /** text 에서 찾은 오류(오래된 것부터). 가려내지 못하는 기기는 없다 */
  errors?: AppLogError[];
  /** 읽기 시작한 때의 기기 시각. 로그 줄의 시각과 같은 형식이라, 둘을 견주면 몇 초 전의 줄인지 안다 */
  now?: string;
  /** 일부를 읽지 못한 이유(예: iOS 는 앱 로그를 주지 않음) */
  detail?: string;
}

/** `device.apps.foreground` 결과: 앞 화면(resumed) 앱의 패키지. null 이면 기기가 알려 주지 않음 */
export interface ForegroundAppResult { appId: string | null }

/** `device.io.keyboard` 결과: 화면 키보드가 떠 있는가. null 이면 기기가 알려 주지 않음(모름) */
export interface KeyboardResult { shown: boolean | null }

/**
 * 앱이 그리지 않았지만 화면 그림에는 찍히는 것(spec 0006). 단위는 화면 트리의 rect 와 같다.
 * 스크린샷 비교가 시계·배터리·신호처럼 매번 다른 곳을 덮는 데 쓴다.
 */
export interface SystemUi {
  platform: 'android' | 'ios';
  /** 지금 방향의 전체 화면 크기. 창(대화상자)이 떠 있으면 트리 루트보다 크다 */
  screen: { width: number; height: number };
  /** 지금 보이는 상태 표시줄과 아래쪽 내비게이션 막대(제스처 손잡이·작업 표시줄 포함). 앱이 숨겼으면 없다 */
  bars: Array<{ x: number; y: number; width: number; height: number }>;
  /** 화면 키보드가 떠 있는가. 기기가 알려 주지 않으면 없다 */
  keyboardShown?: boolean;
}
/** `device.screen.system` 결과. null 이면 막대의 자리를 알 수 없는 기기 */
export interface SystemUiResult { system: SystemUi | null }

/** `device.screenshot` 결과 */
export interface ScreenshotResult { format: 'png'; base64: string }

/**
 * `device.snapshot` 결과: 같은 순간의 스크린샷과 UI 트리. 녹화 캐시 재생의 앵커 검사가 "그 트리의 그 화면" 을 전제한다.
 * atomic 이 false 면 헬퍼가 원자 캡처를 못 해(Android 11 미만, takeScreenshot 간격 제한 등) 스크린샷을 screencap 으로 따로 찍은 것이다.
 * iOS 는 러너가 그림과 트리를 차례로 찍어 늘 false.
 */
export interface SnapshotResult {
  screenshot: ScreenshotResult;
  root: SemanticNode;
  atomic: boolean;
  /** ISO 8601, 호스트 기준 */
  capturedAt: string;
  /** atomic 이 false 인 이유 */
  detail?: string;
}
