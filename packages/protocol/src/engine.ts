// 러너 ↔ 엔진 계약. 구현한 선택 메서드로 capability가 결정된다 (e2e 방식 참고).
import type { AppPermissions, DeviceLogsResult, SystemUi } from './device-rpc.ts';

export interface SemanticNode {
  ref: string;
  role: string;
  name?: string;
  text?: string;
  value?: string;
  testId?: string;
  placeholder?: string;
  rect?: { x: number; y: number; width: number; height: number };
  states?: Partial<Record<'focused' | 'selected' | 'checked' | 'disabled' | 'secure', boolean>>;
  /** slider: 사람이 움직일 수 있다. 진행 표시(ProgressBar)도 slider 로 오므로 이것으로 가른다. 옛 헬퍼(0.3.1 전)는 싣지 않는다 */
  adjustable?: boolean;
  children?: SemanticNode[];
}

export interface Observation {
  root: SemanticNode;
  /** 현재 위치(URL, 화면 식별자 등). 캐시 재생의 시작 경로 검사에 쓴다 */
  location?: string;
  /** PNG/JPEG. 픽셀 전용 표면이거나 `observe({ pixels: true })` 로 요청했을 때만 */
  pixels?: Uint8Array;
  /** pixels 가 있을 때, 트리와 같은 순간에 찍혔는지(device.snapshot 의 atomic). 아니면 앵커 검사에 쓰지 않는다 */
  atomic?: boolean;
  /** `observe({ foreground: true })` 일 때만: 화면(그림)을 읽은 **뒤에** 기기에 물은 것. 모르는 항목은 뺀다.
   *  app 은 앞 화면 앱의 id(웹은 origin) — 트리에서 추측한 값을 넣지 않는다 */
  foreground?: { app?: string; keyboardShown?: boolean };
  /** `observe({ system: true })` 일 때만: 그림을 찍은 **뒤에** 읽은, 앱이 그리지 않은 막대와 키보드. 그런 것이 그림에 없는 엔진(웹)은 싣지 않고, 자리를 알 수 없는 휴대폰은 `unsupported-action` 을 던진다 */
  system?: SystemUi;
}

export interface ObserveOptions {
  /** true 면 스크린샷도 함께(비용이 크므로 기본 false) */
  pixels?: boolean;
  /** pixels 와 함께: 견줄 그림이라 저절로 움직이는 것(웹의 애니메이션·입력 커서)을 멈추고 찍는다. 멈출 방법이 없는 엔진은 그대로 찍는다(spec 0006) */
  still?: boolean;
  /** true 면 앞 화면 앱과 화면 키보드도 묻는다. 그림을 모델에 보내도 되는 화면인지 정할 때(screen-vision 05) */
  foreground?: boolean;
  /** true 면 상태 표시줄·내비게이션 막대·키보드도 읽는다. 그림을 기준과 견줄 때(spec 0006) */
  system?: boolean;
}

export const NODE_ACTIONS = [
  'tap', 'double_tap', 'long_press', 'type', 'clear', 'press', 'select', 'check', 'uncheck', 'drag', 'scroll_to', 'scroll',
] as const;
export type NodeAction = (typeof NODE_ACTIONS)[number];

// ---- 켜고 끄기·스크롤의 공통 규칙(엔진과 러너가 공유) ----

/** check·uncheck 대상 역할 */
export const CHECKABLE_ROLES: ReadonlySet<string> = new Set(['checkbox', 'switch', 'radio']);

/** 켜져 있는가. 라디오는 iOS 가 selected 로만 알린다. 상태를 싣지 않은 노드는 꺼짐(디바이스 레이어는 켜졌을 때만 checked 를 싣는다) */
export function isChecked(node: SemanticNode): boolean {
  return node.states?.checked === true || (node.role === 'radio' && node.states?.selected === true);
}

export const SCROLL_DIRECTIONS = ['down', 'up', 'left', 'right'] as const;
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number];

/** `scroll` 의 arg: 방향(드러날 내용 쪽, 기본 down). `:slow` 를 붙이면 관성 없이 한 화면보다 짧게 — 지나치지 않고 찾을 때. 모르는 값은 undefined */
export function parseScrollArg(arg: string | undefined): { direction: ScrollDirection; slow: boolean } | undefined {
  const m = /^(down|up|left|right)(:slow)?$/.exec(arg ?? 'down');
  return m ? { direction: m[1] as ScrollDirection, slow: m[2] !== undefined } : undefined;
}

/** 스크롤되는 역할(Android 헬퍼·iOS 트리가 같은 어휘를 쓴다) */
export const SCROLLABLE_ROLES: ReadonlySet<string> = new Set(['list', 'scrollable', 'webview']);
/** 화면의 이만큼은 차지해야 본문 스크롤로 본다(가로 카드 줄·칩 목록을 고르지 않게) */
const SCROLL_CONTAINER_MIN_AREA = 0.25;

/** 화면에서 내용을 찾으며 밀 곳들: 충분히 넓은 스크롤 역할을 보이는 넓이 순으로(같으면 안쪽), 서로 품지 않는 것만 — 펼친 폴더블·태블릿은 목록이 나란히 둘이다 */
export function scrollPanesOf(root: SemanticNode): SemanticNode[] {
  const screen = root.rect;
  if (!screen) return [];
  const min = screen.width * screen.height * SCROLL_CONTAINER_MIN_AREA;
  const found: Array<{ node: SemanticNode; area: number; path: readonly SemanticNode[] }> = [];
  const visit = (n: SemanticNode, path: readonly SemanticNode[]): void => {
    if (n !== root && n.rect && SCROLLABLE_ROLES.has(n.role)) {
      const w = Math.min(n.rect.x + n.rect.width, screen.x + screen.width) - Math.max(n.rect.x, screen.x);
      const h = Math.min(n.rect.y + n.rect.height, screen.y + screen.height) - Math.max(n.rect.y, screen.y);
      if (w > 0 && h > 0 && w * h >= min) found.unshift({ node: n, area: w * h, path }); // 뒤(안쪽)에 나온 것이 앞으로: 넓이가 같으면 그것
    }
    for (const c of n.children ?? []) visit(c, [...path, n]);
  };
  visit(root, []);
  found.sort((a, b) => b.area - a.area);
  const picked: typeof found = [];
  for (const f of found) if (!picked.some((p) => p.path.includes(f.node) || f.path.includes(p.node))) picked.push(f);
  return picked.map((p) => p.node);
}

/** 밀 곳 하나: 가장 넓은 것. 작은 것뿐이거나 없으면 루트 */
export function scrollContainerOf(root: SemanticNode): SemanticNode {
  return scrollPanesOf(root)[0] ?? root;
}

export interface LocatorQuery {
  role?: string;
  name?: string | RegExp;
  text?: string | RegExp;
  testId?: string;
  placeholder?: string;
  within?: string;
  /** 같은 행에 이 글자가 있는 것만 */
  near?: NearLabel;
  nth?: number;
  /** true 면 name/text 문자열을 대소문자 구분 정확 일치로 본다(기본은 대소문자 무시 부분 일치). 정규식에는 영향 없음 */
  exact?: boolean;
}

/** `act` 가 하는 일. back·wait 는 대상이 없다 */
export type SettledAction = { action: 'tap' | 'scroll'; ref: string } | { action: 'back' } | { action: 'wait'; /** 이만큼은 바뀌기를 기다린다(불러오는 중인 화면). 기본 0 */ changeMs?: number };
export interface SettledOptions {
  /** 처음 보는 화면처럼 확실히 멎은 것을 보아야 할 때: 더 오래 잠잠한지 보고 그림도 잡는다 */
  steady?: boolean;
  /** 저절로 계속 바뀌는 화면: 달라졌어도 대상이 그 자리에 있으면 한다 */
  loose?: boolean;
}
export interface SettledScreen extends Observation {
  /** moved: 마지막으로 본 뒤 화면이 바뀌어 하지 않았다. 관찰은 지금 화면 */
  outcome: 'done' | 'moved';
  changed: boolean;
  /** 조작 뒤 처음 달라지기까지 ms(기기가 잰 것) */
  changedAfterMs?: number;
  /** steady 일 때: 이 화면의 그림. 부를 때 받아 오며 다음 조작을 막지 않는다. 없거나 못 받으면 undefined */
  pixelsLater?: () => Promise<Uint8Array | undefined>;
}

export interface Engine {
  readonly name: string;
  readonly spiVersion: number;
  observe(options?: ObserveOptions): Promise<Observation>;
  /** 즉시 1회 조회. 재시도·엄격성은 러너가 담당 */
  locate(query: LocatorQuery): Promise<SemanticNode[]>;
  perform(ref: string, action: NodeAction, arg?: string): Promise<void>;
  readonly actions: readonly NodeAction[];
  /**
   * 조작하고, 화면이 잠잠해지면 그 화면까지 한 번에 돌려준다(선택, specs/0011). `perform` 뒤 `observe` 와 같은 일을 기기 안에서 해 빠르다.
   * 하지 못하면(옛 헬퍼·다른 플랫폼·이 노드) 아무것도 하지 않고 undefined — 부르는 쪽이 perform·observe 로 한다. 전제를 어기면 perform 처럼 던진다.
   */
  act?(what: SettledAction, options?: SettledOptions): Promise<SettledScreen | undefined>;
  // 선택 capability
  performAt?(x: number, y: number, action: 'tap' | 'long_press' | 'drag_to', to?: { x: number; y: number }): Promise<void>;
  keyboard?: {
    type(text: string): Promise<void>; press(key: string): Promise<void>; dismiss(): Promise<void>;
    /** 화면 키보드가 떠 있는가(선택). 모르는 엔진은 구현하지 않는다 — 에이전트는 그러면 키보드를 내리는 복구를 하지 않는다(모바일의 dismiss 는 뒤로 버튼이라 키보드가 없으면 화면을 떠난다) */
    shown?(): Promise<boolean>;
  };
  session?: { open(target?: string): Promise<void>; back(): Promise<void>; /** target(앱 id) 을 종료하고 다시 띄운다. 없으면 엔진의 기본 앱 */ restart(target?: string): Promise<void>;
    /** 폰의 홈 화면 첫 페이지로 간다(선택). 앱은 종료하지 않는다. 홈 화면이 없는 엔진(웹)은 구현하지 않는다 */
    home?(): Promise<void>;
    /** 앱 데이터를 지우고 처음 설치한 상태로 다시 띄운다(target 이 없으면 엔진의 기본 앱). permissions 는 띄우기 전에 맞춘다. 데이터를 지울 수 없는 기기면 아무것도 바꾸지 않고 unsupported-action */
    reset(target?: string, options?: { permissions?: AppPermissions }): Promise<void>;
    /** 앱을 종료하고 권한을 맞춘 뒤 다시 띄운다(선택). 데이터는 그대로. 못 맞추는 권한·상태는 unsupported-action */
    setPermissions?(permissions: AppPermissions, target?: string): Promise<void>;
    /** URL·딥링크를 연다(선택). 스킴이 없거나 그 기기가 못 열면 unsupported-action */
    openUrl?(url: string): Promise<void> };
  /** 실패를 설명할 앱 로그·크래시(선택). 이 엔진이 마지막으로 연 앱의 것을 sinceMs 전부터. 연 앱을 모르면 undefined */
  diagnostics?(options: { sinceMs: number }): Promise<DeviceLogsResult | undefined>;
  /** 지금까지 기기에 화면(트리·스크린샷)을 물은 횟수(선택). 턴 시간 분해에 쓴다 */
  screenReads?(): number;
  dispose?(): Promise<void>;
}

export type Capability = 'pointer' | 'keyboard' | 'session';

export function capabilitiesOf(engine: Engine): Capability[] {
  const caps: Capability[] = [];
  if (engine.performAt) caps.push('pointer');
  if (engine.keyboard) caps.push('keyboard');
  if (engine.session) caps.push('session');
  return caps;
}

// ---- 오류 ----

/**
 * 엔진·러너가 쓰는 실패 종류. 러너의 locator/expect 는 이 코드로 재시도·메시지를 결정한다. 어느 층이 내는지:
 * - 엔진: not-found(perform 의 ref 가 현재 화면에 없음), not-actionable(비활성·편집 불가·가려짐), unsupported-action,
 *   timeout(엔진 내부 대기 초과), engine-closed(dispose 뒤 호출), device-unavailable(기기·헬퍼 없음),
 *   device-error(그 밖에 디바이스 레이어가 요청을 처리하지 못함: 내부 오류, 미구현 메서드 등)
 * - 러너(locator/expect, 티켓 03·04): not-found(기한까지 0개), ambiguous(strict 질의에 둘 이상), secure-read(secure 노드 내용 읽기)
 * 상세: specs/0002-engine-contract.md
 */
export const ENGINE_ERROR_CODES = [
  'not-found', 'ambiguous', 'not-actionable', 'secure-read', 'unsupported-action', 'timeout', 'engine-closed', 'device-unavailable', 'device-error',
] as const;
export type EngineErrorCode = (typeof ENGINE_ERROR_CODES)[number];

export class EngineError extends Error {
  constructor(readonly code: EngineErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'EngineError';
  }
}

// ---- locate 매칭 규칙 (FakeEngine 과 engine-mobile 이 공유하는 단일 소스) ----

/**
 * 문자열은 대소문자 무시 부분 일치(exact 면 정확 일치), 정규식은 정규식. 비교 대상이 없으면 불일치.
 * 정규식의 g/y 플래그는 lastIndex 상태 때문에 두 번째 노드부터 오탐하므로 떼고 쓴다.
 */
function matchText(actual: string | undefined, expected: string | RegExp, exact: boolean): boolean {
  if (actual === undefined) return false;
  if (typeof expected === 'string') return exact ? actual === expected : actual.toLowerCase().includes(expected.toLowerCase());
  const re = /[gy]/.test(expected.flags) ? new RegExp(expected.source, expected.flags.replace(/[gy]/g, '')) : expected;
  return re.test(actual);
}

/** testId 는 전체(`com.app:id/username`)와 짧은 이름(`username`) 모두 정확 일치로 본다(resource-id 관례). */
function matchTestId(actual: string | undefined, expected: string): boolean {
  if (actual === undefined) return false;
  if (actual === expected) return true;
  const slash = actual.lastIndexOf('/');
  return slash >= 0 && actual.slice(slash + 1) === expected;
}

/** 이름을 글자에서 얻는 조작 역할: Android 는 글자만 있는 버튼의 name(contentDescription)이 비어 있고 iOS·웹은 같은 글자가 name 으로 온다 */
const NAMED_BY_CONTENT: ReadonlySet<string> = new Set(['button', 'checkbox', 'switch', 'radio', 'tab', 'link', 'menuitem']);
const accessibleName = (node: SemanticNode): string | undefined =>
  node.name ?? (NAMED_BY_CONTENT.has(node.role) && !node.states?.secure ? node.text : undefined);

export function matchesQuery(node: SemanticNode, query: LocatorQuery): boolean {
  if (query.role !== undefined && node.role !== query.role) return false;
  if (query.name !== undefined && !matchText(accessibleName(node), query.name, query.exact === true)) return false;
  if (query.text !== undefined && !matchText(node.text, query.text, query.exact === true)) return false;
  if (query.testId !== undefined && !matchTestId(node.testId, query.testId)) return false;
  if (query.placeholder !== undefined && node.placeholder !== query.placeholder) return false;
  return true;
}

/** secure 노드의 내용(text/value)은 러너·에이전트에게 주지 않는다(REVIEW.md 차단 항목). 자식은 건드리지 않는다. */
export function redactSecure(node: SemanticNode): SemanticNode {
  if (!node.states?.secure) return node;
  const { text: _text, value: _value, ...redacted } = node;
  return redacted;
}

/** observe 결과 전체에 redactSecure 를 적용한 복사본. */
export function redactTree(node: SemanticNode): SemanticNode {
  const base = redactSecure(node);
  return node.children ? { ...base, children: node.children.map(redactTree) } : base;
}

/** 위치 결과: 부분 트리가 아니므로 children 을 뺀다. */
function toLocated(node: SemanticNode): SemanticNode {
  const { children: _children, ...rest } = node;
  return redactSecure(rest);
}

export function findNodeByRef(root: SemanticNode, ref: string): SemanticNode | undefined {
  if (root.ref === ref) return root;
  for (const c of root.children ?? []) {
    const found = findNodeByRef(c, ref);
    if (found) return found;
  }
  return undefined;
}

// ---- 시스템 알림창 ----

/**
 * 앱 위에 뜬 시스템 알림창(iOS 권한·소프트웨어 업데이트·저전력)의 표시: 루트의 자식 dialog 의 testId. 이 창이 떠 있는 동안 앱은 탭·입력을 받지 못한다.
 * 버튼이 기기를 바꿀 수 있어("지금 설치") 어느 층도 스스로 누르지 않는다. Android 의 권한 창은 화면 자체가 바뀌어 여기 해당하지 않는다(에이전트 Incident 가 resource-id 로 안다).
 */
export const SYSTEM_ALERT_TEST_ID = 'system-alert';

export function systemAlertOf(root: SemanticNode): SemanticNode | undefined {
  return root.children?.find((n) => n.role === 'dialog' && n.testId === SYSTEM_ALERT_TEST_ID);
}

/** ref 가 알림창 자신이나 그 안의 노드인가 */
export function isInSystemAlert(root: SemanticNode, ref: string): boolean {
  const alert = systemAlertOf(root);
  return alert !== undefined && findNodeByRef(alert, ref) !== undefined;
}

/** 실패 사유·모델 알림용 한 줄: `"제목"(버튼: A, B)` */
export function describeSystemAlert(alert: SemanticNode): string {
  const buttons: string[] = [];
  const visit = (n: SemanticNode): void => { if (n.role === 'button' && (n.name ?? n.text)) buttons.push((n.name ?? n.text)!); for (const c of n.children ?? []) visit(c); };
  visit(alert);
  return `${alert.name ? JSON.stringify(alert.name) : '(제목 없음)'}${buttons.length ? `(버튼: ${buttons.join(', ')})` : ''}`;
}

// ---- 가까운 글자: 같은 모양이 여럿일 때 같은 행의 글자로 좁힌다 ----

/**
 * 대상에서 up 단계 위의 묶음 안(대상 자신 밖)에 label 이 정확히 그 글자인 노드가 있다.
 * 단계를 함께 두는 까닭: 글자만 보면, 그 행의 버튼이 사라지고 다른 행의 같은 버튼 하나만 남은 화면에서 그것을 '가까운 것' 으로 누른다.
 * offset 은 행 묶음이 없는 납작한 목록(웹의 div 행은 트리에 남지 않는다)용: 그 글자의 가지가 대상의 가지보다 정확히 이만큼 앞(음수면 뒤)이다.
 */
export interface NearLabel { label: string; up: number; offset?: number }
/** offset 의 크기 상한 */
export const MAX_NEAR_OFFSET = 6;
/** 이보다 위는 행이 아니라 화면에 가깝다 */
export const MAX_NEAR_UP = 6;

function pathTo(root: SemanticNode, ref: string): SemanticNode[] | undefined {
  if (root.ref === ref) return [root];
  for (const c of root.children ?? []) { const p = pathTo(c, ref); if (p) return [root, ...p]; }
  return undefined;
}
/** 화면에 적힌 글자. 입력 칸에 담긴 글자와 secure 노드의 글자는 아니다 */
const writtenLabel = (n: SemanticNode): string | undefined => n.name ?? (n.states?.secure || ['textbox', 'searchbox', 'combobox'].includes(n.role) ? undefined : n.text);

function labelsIn(n: SemanticNode, skip?: SemanticNode): Array<{ label: string; node: SemanticNode }> {
  if (n === skip) return [];
  const l = writtenLabel(n);
  return [...(l ? [{ label: l, node: n }] : []), ...(n.children ?? []).flatMap((c) => labelsIn(c, skip))];
}

/** 대상과 up 단계 위 묶음 사이에 스크롤 영역이 끼면 그 묶음의 글자는 행의 것이 아니다(목록 위의 제목) */
const crossesScroll = (path: readonly SemanticNode[], up: number): boolean => path.slice(-up, -1).some((n) => SCROLLABLE_ROLES.has(n.role));
/** 행 묶음으로 볼 수 있는가. 루트와 스크롤 영역은 아니다: 스크롤하면 다른 행의 것이 같은 자리에 온다(offset 으로만 본다) */
const isRow = (path: readonly SemanticNode[], up: number): boolean => path.length - 1 - up > 0 && !SCROLLABLE_ROLES.has(path[path.length - 1 - up]!.role);

export function isNear(root: SemanticNode, ref: string, near: NearLabel): boolean {
  const path = near.up >= 1 ? pathTo(root, ref) : undefined;
  const group = path?.[path.length - 1 - near.up];
  if (!path || !group || crossesScroll(path, near.up)) return false;
  if (near.offset === undefined) return isRow(path, near.up) && labelsIn(group, path.at(-1)).some((l) => l.label === near.label);
  const sibling = near.offset === 0 ? undefined : group.children![group.children!.indexOf(path[path.length - near.up]!) - near.offset];
  return sibling !== undefined && labelsIn(sibling).some((l) => l.label === near.label);
}

export interface FindNearOptions { /** 쓸 수 있는 글자인가 */ usable?(label: string): boolean; /** 먼저 볼 글자(목표에 나온 것) */ prefer?(label: string): boolean }
/** 대상(ref)을 같은 모양의 다른 노드들(rivals)과 가르는 가장 가까운 글자. 가를 수 없거나 어느 글자가 이 대상의 것인지 분명하지 않으면 undefined */
export function findNear(root: SemanticNode, ref: string, rivals: readonly string[], opts: FindNearOptions = {}): NearLabel | undefined {
  const path = pathTo(root, ref);
  if (!path) return undefined;
  const target = path.at(-1)!;
  const usable = (l: string): boolean => opts.usable?.(l) ?? true;
  const unique = (near: NearLabel): boolean => !rivals.some((r) => isNear(root, r, near));
  const onPath = new Set(path);
  // 대상을 감싼 노드는 역할이 같아도 경쟁자가 아니다(누를 수 있는 셀 안의 버튼)
  const hasRole = (n: SemanticNode): boolean => (!onPath.has(n) && n.role === target.role) || (n.children ?? []).some(hasRole);
  for (let up = 1; up <= Math.min(MAX_NEAR_UP, path.length - 1) && !crossesScroll(path, up); up++) {
    const group = path[path.length - 1 - up]!;
    // 같은 역할이 하나뿐인 묶음 = 행. 둘 이상이면 납작한 목록일 수 있어 자리(offset)까지 본다
    if (isRow(path, up) && !hasRole(group)) {
      // 감싼 노드의 이름은 안의 글자를 이어 붙인 것이라(시각·부제가 섞임) 뒤로 미룬다
      const found = labelsIn(group, target).filter((l) => usable(l.label));
      const labels = [...found.filter((l) => !onPath.has(l.node)), ...found.filter((l) => onPath.has(l.node)).toReversed()].map((l) => l.label);
      const label = [...labels.filter((l) => opts.prefer?.(l)), ...labels].find((l) => unique({ label: l, up }));
      if (label !== undefined) return { label, up };
      continue;
    }
    const at = group.children!.indexOf(path[path.length - up]!);
    /** 한쪽으로 가며 만나는 글자들. 같은 역할의 다른 노드를 만나면 그 너머는 남의 것이다 */
    const side = (step: 1 | -1): Array<{ near: NearLabel; node: SemanticNode }> => {
      const out: Array<{ near: NearLabel; node: SemanticNode }> = [];
      for (let d = 1; d <= MAX_NEAR_OFFSET; d++) {
        const sibling = group.children![at - step * d];
        if (!sibling || hasRole(sibling)) break;
        for (const l of labelsIn(sibling)) if (usable(l.label)) out.push({ near: { label: l.label, up, offset: step * d }, node: l.node });
      }
      return out.filter((c) => unique(c.near));
    };
    const before = side(1), after = side(-1);
    // 버튼 앞의 글자와 뒤의 글자(다음 행의 이름) 중 어느 쪽이 짝인지: 목표에 나온 쪽, 아니면 같은 줄에 그려진 쪽. 둘 다거나 둘 다 아니면 짐작하지 않는다
    const sameLine = (n: SemanticNode): boolean => { const a = target.rect, b = n.rect; return !!a && !!b && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > Math.min(a.height, b.height) / 2; };
    for (const test of [(c: { near: NearLabel }) => opts.prefer?.(c.near.label) ?? false, (c: { node: SemanticNode }) => sameLine(c.node)]) {
      const b = before.find(test), a = after.find(test);
      if (b && !a) return b.near;
      if (a && !b) return a.near;
    }
  }
  return undefined;
}

function rectContains(outer: NonNullable<SemanticNode['rect']>, inner: NonNullable<SemanticNode['rect']>): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/**
 * 트리에서 질의에 맞는 노드를 문서 순서(DFS)로 돌려준다. within 은 그 ref 의 자손(자기 자신 제외)으로 제한하고,
 * 자손에서 못 찾으면 scope 의 rect 안에 완전히 놓인 노드로 다시 찾는다(bounds 체이닝 fallback, specs/0001: 오버레이·커스텀
 * 레이아웃은 시각적 포함이 트리 중첩과 다르다). nth 는 within·near 적용 뒤의 결과에서 0부터 세는 문서 순서 인덱스다(범위 밖이면 빈 배열).
 */
export function locateInTree(root: SemanticNode, query: LocatorQuery): SemanticNode[] {
  let out: SemanticNode[] = [];
  if (query.within === undefined) {
    const walk = (n: SemanticNode): void => {
      if (matchesQuery(n, query)) out.push(toLocated(n));
      for (const c of n.children ?? []) walk(c);
    };
    walk(root);
  } else {
    const scope = findNodeByRef(root, query.within);
    if (!scope) return [];
    const descendants = (n: SemanticNode): void => {
      for (const c of n.children ?? []) {
        if (matchesQuery(c, query)) out.push(toLocated(c));
        descendants(c);
      }
    };
    descendants(scope);
    if (out.length === 0 && scope.rect) {
      // scope 의 조상은 rect 가 같아도 "안에 있는" 것이 아니므로 뺀다
      const ancestors = new Set<string>();
      const markPath = (n: SemanticNode, path: SemanticNode[]): boolean => {
        if (n.ref === scope.ref) { for (const a of path) ancestors.add(a.ref); return true; }
        return (n.children ?? []).some((c) => markPath(c, [...path, n]));
      };
      markPath(root, []);
      const bounds = scope.rect;
      const byBounds = (n: SemanticNode): void => {
        if (n.ref !== scope.ref && !ancestors.has(n.ref) && n.rect && rectContains(bounds, n.rect) && matchesQuery(n, query)) out.push(toLocated(n));
        for (const c of n.children ?? []) byBounds(c);
      };
      byBounds(root);
    }
  }
  if (query.near) { const near = query.near; out = out.filter((n) => isNear(root, n.ref, near)); }
  if (query.nth !== undefined) {
    const picked = out[query.nth];
    out = picked ? [picked] : [];
  }
  return out;
}
