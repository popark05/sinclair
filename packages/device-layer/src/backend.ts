// 플랫폼 백엔드 인터페이스. Android/iOS/페이크가 이 계약을 구현하고, JSON-RPC 서버는 이것만 안다.
import type { ActParams, ActResult, AppPermissions, DeviceButton, DeviceInfo, DeviceLogsResult, Point, SemanticNode, SnapshotResult, StreamFrame, SystemUi } from '@sinclair/protocol';

/** 실시간 화면(live-stream 01): 프레임이 오는 동안 돈다. close 는 기기 쪽 서버까지 정리한다(멱등) */
export interface DeviceStream { frames: AsyncIterable<StreamFrame>; close(): Promise<void> }
export interface DeviceStreamOptions { /** 영상의 긴 변 상한(px, 기본 1080) */ maxSize?: number; /** 비트레이트(bps, 기본 4M) */ bitRate?: number }

// DeviceInfo/Point 는 와이어 계약이라 @sinclair/protocol 에 있다. 기존 import 호환을 위해 다시 내보낸다.
export type { DeviceInfo, Point } from '@sinclair/protocol';

export interface ScreenState { awake?: boolean; locked?: boolean }

export interface DeviceBackend {
  readonly platform: 'android' | 'ios';
  listDevices(): Promise<DeviceInfo[]>;
  info(deviceId: string): Promise<DeviceInfo>;
  screenshot(deviceId: string): Promise<Uint8Array>;
  /** 스크린샷과 같은 순간의 UI 트리. refs는 이 dump 안에서만 유효 */
  dumpUi(deviceId: string): Promise<SemanticNode>;
  /** 같은 순간의 스크린샷과 UI 트리. 원자 캡처가 불가하면 atomic:false 로 따로 찍은 것을 돌려준다 */
  snapshot(deviceId: string): Promise<SnapshotResult>;
  tap(deviceId: string, p: Point): Promise<void>;
  longPress(deviceId: string, p: Point, durationMs: number): Promise<void>;
  /** holdMs: 떼기 전에 끝점에서 멈추는 시간. 멈출 수 없는 경로는 withoutHold 만큼 천천히 민다 */
  swipe(deviceId: string, from: Point, to: Point, durationMs: number, holdMs?: number): Promise<void>;
  text(deviceId: string, text: string): Promise<void>;
  keys(deviceId: string, keys: string[]): Promise<void>;
  button(deviceId: string, name: DeviceButton): Promise<void>;
  /** 조작하고 화면이 잠잠해진 뒤의 화면까지 한 번에(선택). 다시 시도하지 않는다: 두 번 누를 수 있다. 못 하는 기기·옛 헬퍼는 methodNotFound */
  act?(deviceId: string, params: Omit<ActParams, 'deviceId'>): Promise<ActResult>;
  /** act 가 잡아 둔 그림(선택). 없으면 undefined */
  capture?(deviceId: string, id: number): Promise<Uint8Array | undefined>;
  /** 화면 키보드가 떠 있는가(선택). 알 수 없으면 undefined */
  keyboardShown?(deviceId: string): Promise<boolean | undefined>;
  /** 앞 화면(resumed) 앱의 패키지(선택). 알 수 없으면 undefined — 화면 트리에 resource-id 가 없는 앱도 알 수 있게 */
  foregroundApp?(deviceId: string): Promise<string | undefined>;
  /** 상태 표시줄·내비게이션 막대의 자리와 키보드(선택). 자리를 알 수 없으면 undefined — 스크린샷 비교가 덮을 곳(spec 0006) */
  systemUi?(deviceId: string): Promise<SystemUi | undefined>;
  /** 화면 상태(선택). 알 수 없으면 필드가 비어 있다. 잠금화면 위에서는 앱 창이 안 보여 모든 locator 가 실패하므로 러너가 미리 확인한다 */
  screenState?(deviceId: string): Promise<ScreenState>;
  /** 실시간 화면(있으면). Android 는 헬퍼 APK 의 StreamServer(H.264) */
  stream?(deviceId: string, opts?: DeviceStreamOptions): Promise<DeviceStream>;
  launchApp(deviceId: string, appId: string): Promise<void>;
  terminateApp(deviceId: string, appId: string): Promise<void>;
  openUrl(deviceId: string, url: string): Promise<void>;
  /** 앱 데이터를 모두 지운다(선택). 앱은 종료된다 */
  clearApp?(deviceId: string, appId: string): Promise<void>;
  /** 권한을 맞춘다(선택). 못 맞추는 것이 하나라도 있으면 아무것도 바꾸지 않고 invalidParams. 앱이 종료될 수 있다 */
  setPermissions?(deviceId: string, appId: string, permissions: AppPermissions): Promise<void>;
  /** 앱 하나의 로그와 크래시(선택). sinceMs 전부터 지금까지 */
  logs?(deviceId: string, appId: string, sinceMs: number): Promise<DeviceLogsResult>;
}

/** 떼기 전에 멈출 수 없는 경로에서 관성을 줄이는 스와이프 시간(ms): 손을 뗄 때의 속도를 낮춘다 */
const NO_HOLD_SWIPE_MS = 1_200;
export const withoutHold = (durationMs: number, holdMs = 0): number => (holdMs > 0 ? Math.max(durationMs, NO_HOLD_SWIPE_MS) : durationMs);
