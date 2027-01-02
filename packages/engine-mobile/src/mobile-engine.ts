// 러너 Engine 계약의 모바일 구현. 디바이스 레이어 JSON-RPC(device.dump.ui/snapshot/io.*/apps.*)만 쓴다.
// 설계: specs/0002-engine-contract.md, 티켓 .scratch/runner-locator/issues/02-*.md
import {
  CHECKABLE_ROLES, describeSystemAlert, EngineError, findNodeByRef, isChecked, isInSystemAlert, locateInTree, NODE_ACTIONS, parseScrollArg, redactTree, SCROLLABLE_ROLES, systemAlertOf,
  type ScrollDirection, type DeviceButton, type Engine, type LocatorQuery, type NodeAction, type Observation, type ObserveOptions, type SemanticNode, type SettledAction, type SettledOptions, type SettledScreen, type SnapshotResult,
} from '@sinclair/protocol';
import type { ActResult, DeviceAct, DeviceLogsResult, DeviceRpcParams, ForegroundAppResult, KeyboardResult, ScreenshotResult, SystemUi, SystemUiResult } from '@sinclair/protocol';
import { RPC_ERRORS } from '@sinclair/device-layer';
import { DeviceRpcError, DeviceRpcTransportError, type DeviceRpc } from './rpc.ts';

export interface MobileEngineOptions {
  deviceId: string;
  /** session.open/restart 가 실행할 앱. 없으면 session.open 은 홈으로 간다 */
  appId?: string;
  /** 노드 rect 가 두 번 연속 같아질 때까지 기다리는 상한(ms). 전환·스크롤 애니메이션은 보통 300~500ms */
  stabilityTimeoutMs?: number;
  /** 안정화 재확인 간격(ms) */
  stabilityPollMs?: number;
  /** 화면을 바꿀 수 있는 액션(탭·키·스크롤·뒤로) 뒤 트리가 바뀌기를 기다리는 상한(ms). 안 바뀌는 액션은 이만큼 늦어진다. 0 이면 기다리지 않는다 */
  settleChangeMs?: number;
  /** 앱 실행(session.open·restart) 뒤 화면이 잠잠해지기를 기다리는 전체 상한(ms). 스플래시·로딩을 지나 첫 화면까지. 0 이면 기다리지 않는다 */
  launchSettleMs?: number;
  /** 동작 뒤 화면 본문이 아직 비어 있을 때(갓 열린 WebView 등) 내용을 기다리는 상한(ms). 0 이면 기다리지 않는다 */
  blankWaitMs?: number;
  /** 롱프레스·스와이프 기본 시간(ms). Android 롱프레스 기준 500ms 보다 넉넉히 */
  longPressMs?: number;
  swipeMs?: number;
}

const DEFAULT_STABILITY_TIMEOUT_MS = 2_000;
const DEFAULT_STABILITY_POLL_MS = 100;
/** 방금 읽은 화면을 위치 확인의 첫 표본으로 쓰는 나이 상한(ms). 부른 쪽이 읽고 곧바로 누르는 경우만 — iPhone 은 화면 한 번 읽기가 약 0.4초다 */
const REUSE_ROOT_MS = 200;
/** 실기기 화면 전환은 탭 뒤 보통 100~300ms 안에 트리에 나타난다. 그보다 넉넉히 */
const DEFAULT_SETTLE_CHANGE_MS = 1_000;
/** 앱 실행: 콜드 스타트는 수 초가 걸린다. 상한을 넘으면 그때 화면으로 넘어간다(실패 아님) */
const DEFAULT_LAUNCH_SETTLE_MS = 8_000;
/** 앱 실행: 다른 화면에서 띄우면 보통 300ms 안에 바뀐다. 이만큼 안 바뀌면 이미 떠 있던 앱으로 본다 */
const LAUNCH_CHANGE_MS = 1_500;
/** 앱 실행: 스플래시가 잠깐 멈춰 있다가 바뀌기도 해서, 이만큼 안 바뀌어야 다 떴다고 본다 */
const LAUNCH_QUIET_MS = 500;
/** 앱 실행: 본문이 빈 화면은 실행 상한의 이만큼까지(기본 12초) */
const LAUNCH_BLANK_FACTOR = 1.5;
/** 갓 열린 WebView 의 내용은 탭 뒤 2~5초에 왔다(실기 SM-F936N). 그 전의 빈 틀을 본 에이전트는 잘못 들어온 줄 알고 되돌아가기를 되풀이했다 */
const DEFAULT_BLANK_WAIT_MS = 6_000;
/** WebView 도 없이 머리글만 있는 화면은 짧게만 기다린다: 그림·지도처럼 원래 글자가 없는 화면일 수 있다 */
const BLANK_FRAME_WAIT_MS = 1_500;
/** 화면 위쪽 이만큼은 머리글로 본다(높이 비율) */
const HEADER_FRACTION = 0.15;
/**
 * act(헬퍼가 화면 이벤트로 기다림): 이만큼 이벤트가 없으면 잠잠한 것. Compose 는 내용이 바뀐 이벤트를 100ms 쯤 모아 보내서 그보다 길어야 전환 중간을 끝으로 보지 않는다.
 * 처음 보는 화면은 더 오래 본다. 실기에서 잰 값이 아니다 — 재 보고 맞춘다(.scratch/screen-graph/issues/06-fast-explore.md)
 */
const QUIET_MS = 150;
const STEADY_QUIET_MS = 250;
/** 본문이 빈 화면을 기다릴 때 한 번에 맡기는 시간. 헬퍼 한 번의 상한(4.5초)보다 짧게 */
const BLANK_STEP_MS = 1_000;
const DEFAULT_LONG_PRESS_MS = 800;
/** 스와이프 한 번의 시간. 너무 빠르면 플링(관성)으로, 너무 느리면 드래그로 해석된다. adb shell input swipe 의 관례값 */
const DEFAULT_SWIPE_MS = 300;
/** 스크롤 한 번에 움직이는 비율(노드 높이·너비 기준). 가장자리 관성을 피하려고 40%씩 */
const SCROLL_FRACTION = 0.4;
/** 찾는 스크롤(`:slow`, scroll_to): 끝점에서 멈췄다 떼어 관성 없이 민 만큼만 움직인다(실기 SM-F936N: 1.2초로 천천히 밀어도 146px 를 더 가고 1.9초 뒤에 멈췄다. 멈췄다 떼면 0.5초). 한 번에 화면의 약 60% 라 항목을 건너뛰지 않는다 */
const SLOW_SCROLL_FRACTION = 0.3;
const HELD_SWIPE = { durationMs: 300, holdMs: 150 };
/** scroll_to 가 미는 횟수 상한. 트리에 있는 노드는 화면 가까이에 있다(Android 는 안 보이는 노드를 싣지 않는다) */
const MAX_SCROLL_TO = 20;
/** scroll_to 한 번의 최소 거리(목록 높이·너비 비율): 너무 짧으면 드래그로 인식되지 않는다 */
const MIN_SCROLL_TO_FRACTION = 0.1;

/** 이 엔진이 지원하는 액션. drag/select 는 디바이스 RPC 에 대응이 없다 */
const MOBILE_ACTIONS: readonly NodeAction[] = NODE_ACTIONS.filter((a) => a !== 'drag' && a !== 'select');
const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox']);
/** 하나라도 있으면 로딩 화면이 아니다. slider 는 넣지 않는다: Android 의 진행 표시(ProgressBar)도 slider 로 온다 — 움직일 수 있는 것만 센다(isBodyControl) */
const BODY_CONTROLS: ReadonlySet<string> = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'menuitem', 'option', ...EDITABLE_ROLES]);
const isBodyControl = (n: SemanticNode): boolean => BODY_CONTROLS.has(n.role) || (n.role === 'slider' && n.adjustable === true);
/** secure 칸(값이 보이지 않음)을 비울 때 보내는 지우기 키 수 — 비밀번호·PIN 길이를 넉넉히 덮는다 */
const SECURE_CLEAR_KEYS = 64;

/** press 의 키 이름 → Android 키코드. 그 외는 KEYCODE_ 접두사를 붙여 그대로 보낸다 */
const KEY_CODES: Record<string, string> = {
  Enter: 'KEYCODE_ENTER', Back: 'KEYCODE_BACK', Tab: 'KEYCODE_TAB', Escape: 'KEYCODE_ESCAPE', Delete: 'KEYCODE_DEL',
  Backspace: 'KEYCODE_DEL', Home: 'KEYCODE_HOME', Space: 'KEYCODE_SPACE', ArrowUp: 'KEYCODE_DPAD_UP', ArrowDown: 'KEYCODE_DPAD_DOWN',
  ArrowLeft: 'KEYCODE_DPAD_LEFT', ArrowRight: 'KEYCODE_DPAD_RIGHT',
};

/** ref 가 dump 마다 바뀌어도 같은 노드를 다시 찾기 위한 기술자 */
interface Descriptor { role: string; testId?: string; name?: string; text?: string; placeholder?: string; /** 마지막으로 본 자리 — 비교에는 쓰지 않고, 같은 기술자가 여럿일 때 가까운 것을 고른다 */ rect?: SemanticNode['rect'] }

function describe(n: SemanticNode): Descriptor {
  return {
    role: n.role,
    ...(n.testId !== undefined ? { testId: n.testId } : {}),
    ...(n.name !== undefined ? { name: n.name } : {}),
    ...(n.text !== undefined ? { text: n.text } : {}),
    ...(n.placeholder !== undefined ? { placeholder: n.placeholder } : {}),
    ...(n.rect ? { rect: n.rect } : {}),
  };
}

/** 화면을 차지한 앱: 노드 testId(resource-id `패키지:id/이름`)의 패키지 중 가장 많은 것. 모르면 undefined */
function foregroundPackage(root: SemanticNode): string | undefined {
  const count = new Map<string, number>();
  forEachNode(root, (n) => { const m = /^([\w.]+):id\//.exec(n.testId ?? ''); if (m) count.set(m[1]!, (count.get(m[1]!) ?? 0) + 1); });
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** 화면 정체 비교용: 노드마다 역할·이름·testId(문서 순서). 글자·값·rect 는 넣지 않는다(시계·카운트다운·애니메이션) */
function screenSignature(root: SemanticNode): string {
  const parts: string[] = [];
  forEachNode(root, (n) => { parts.push(`${n.role}|${n.name ?? ''}|${n.testId ?? ''}`); });
  return parts.join('\n');
}

/** 화면 정체 + 노드의 자리: 스크롤이 내용을 움직였는지 */
function placeSignature(root: SemanticNode): string {
  const parts: string[] = [];
  forEachNode(root, (n) => { parts.push(`${n.role}|${n.name ?? ''}|${n.testId ?? ''}|${n.rect?.x},${n.rect?.y},${n.rect?.width},${n.rect?.height}`); });
  return parts.join('\n');
}

/**
 * 본문이 아직 없는 화면인가. 'loading' = 큰 WebView(없으면 화면 전체)에 조작할 것이 없고 글자가 하나 이하(로딩 안내), 'frame' = 머리글 아래에 글자·이름이 하나도 없음.
 * 'cover' = 이름 있는 묶음이 화면을 다 덮고 그 밖에는 머리글 자리의 것(배너)뿐.
 * 묶음 이름과 그 안의 글자가 같으면 글 하나로 세고, 진행 표시(slider)의 값은 세지 않는다. 화면을 덮지 않는 작은 창(말풍선)은 기다려도 바뀌지 않는다.
 * 이름 하나가 그림의 것이면 사진 보기일 수 있어 'frame' 으로 짧게만 기다린다.
 */
function blankBody(root: SemanticNode): 'loading' | 'cover' | 'frame' | undefined {
  if (!root.children?.length) return 'frame'; // 창이 바뀌는 사이: 활성 창이 없으면 크기도 모르는 노드 하나만 온다
  const screen = root.rect;
  if (!screen || screen.width * screen.height <= 0) return undefined;
  const label = (n: SemanticNode): string => (n.name ?? n.text ?? n.value ?? n.placeholder ?? '').trim();
  const says = (n: SemanticNode): boolean => !!label(n);
  const speaks = (n: SemanticNode): boolean => n.role !== 'slider' && says(n);
  const operable = (n: SemanticNode): boolean => isBodyControl(n) || SCROLLABLE_ROLES.has(n.role);
  let web: SemanticNode | undefined, body = false;
  forEachNode(root, (n) => {
    if (n.role === 'webview' && n.rect && n.rect.width * n.rect.height >= (screen.width * screen.height) / 4) web ??= n;
    if (says(n) && n.rect && n.rect.y + n.rect.height / 2 > screen.y + screen.height * HEADER_FRACTION) body = true;
  });
  if (!web && !body) return 'frame';
  if (!web && screen.x > 0 && screen.y > 0) return undefined;
  const inHeader = (n: SemanticNode): boolean => !!n.rect && n.rect.y + n.rect.height / 2 <= screen.y + screen.height * HEADER_FRACTION;
  const covers = (n: SemanticNode): boolean => n.role === 'group' && !!n.rect && n.rect.width * n.rect.height >= screen.width * screen.height * 0.95;
  if (!web) {
    const below: SemanticNode[] = [];
    forEachNode(root, (n) => { if (n !== root && !inHeader(n) && (speaks(n) || operable(n))) below.push(n); });
    const first = below[0]; // 덮은 묶음은 그 안의 글자보다 먼저 온다
    if (first && says(first) && covers(first) && below.every((n) => !operable(n) && label(n) === label(first))) return 'cover';
  }
  const area = web ?? root;
  const words = new Map<string, SemanticNode>();
  let controls = 0;
  forEachNode(area, (n) => {
    if (n === area) return;
    if (speaks(n)) words.set(label(n), n);
    if (isBodyControl(n) || (!web && SCROLLABLE_ROLES.has(n.role))) controls++; // 스크롤 영역이 있으면 내용이 온 것이다
  });
  if (words.size > 1 || controls > 0) return undefined;
  return !web && [...words.values()][0]?.role === 'image' ? 'frame' : 'loading';
}

function sameDescriptor(a: Descriptor, b: Descriptor): boolean {
  return a.role === b.role && a.testId === b.testId && a.name === b.name && a.text === b.text && a.placeholder === b.placeholder;
}

function sameRect(a: SemanticNode['rect'], b: SemanticNode['rect']): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function forEachNode(root: SemanticNode, visit: (n: SemanticNode) => void): void {
  visit(root);
  for (const c of root.children ?? []) forEachNode(c, visit);
}

/** scroll 방향 → 손가락 이동 벡터(내용이 그 방향으로 드러나도록 반대로 스와이프) */
const SCROLL_VECTORS: Record<ScrollDirection, { dx: number; dy: number }> = {
  down: { dx: 0, dy: -1 }, up: { dx: 0, dy: 1 }, left: { dx: 1, dy: 0 }, right: { dx: -1, dy: 0 },
};

type Rect = NonNullable<SemanticNode['rect']>;

/** 두 자리 중심 사이 거리(맨해튼). 자리를 모르면 가장 멀다 */
function distance(a: Rect | undefined, b: Rect | undefined): number {
  return a && b ? Math.abs(a.x + a.width / 2 - b.x - b.width / 2) + Math.abs(a.y + a.height / 2 - b.y - b.height / 2) : Infinity;
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

/** 루트에서 그 노드까지의 조상(노드 자신은 빼고, 바깥 → 안쪽) */
function ancestorsOf(root: SemanticNode, target: SemanticNode): SemanticNode[] {
  const walk = (n: SemanticNode, path: SemanticNode[]): SemanticNode[] | undefined => {
    if (n === target) return path;
    for (const c of n.children ?? []) { const found = walk(c, [...path, n]); if (found) return found; }
    return undefined;
  };
  return walk(root, []) ?? [];
}

/**
 * `scroll` 이 실제로 밀 노드. 스크롤되지 않는 묶음·글자를 받으면 그것을 담은 스크롤 영역이다 — 노드 높이만큼만 밀면 한 번에 몇십 px 씩만 가
 * 에이전트가 턴을 다 썼다(실기 SM-F936N, 높이 196px 묶음). 세로는 가장 높은 조상(본문), 가로는 가장 안쪽(카드 줄). 담은 영역이 없으면 노드 그대로.
 */
function scrollTargetOf(root: SemanticNode, node: SemanticNode, vertical: boolean): SemanticNode {
  if (node === root || SCROLLABLE_ROLES.has(node.role)) return node;
  const panes = ancestorsOf(root, node).filter((a) => a !== root && a.rect && SCROLLABLE_ROLES.has(a.role));
  return (vertical ? panes.reduce<SemanticNode | undefined>((best, a) => (!best || a.rect!.height > best.rect!.height ? a : best), undefined) : panes.at(-1)) ?? node;
}

/** 바로 보는 노드의 높이 상한(스크롤 영역 높이의 비율)과, 영역 끝에서 떨어져도 되는 거리(상태 표시줄 자리) */
const BAR_MAX_FRACTION = 0.2;
const BAR_EDGE_FRACTION = 0.1;
/**
 * 스크롤 영역 위에 떠서 위·아래 끝을 덮는 바(내비게이션 바·탭 바)를 뺀 보이는 세로 구간. iOS 는 목록이 화면 전체이고 바가 그 위를 덮어,
 * 바 밑의 행도 rect 로는 화면 안이다(실기 iPhone 17.6 설정 앱: 행이 내비게이션 바 밑에 멈췄다). 바는 역할로 가릴 수 없어(둘 다 group) 모양으로 본다:
 * 스크롤 영역의 자손도 조상도 아니고, 폭이 거의 같고, 얇고, 끝에 붙은 것.
 */
function clearSpan(root: SemanticNode, scroller: SemanticNode, area: Rect): { top: number; bottom: number } {
  let top = area.y, bottom = area.y + area.height;
  const visit = (n: SemanticNode): void => {
    if (n === scroller) return;
    const c = n.rect && intersect(n.rect, area);
    if (c && c.height > 1 && c.width >= area.width * 0.9 && n.rect!.height <= area.height * BAR_MAX_FRACTION) {
      const edge = area.height * BAR_EDGE_FRACTION;
      if (c.y - area.y <= edge) top = Math.max(top, c.y + c.height);
      else if (area.y + area.height - (c.y + c.height) <= edge) bottom = Math.min(bottom, c.y);
    }
    for (const k of n.children ?? []) visit(k);
  };
  visit(root);
  return { top, bottom };
}

/** 떠 있는 요소로 보는 높이 상한(스크롤 영역 높이의 비율). 더 크면 배경·투명한 묶음이라 피하지 않는다 */
const OVERLAY_MAX_FRACTION = 0.5;
/** 떠 있는 요소와 손가락 사이 여유(px) */
const OVERLAY_GAP = 8;
/** 세로줄 x 에서 떠 있는 요소(검색 막대·바·키보드)에 덮이지 않은 구간. 덮은 요소에 닿은 손가락은 목록을 밀지 못한다. 남는 곳이 너무 좁으면 영역 그대로 */
function openSpan(root: SemanticNode, scroller: SemanticNode, x: number): { top: number; bottom: number } {
  const area = scroller.rect!, mid = area.y + area.height / 2;
  let top = area.y, bottom = area.y + area.height;
  const visit = (n: SemanticNode): void => {
    if (n === scroller) return; // 목록 자신의 자손은 덮는 것이 아니다
    const c = n.rect && intersect(n.rect, area);
    if (c && c.height > 1 && x >= c.x && x < c.x + c.width && n.rect!.height <= area.height * OVERLAY_MAX_FRACTION) {
      if (c.y >= mid) bottom = Math.min(bottom, c.y - OVERLAY_GAP);
      else if (c.y + c.height <= mid) top = Math.max(top, c.y + c.height + OVERLAY_GAP);
    }
    for (const k of n.children ?? []) visit(k);
  };
  visit(root);
  return bottom - top >= area.height * MIN_SCROLL_TO_FRACTION * 2 ? { top, bottom } : { top: area.y, bottom: area.y + area.height };
}

/**
 * 노드를 완전히 보이게 하려면 어디를 어느 쪽으로 얼마나 밀지. 이미 다 보이면 undefined.
 * 아래쪽 끝에 딱 붙은 노드는 잘린 것일 수 있다(Android 는 rect 를 보이는 부분으로 자른다) → 조금 더 민다.
 * 위쪽 끝에 붙은 것은 밀지 않는다: 목록 처음에서 아래로 당기면 새로고침이 된다.
 */
function scrollNeeded(root: SemanticNode, node: SemanticNode): { area: Rect; direction: ScrollDirection; distance: number } | undefined {
  const r = node.rect;
  const screen = root.rect;
  if (!r || !screen) return undefined;
  const boxes = ancestorsOf(root, node).filter((a) => a !== root && a.rect && SCROLLABLE_ROLES.has(a.role)).map((a) => ({ node: a, rect: intersect(a.rect!, screen) })).filter((a) => a.rect.width > 0 && a.rect.height > 0);
  const scrollers = boxes.map((b) => b.rect);
  // 세로는 가장 높은 스크롤 조상(본문), 가로는 가장 안쪽(카드 줄)이 움직인다
  const tall = scrollers.reduce<Rect>((best, a) => (a.height > best.height ? a : best), scrollers[0] ?? screen);
  const inner = scrollers.at(-1) ?? screen;
  const owner = boxes.find((b) => b.rect === tall)?.node;
  const clear = owner ? clearSpan(root, owner, tall) : { top: tall.y, bottom: tall.y + tall.height };
  const bottom = r.y + r.height, areaBottom = clear.bottom;
  if (r.height < clear.bottom - clear.top) {
    if (bottom > areaBottom) return { area: tall, direction: 'down', distance: bottom - areaBottom + tall.height * MIN_SCROLL_TO_FRACTION };
    if (bottom === areaBottom && scrollers.length > 0 && areaBottom === tall.y + tall.height) return { area: tall, direction: 'down', distance: tall.height * MIN_SCROLL_TO_FRACTION };
    if (r.y < clear.top) return { area: tall, direction: 'up', distance: clear.top - r.y };
  }
  if (r.width < inner.width) {
    if (r.x + r.width > inner.x + inner.width) return { area: inner, direction: 'right', distance: r.x + r.width - inner.x - inner.width };
    if (r.x < inner.x) return { area: inner, direction: 'left', distance: inner.x - r.x };
  }
  return undefined;
}

/** 가운데가 화면(루트) 밖인가 */
function offScreen(root: SemanticNode, n: SemanticNode): boolean {
  const s = root.rect;
  if (!s || !n.rect || n.rect.width <= 0 || n.rect.height <= 0) return false;
  const c = center(n);
  return c.x < s.x || c.y < s.y || c.x >= s.x + s.width || c.y >= s.y + s.height;
}

function center(n: SemanticNode): { x: number; y: number } {
  const r = n.rect;
  if (!r || r.width <= 0 || r.height <= 0) throw new EngineError('not-actionable', `화면 위치가 없는 노드: ${n.ref}`, { ref: n.ref });
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
}

export function createMobileEngine(rpc: DeviceRpc, options: MobileEngineOptions): Engine {
  const { deviceId } = options;
  const stabilityTimeoutMs = options.stabilityTimeoutMs ?? DEFAULT_STABILITY_TIMEOUT_MS;
  const stabilityPollMs = options.stabilityPollMs ?? DEFAULT_STABILITY_POLL_MS;
  const settleChangeMs = options.settleChangeMs ?? DEFAULT_SETTLE_CHANGE_MS;
  const launchSettleMs = options.launchSettleMs ?? DEFAULT_LAUNCH_SETTLE_MS;
  const longPressMs = options.longPressMs ?? DEFAULT_LONG_PRESS_MS;
  const swipeMs = options.swipeMs ?? DEFAULT_SWIPE_MS;
  const blankWaitMs = options.blankWaitMs ?? DEFAULT_BLANK_WAIT_MS;
  /** 기다려도 본문이 비어 있던 화면(그림·지도 등): 본문 있는 화면을 다시 볼 때까지 기다리지 않는다 */
  let blankForGood = false;
  const descriptors = new Map<string, Descriptor>();
  let closed = false;
  /** 마지막으로 연 앱: 실패했을 때 그 앱의 로그를 본다(열리다 죽을 수 있어 실행 전에 적는다) */
  let lastApp: string | undefined;

  function assertOpen(): void {
    if (closed) throw new EngineError('engine-closed', `엔진이 dispose 됐다(${deviceId})`);
  }

  /** 디바이스 레이어 오류 → EngineError. 기기·헬퍼 문제는 device-unavailable, 파라미터 거부(비ASCII 등)는 not-actionable */
  async function call<M extends Parameters<DeviceRpc['call']>[0]>(method: M, params: Parameters<DeviceRpc['call']>[1]): Promise<unknown> {
    lastRootAt = undefined;
    try {
      return await rpc.call(method, params as never);
    } catch (e) {
      if (e instanceof DeviceRpcError) {
        if (e.code === RPC_ERRORS.deviceNotFound || e.code === RPC_ERRORS.helperUnavailable) {
          throw new EngineError('device-unavailable', `기기 ${deviceId}: ${e.message}`, { method, rpcCode: e.code });
        }
        if (e.code === RPC_ERRORS.invalidParams) throw new EngineError('not-actionable', `기기 ${deviceId}: ${e.message}`, { method, rpcCode: e.code });
        throw new EngineError('device-error', `기기 ${deviceId}: ${method} 실패: ${e.message}`, { method, rpcCode: e.code });
      }
      if (e instanceof DeviceRpcTransportError) throw new EngineError('device-unavailable', `기기 ${deviceId}: ${e.message}`, { method });
      throw e;
    }
  }

  /**
   * dump 의 ref → 기술자. 지우지 않고 덮어쓴다: locate 와 perform 사이에 다른 dump 가 끼어도(같은 호출자의 자동 대기 등)
   * 이전 ref 의 기술자가 남아 재매핑된다. ref 는 DFS 번호라 덮어쓰기로 크기가 유지된다. 엔진은 한 번에 한 호출자만 전제한다.
   */
  function remember(root: SemanticNode): void {
    forEachNode(root, (n) => descriptors.set(n.ref, describe(n)));
  }

  /** 가장 최근 dump. 액션 뒤 화면 변화를 잴 기준이 된다 */
  let lastRoot: SemanticNode | undefined;
  let screenReads = 0;
  /** lastRoot 를 다 읽은 시각. 그 뒤 기기에 다른 일을 시켰으면 undefined */
  let lastRootAt: number | undefined;

  /** 앞 화면 앱·키보드. 기기가 모르거나 묻지 못하면 뺀다 — 부르는 쪽이 모르는 화면으로 다룬다 */
  async function foreground(): Promise<NonNullable<Observation['foreground']>> {
    const app = (await call('device.apps.foreground', { deviceId }).catch(() => undefined) as ForegroundAppResult | undefined)?.appId;
    const shown = (await call('device.io.keyboard', { deviceId }).catch(() => undefined) as KeyboardResult | undefined)?.shown;
    return { ...(app ? { app } : {}), ...(typeof shown === 'boolean' ? { keyboardShown: shown } : {}) };
  }

  /** 상태 표시줄·내비게이션 막대·키보드. 자리를 모르면 던진다: 덮지 않은 시계가 그림에 남으면 매번 다르다고 나온다 */
  async function systemUi(): Promise<SystemUi> {
    const { system } = (await call('device.screen.system', { deviceId })) as SystemUiResult;
    if (!system) throw new EngineError('unsupported-action', `기기 ${deviceId}: 상태 표시줄의 자리를 읽지 못해 화면 그림을 견줄 수 없음`);
    return system;
  }

  async function dump(): Promise<SemanticNode> {
    screenReads++;
    const root = (await call('device.dump.ui', { deviceId })) as SemanticNode;
    remember(root);
    lastRoot = root;
    lastRootAt = Date.now();
    return root;
  }

  /**
   * 화면을 바꿀 수 있는 액션 뒤: 트리가 액션 전과 달라질 때까지(상한 changeMs), 달라졌으면 quietMs 동안 더 바뀌지 않을 때까지(전체 상한 totalMs) 기다린다.
   * 실기기는 탭 직후 관찰에 옛 화면이 보여 에이전트가 같은 탭을 반복했고, 앱 실행 직후 관찰에는 곧 사라질 실행 중 화면이 보였다.
   * 비교는 노드의 역할·이름·testId 만 — 재생 시간·광고 카운트다운 같은 글자, 애니메이션 rect 는 보지 않는다(그것 때문에 상한까지 기다리지 않게).
   * places 는 관성 없는 스크롤 뒤에만: 자리 변화도 바뀐 것으로 본다(새 이름이 드러나지 않은 스크롤에서 상한까지 기다리지 않게). 자리가 끝없이 바뀌는 화면은 changeMs 까지만 본다.
   * 잠잠해졌는데 본문이 비어 있으면(blankBody) 내용이 뜰 때까지 따로 blankWaitMs 까지 더 기다린다.
   * 상한에 닿아도 실패가 아니다.
   */
  async function settleAfter(before: SemanticNode | undefined, limits: { changeMs: number; totalMs: number; quietMs: number; places?: boolean; /** 본문이 빈 화면을 기다리는 상한(종류와 상관없이). 없으면 종류마다 */ blankMs?: number } = { changeMs: settleChangeMs, totalMs: stabilityTimeoutMs, quietMs: 0 }): Promise<void> {
    if (!before || limits.changeMs <= 0 || limits.totalMs <= 0) return;
    const start = Date.now();
    let prev = screenSignature(before);
    let prevPlaces = limits.places ? placeSignature(before) : '';
    let changed = !before.children?.length; // 활성 창이 없던 순간이 기준이면 비교할 화면이 없다
    let lastChange = start;
    let blank: ReturnType<typeof blankBody>;
    const waitsBlank = (): boolean => {
      if (!blank || !changed || blankForGood) return false;
      if (Date.now() - start < (limits.blankMs ?? (blank === 'cover' ? 2 * blankWaitMs : blank === 'loading' ? blankWaitMs : Math.min(blankWaitMs, BLANK_FRAME_WAIT_MS)))) return true;
      blankForGood = true;
      return false;
    };
    while (Date.now() - start < limits.totalMs || waitsBlank()) {
      await new Promise((r) => setTimeout(r, stabilityPollMs));
      const root = await dump();
      blank = blankBody(root);
      if (!blank) blankForGood = false;
      const sig = screenSignature(root);
      const places = limits.places && Date.now() - start < limits.changeMs ? placeSignature(root) : prevPlaces;
      if (sig !== prev || places !== prevPlaces) { prevPlaces = places; changed = true; prev = sig; lastChange = Date.now(); continue; }
      if (!changed) { if (Date.now() - start >= limits.changeMs) return; continue; }
      if (waitsBlank()) continue;
      if (Date.now() - lastChange >= limits.quietMs) return; // 바뀐 뒤 한 번 이상 같은 화면 + 조용한 시간
    }
  }

  /** 앱 실행 뒤: 스플래시·로딩을 지나 잠잠해질 때까지. 본문이 빈 화면은 시작 화면일 때가 많아 더 길게 기다린다(실기: 내용이 켠 뒤 4.6~7.9초에 왔다) */
  const settleLaunch = (before: SemanticNode) => { blankForGood = false; return settleAfter(before, { changeMs: Math.min(LAUNCH_CHANGE_MS, launchSettleMs), totalMs: launchSettleMs, quietMs: LAUNCH_QUIET_MS, blankMs: blankWaitMs && launchSettleMs * LAUNCH_BLANK_FACTOR }); };

  const appOrThrow = (target: string | undefined, what: string): string => {
    const appId = target ?? options.appId;
    if (!appId) throw new EngineError('unsupported-action', `${what} 에는 appId 가 필요하다`);
    lastApp = appId;
    return appId;
  };
  /** 종료된 앱을 띄운다. 종료 뒤 화면(런처 등)을 기준으로: 다시 띄운 앱이 종료 전 화면과 같아도 변화를 놓치지 않는다 */
  const relaunch = async (appId: string): Promise<void> => {
    const before = await dump();
    await call('device.apps.launch', { deviceId, appId });
    await settleLaunch(before);
  };
  /** 앱 데이터·권한 바꾸기: 그 기기·앱에서 안 되는 요청(파라미터 거부·미구현)은 기기 고장이 아니라 unsupported-action */
  const changeApp = async <M extends 'device.apps.clear' | 'device.apps.permissions'>(method: M, params: DeviceRpcParams[M]): Promise<void> => {
    try { await call(method, params); } catch (e) {
      const code = e instanceof EngineError ? e.details?.rpcCode : undefined;
      if (e instanceof EngineError && (code === RPC_ERRORS.invalidParams || code === RPC_ERRORS.methodNotFound)) throw new EngineError('unsupported-action', e.message, e.details);
      throw e;
    }
  };

  /** 새 dump 에서 ref 의 노드를 찾는다. 같은 ref 가 같은 기술자를 가리키면 그것, 아니면 기술자로 재탐색 */
  function resolveIn(root: SemanticNode, ref: string, desc: Descriptor | undefined): SemanticNode | undefined {
    const direct = findNodeByRef(root, ref);
    if (!desc) return direct;
    if (direct && sameDescriptor(describe(direct), desc)) return direct;
    // 같은 기술자의 노드가 여럿이면(같은 문구의 행 등) 마지막으로 본 자리에 가장 가까운 것 — 첫 노드를 고르면 다른 행을 누른다. 자리를 모르면 문서 순서 첫 노드
    let found: SemanticNode | undefined;
    forEachNode(root, (n) => { if (sameDescriptor(describe(n), desc) && (!found || distance(n.rect, desc.rect) < distance(found.rect, desc.rect))) found = n; });
    return found;
  }

  /** ref 를 현재 화면에서 다시 찾고, 좌표 액션이면 rect 가 두 번 연속 같을 때까지 기다린다. 부른 쪽이 방금 읽은 화면이 있으면 첫 표본으로 쓴다(마지막 표본은 늘 새로 읽은 화면) */
  async function resolveStable(ref: string, needsStableRect: boolean): Promise<SemanticNode> {
    const desc = descriptors.get(ref);
    const deadline = Date.now() + stabilityTimeoutMs;
    const recent = needsStableRect && lastRoot && lastRootAt !== undefined && Date.now() - lastRootAt <= REUSE_ROOT_MS ? lastRoot : undefined;
    let previous = recent && resolveIn(recent, ref, desc);
    if (previous) await new Promise((r) => setTimeout(r, stabilityPollMs));
    for (let fresh = 1; ; fresh++) {
      const node = resolveIn(await dump(), ref, desc);
      if (!node) throw new EngineError('not-found', `현재 화면에 없는 노드: ${ref}`, { ref, descriptor: desc });
      if (!needsStableRect) return node;
      if (previous && sameRect(previous.rect, node.rect)) return node;
      // 움직인다는 판정은 새로 읽은 표본 둘 이상을 비교한 뒤에만: dump 하나가 기한보다 느린 기기(복잡한 화면·다른 호출자와 줄 서기)에서 멈춘 노드를 거부하지 않게
      if (fresh >= 2 && Date.now() >= deadline) throw new EngineError('not-actionable', `노드가 계속 움직인다(${stabilityTimeoutMs}ms): ${ref}`, { ref, rect: node.rect });
      previous = node;
      await new Promise((r) => setTimeout(r, stabilityPollMs));
    }
  }

  /**
   * 입력이 트리에 보일 때까지(상한 stabilityTimeoutMs) 기다린다. 실기기(YouTube 검색창)는 입력 뒤 약 200ms 동안 값이 비어 보여,
   * 곧바로 관찰한 호출자(에이전트)가 빈 칸으로 알고 다시 입력했다. 끝내 안 보여도(앱이 글자를 바꾸거나 가림) 실패로 보지 않는다 —
   * 입력 자체는 성공했고, 판단은 다음 관찰을 보는 호출자 몫이다. secure 칸은 값이 나오지 않으니 기다리지 않는다.
   */
  async function settleTyped(before: SemanticNode, text: string): Promise<void> {
    if (!text || before.states?.secure) return;
    const ref = before.ref, desc = describe(before); // 부른 쪽의 ref 는 밀렸을 수 있고, 표(descriptors)는 그 뒤 dump 가 덮어썼다
    const prior = before.value ?? '';
    const deadline = Date.now() + stabilityTimeoutMs;
    while (Date.now() < deadline) {
      const now = resolveIn(await dump(), ref, desc);
      const v = now?.value ?? '';
      if (v.length > prior.length && v.includes(text)) return;
      await new Promise((r) => setTimeout(r, stabilityPollMs));
    }
  }

  /** clear 뒤 값이 빌 때까지(상한 stabilityTimeoutMs). 끝내 남으면 not-actionable — 덧붙이는 type 이 그 뒤에 이어 쓰면 틀린 값이 된다. secure 칸은 볼 수 없어 기다리지 않는다 */
  async function settleCleared(before: SemanticNode): Promise<void> {
    if (before.states?.secure) return;
    const ref = before.ref, desc = describe(before);
    const deadline = Date.now() + stabilityTimeoutMs;
    let left = before.value ?? '';
    while (Date.now() < deadline) {
      left = resolveIn(await dump(), ref, desc)?.value ?? '';
      if (!left) return;
      await new Promise((r) => setTimeout(r, stabilityPollMs));
    }
    throw new EngineError('not-actionable', `지운 뒤에도 칸에 ${left.length}자가 남음: ${ref}`, { ref });
  }

  /**
   * check·uncheck 의 탭 뒤 상태가 바뀔 때까지(상한 stabilityTimeoutMs). 노드가 사라지면(확인 대화상자·다음 화면·끝낸 할 일) 앱이 받은 것으로 본다.
   * 글자는 상태와 함께 바뀔 수 있어("꺼짐"→"켜짐") 먼저 역할·testId·이름과 자리로 찾고, 아직 안 바뀌었다는 판단은 글자까지 그대로인 노드로만 한다(그 자리로 올라온 다른 행이 아니게).
   */
  async function settleChecked(ref: string, before: SemanticNode, want: boolean): Promise<void> {
    const desc = describe(before);
    const nearest = (root: SemanticNode, fits: (n: SemanticNode) => boolean): SemanticNode | undefined => {
      let found: SemanticNode | undefined;
      forEachNode(root, (n) => { if (n.role === before.role && n.testId === before.testId && fits(n) && (!found || distance(n.rect, before.rect) < distance(found.rect, before.rect))) found = n; });
      return found;
    };
    const deadline = Date.now() + stabilityTimeoutMs;
    for (;;) {
      const root = await dump();
      const here = nearest(root, (n) => n.name === before.name);
      if (here && isChecked(here) === want) return;
      const same = nearest(root, (n) => sameDescriptor(describe(n), desc));
      if (!same || isChecked(same) === want) return;
      if (Date.now() >= deadline) throw new EngineError('not-actionable', `탭했지만 ${stabilityTimeoutMs}ms 안에 ${want ? '켜지지' : '꺼지지'} 않음: ${ref} (${before.role})`, { ref });
      await new Promise((r) => setTimeout(r, stabilityPollMs));
    }
  }

  /** 노드가 완전히 보일 때까지 필요한 쪽으로 천천히 민다. 더 움직이지 않으면(목록 끝) 가운데가 보이는 것으로 충분하다 */
  async function scrollTo(ref: string, first: SemanticNode): Promise<SemanticNode> {
    const desc = { ...describe(first) };
    let node = first;
    let full = false; // 짧게 밀어 안 움직인 뒤에는 최대 거리로 민다: 한 장씩 넘어가는 카드 줄은 짧은 스와이프를 제자리로 튕긴다
    for (let i = 0; ; i++) {
      const root = lastRoot!;
      const need = scrollNeeded(root, node);
      if (!need) return node;
      const c = center(node), a = need.area;
      const seen = c.x >= a.x && c.x < a.x + a.width && c.y >= a.y && c.y < a.y + a.height;
      const giveUp = (why: string): SemanticNode => { if (seen) return node; throw new EngineError('not-actionable', `${why} 화면 안으로 오지 않음: ${ref}`, { ref, rect: node.rect }); };
      if (i >= MAX_SCROLL_TO) return giveUp(`${MAX_SCROLL_TO}번 밀어도`);
      const v = SCROLL_VECTORS[need.direction];
      const span = v.dx ? a.width : a.height;
      const longest = 2 * SLOW_SCROLL_FRACTION * span;
      const length = full ? longest : Math.min(longest, Math.max(MIN_SCROLL_TO_FRACTION * span, need.distance));
      const half = Math.round(length / 2);
      const mid = { x: Math.round(a.x + a.width / 2), y: Math.round(a.y + a.height / 2) };
      await swipeBetween({ x: mid.x - v.dx * half, y: mid.y - v.dy * half }, { x: mid.x + v.dx * half, y: mid.y + v.dy * half }, HELD_SWIPE);
      // 멈춘 뒤의 자리로 판단한다. 스크롤 중에는 rect 가 계속 바뀐다
      let next: SemanticNode | undefined, prev: SemanticNode | undefined;
      const deadline = Date.now() + stabilityTimeoutMs;
      do {
        prev = next;
        if (prev) await new Promise((r) => setTimeout(r, stabilityPollMs));
        next = resolveIn(await dump(), ref, desc);
        if (!next) throw new EngineError('not-found', `스크롤하는 사이 사라진 노드: ${ref}`, { ref, descriptor: desc });
        desc.rect = next.rect;
      } while (!(prev && sameRect(prev.rect, next.rect)) && Date.now() < deadline);
      const moved = !sameRect(next.rect, node.rect);
      node = next;
      if (moved) continue;
      if (seen || length >= longest) return giveUp('목록 끝이라');
      full = true;
    }
  }

  /**
   * 칸을 탭해 포커스를 준다. 다른 칸에 포커스가 있었으면 떠날 때까지 기다린다: 글자·지우기 키는 포커스된 칸으로 가므로, 늦게 옮기는 앱(Chrome)에서 앞 칸에 붙는다.
   * 처음 보는 칸으로 옮겨 갔으면 그대로 간다(검색 상자를 누르면 새 검색 칸이 열리는 앱). 포커스를 알리지 않는 화면도 그대로 간다.
   */
  async function focusField(ref: string, node: SemanticNode): Promise<void> {
    const focusedIn = (root: SemanticNode): SemanticNode | undefined => { let f: SemanticNode | undefined; forEachNode(root, (n) => { if (n.states?.focused && EDITABLE_ROLES.has(n.role)) f ??= n; }); return f; };
    const prior = node.states?.focused ? undefined : focusedIn(lastRoot!);
    await tapAt(center(node));
    if (!prior) return;
    const was = describe(prior), desc = describe(node);
    const deadline = Date.now() + stabilityTimeoutMs;
    for (;;) {
      const root = await dump();
      const now = focusedIn(root);
      if (now && (now === resolveIn(root, ref, desc) || !sameDescriptor(describe(now), was))) return;
      if (Date.now() >= deadline) { if (!now) return; break; } // 옮기는 사이 잠깐 아무 칸에도 없을 수 있어 기한까지는 기다린다
      await new Promise((r) => setTimeout(r, stabilityPollMs));
    }
    // 두 칸을 구분할 수 없으면 잘못 본 것일 수 있어 막지 않는다
    if (!sameDescriptor(was, desc)) throw new EngineError('not-actionable', `탭했지만 포커스가 앞 칸에 남아 있어 입력하지 않음: ${ref}`, { ref, focused: was });
  }

  /** 시스템 알림창(iOS)이 떠 있으면 그 아래 앱은 입력을 받지 못한다: 보내면 아무 일 없이 성공한 것처럼 끝난다. 알림창 안의 노드는 된다 */
  function assertUncovered(root: SemanticNode, node?: SemanticNode): void {
    const alert = systemAlertOf(root);
    if (alert && !(node && isInSystemAlert(root, node.ref))) throw new EngineError('not-actionable', `시스템 알림창이 가림: ${describeSystemAlert(alert)}`, { ...(node ? { ref: node.ref } : {}), systemAlert: alert.name });
  }

  const tapAt = (p: { x: number; y: number }) => call('device.io.tap', { deviceId, x: p.x, y: p.y });
  const longPressAt = (p: { x: number; y: number }) => call('device.io.longpress', { deviceId, x: p.x, y: p.y, durationMs: longPressMs });
  const swipeBetween = (from: { x: number; y: number }, to: { x: number; y: number }, how: { durationMs: number; holdMs?: number } = { durationMs: swipeMs }) =>
    call('device.io.swipe', { deviceId, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, ...how });
  const keys = (names: string[]) => call('device.io.keys', { deviceId, keys: names });
  const button = (name: DeviceButton) => call('device.io.button', { deviceId, button: name });
  /** 키 이름 표에 있거나 KEYCODE_ 로 시작하는 것만 받는다. 오타를 기기 레이어까지 보내지 않는다 */
  const keyCode = (key: string): string => {
    const code = KEY_CODES[key] ?? (key.startsWith('KEYCODE_') ? key : undefined);
    if (!code) throw new EngineError('unsupported-action', `알 수 없는 키: ${key} (${Object.keys(KEY_CODES).join(', ')} 또는 KEYCODE_*)`, { key });
    return code;
  };

  /** 스크롤 한 번의 손가락 자리: 밀 곳은 넓은 스크롤 영역, 떠 있는 요소를 피해서 */
  function scrollGesture(node: SemanticNode, parsed: { direction: ScrollDirection; slow: boolean }): { from: { x: number; y: number }; to: { x: number; y: number } } {
    const v = SCROLL_VECTORS[parsed.direction];
    const pane = lastRoot ? scrollTargetOf(lastRoot, node, v.dy !== 0) : node;
    const r = pane.rect!, c = center(pane);
    const fraction = parsed.slow ? SLOW_SCROLL_FRACTION : SCROLL_FRACTION;
    const dx = Math.round(r.width * fraction) * v.dx, dy = Math.round(r.height * fraction) * v.dy;
    let y = c.y, half = dy;
    if (dy !== 0 && lastRoot) {
      const open = openSpan(lastRoot, pane, c.x);
      half = Math.sign(dy) * Math.min(Math.abs(dy), Math.floor((open.bottom - open.top) / 2));
      y = Math.round(Math.min(open.bottom - Math.abs(half), Math.max(open.top + Math.abs(half), c.y)));
    }
    return { from: { x: c.x - dx, y: y - half }, to: { x: c.x + dx, y: y + half } };
  }

  // ---- 한 번에 조작하고 보기(act, specs/0011) ----

  /** 이 기기가 device.io.act 를 모르면 다시 묻지 않는다 */
  let actUnknown = false;
  const codeOf = (e: unknown): unknown => (e instanceof EngineError ? e.details?.rpcCode : undefined);

  async function askAct(act: DeviceAct, limits: { changeMs: number; quietMs: number; totalMs: number; capture?: boolean; loose?: boolean }): Promise<ActResult | undefined> {
    if (actUnknown) return undefined;
    screenReads++;
    try { return (await call('device.io.act', { deviceId, act, ...limits })) as ActResult; } catch (e) {
      if (codeOf(e) !== RPC_ERRORS.methodNotFound) throw e;
      actUnknown = true;
      return undefined;
    }
  }

  /** 조작 뒤 본문이 비어 있으면 내용이 뜰 때까지(settleAfter 의 waitsBlank 와 같은 상한) */
  async function fillBlank(first: ActResult): Promise<ActResult> {
    const start = Date.now();
    let r = first;
    for (let blank = first.root && blankBody(first.root); blank; blank = r.root && blankBody(r.root)) {
      if (!first.changed || blankForGood) return r;
      const left = (blank === 'cover' ? 2 * blankWaitMs : blank === 'loading' ? blankWaitMs : Math.min(blankWaitMs, BLANK_FRAME_WAIT_MS)) - (Date.now() - start);
      if (left <= 0) { blankForGood = true; return r; }
      const next = await askAct({ kind: 'wait' }, { changeMs: Math.min(left, BLANK_STEP_MS), quietMs: QUIET_MS, totalMs: stabilityTimeoutMs });
      if (!next?.root) return r;
      r = { ...next, changed: true, ...(first.changedAfterMs !== undefined ? { changedAfterMs: first.changedAfterMs } : {}) };
    }
    blankForGood = false;
    return r;
  }

  async function settledAct(what: SettledAction, opts: SettledOptions): Promise<SettledScreen | undefined> {
    let act: DeviceAct;
    if (what.action === 'tap' || what.action === 'scroll') {
      const node = lastRoot && findNodeByRef(lastRoot, what.ref);
      if (!node?.rect || !lastRoot) return undefined;
      assertUncovered(lastRoot, node);
      if (node.states?.disabled) throw new EngineError('not-actionable', `비활성 노드: ${what.ref}`, { ref: what.ref });
      if (offScreen(lastRoot, node)) return undefined; // 먼저 화면 안으로 옮기는 것은 perform 이 한다
      if (what.action === 'tap') {
        center(node); // 크기 없는 노드를 거른다
        const { role, name, text, testId, rect } = node;
        act = { kind: 'tap', expect: { role, ...(name !== undefined ? { name } : {}), ...(text !== undefined ? { text } : {}), ...(testId !== undefined ? { testId } : {}), rect } };
      } else {
        const { from, to } = scrollGesture(node, { direction: 'down', slow: false });
        act = { kind: 'swipe', fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, durationMs: swipeMs };
      }
    } else {
      if (lastRoot) assertUncovered(lastRoot);
      act = { kind: what.action };
    }
    const waiting = what.action === 'wait';
    const known = lastRoot && screenSignature(lastRoot);
    let r: ActResult | undefined;
    try {
      r = await askAct(act, {
        changeMs: waiting ? what.changeMs ?? 0 : settleChangeMs, quietMs: opts.steady ? STEADY_QUIET_MS : QUIET_MS, totalMs: stabilityTimeoutMs,
        ...(opts.steady ? { capture: true } : {}), ...(opts.loose ? { loose: true } : {}),
      });
    } catch (e) {
      // 덮은 창(invalidParams → not-actionable)·없는 기기는 perform 처럼 던진다. 답을 받지 못한 것은 눌렸을 수 있어 다시 하지 않고 화면만 다시 본다
      if (!(e instanceof EngineError) || e.code !== 'device-error') throw e;
      if (waiting) return undefined;
      const seen = await engine.observe({ foreground: true });
      return { ...seen, outcome: 'done', changed: screenSignature(seen.root) !== known };
    }
    if (!r || r.outcome === 'refused') return undefined;
    if (r.outcome === 'done' && !waiting) r = await fillBlank(r);
    if (!r.root) return undefined;
    remember(r.root);
    lastRoot = r.root;
    lastRootAt = Date.now();
    const id = r.captureId;
    return {
      outcome: r.outcome === 'moved' ? 'moved' : 'done', changed: r.changed === true, ...(r.changedAfterMs !== undefined ? { changedAfterMs: r.changedAfterMs } : {}), root: redactTree(r.root),
      foreground: r.app === undefined && r.keyboardShown === undefined ? await foreground() : { ...(r.app !== undefined ? { app: r.app } : {}), ...(r.keyboardShown !== undefined ? { keyboardShown: r.keyboardShown } : {}) },
      // call 을 거치지 않는다: 그림을 받는 것은 기기의 화면을 바꾸지 않아 '방금 읽은 화면' 을 무르게 할 일이 아니다
      ...(id !== undefined ? { pixelsLater: async () => { const p = (await rpc.call('device.capture', { deviceId, id }).catch(() => null)) as ScreenshotResult | null; return p ? Buffer.from(p.base64, 'base64') : undefined; } } : {}),
    };
  }

  const engine: Engine = {
    name: 'mobile',
    spiVersion: 1,
    actions: MOBILE_ACTIONS,
    screenReads: () => screenReads,

    async observe(opts?: ObserveOptions): Promise<Observation> {
      assertOpen();
      if (!opts?.pixels) { const root = redactTree(await dump()); return { root, ...(opts?.foreground ? { foreground: await foreground() } : {}) }; }
      screenReads++;
      const snap = (await call('device.snapshot', { deviceId })) as SnapshotResult;
      remember(snap.root);
      lastRoot = snap.root; // act 가 이 화면의 ref 로 부른다
      return { root: redactTree(snap.root), pixels: Buffer.from(snap.screenshot.base64, 'base64'), atomic: snap.atomic, ...(opts.foreground ? { foreground: await foreground() } : {}), ...(opts.system ? { system: await systemUi() } : {}) };
    },

    async locate(query: LocatorQuery): Promise<SemanticNode[]> {
      assertOpen();
      return locateInTree(await dump(), query);
    },

    async perform(ref: string, action: NodeAction, arg?: string): Promise<void> {
      assertOpen();
      if (!MOBILE_ACTIONS.includes(action)) throw new EngineError('unsupported-action', `engine-mobile 은 ${action} 을 지원하지 않는다`, { action });
      let node = await resolveStable(ref, action !== 'press');
      assertUncovered(lastRoot!, node);
      if (node.states?.disabled) throw new EngineError('not-actionable', `비활성 노드: ${ref}`, { ref });
      // iOS 트리에는 화면 밖 노드도 있다: 그 좌표를 누르면 아무 일 없이 성공한 것처럼 끝난다 → 먼저 화면 안으로
      if (action !== 'press' && action !== 'scroll' && action !== 'scroll_to' && offScreen(lastRoot!, node)) node = await scrollTo(ref, node);
      switch (action) {
        case 'tap': { const before = lastRoot; await tapAt(center(node)); await settleAfter(before); return; }
        case 'double_tap': { const before = lastRoot; const p = center(node); await tapAt(p); await tapAt(p); await settleAfter(before); return; }
        case 'long_press': { const before = lastRoot; await longPressAt(center(node)); await settleAfter(before); return; }
        case 'type': {
          if (!EDITABLE_ROLES.has(node.role)) throw new EngineError('not-actionable', `편집할 수 없는 노드: ${ref} (${node.role})`, { ref });
          await focusField(ref, node);
          await call('device.io.text', { deviceId, text: arg ?? '' });
          await settleTyped(node, arg ?? '');
          return;
        }
        case 'clear': {
          // 기기 레이어에 '칸 비우기' 가 없어 키로: 탭해 포커스 → 커서를 끝으로(Android 는 탭한 자리에 커서가 놓인다) → 글자 수만큼 지우기 키 → 값이 비었는지 본다
          if (!EDITABLE_ROLES.has(node.role)) throw new EngineError('not-actionable', `편집할 수 없는 노드: ${ref} (${node.role})`, { ref });
          await focusField(ref, node);
          const count = node.states?.secure ? SECURE_CLEAR_KEYS : (node.value ?? '').length; // secure 칸은 길이를 모른다
          if (count === 0) return;
          await keys(['KEYCODE_MOVE_END', ...Array<string>(count).fill('KEYCODE_DEL')]);
          await settleCleared(node);
          return;
        }
        case 'check':
        case 'uncheck': {
          if (!CHECKABLE_ROLES.has(node.role)) throw new EngineError('not-actionable', `체크할 수 없는 노드: ${ref} (${node.role})`, { ref });
          const want = action === 'check';
          if (isChecked(node) === want) return; // 목표 상태다: 뒤집지 않는다
          if (!want && node.role === 'radio') throw new EngineError('not-actionable', `라디오는 끌 수 없다(다른 항목을 고른다): ${ref}`, { ref });
          await tapAt(center(node));
          await settleChecked(ref, node, want);
          return;
        }
        case 'press': { const before = lastRoot; await keys([keyCode(arg ?? 'Enter')]); await settleAfter(before); return; }
        case 'scroll_to': await scrollTo(ref, node); return;
        case 'scroll': {
          const parsed = parseScrollArg(arg);
          if (!parsed) throw new EngineError('not-actionable', `scroll 방향은 up/down/left/right 중 하나: ${arg}`, { ref, arg });
          const before = lastRoot;
          const { from, to } = scrollGesture(node, parsed);
          await swipeBetween(from, to, parsed.slow ? HELD_SWIPE : undefined);
          await settleAfter(before, { changeMs: settleChangeMs, totalMs: stabilityTimeoutMs, quietMs: 0, places: parsed.slow });
          return;
        }
        default:
          throw new EngineError('unsupported-action', `engine-mobile 은 ${action} 을 지원하지 않는다`, { action });
      }
    },

    async act(what, opts = {}) {
      assertOpen();
      return settledAct(what, opts);
    },

    async performAt(x, y, action, to) {
      assertOpen();
      const before = await dump(); // 좌표는 대상을 다시 찾아 확인할 수 없다: 지금 화면으로 본다
      assertUncovered(before);
      if (action === 'tap') await tapAt({ x, y });
      else if (action === 'long_press') await longPressAt({ x, y });
      else {
        if (!to) throw new EngineError('not-actionable', 'drag_to 에는 목적지 좌표가 필요하다');
        await swipeBetween({ x, y }, to);
      }
      await settleAfter(before);
    },

    keyboard: {
      type: async (text) => { assertOpen(); await call('device.io.text', { deviceId, text }); },
      press: async (key) => { assertOpen(); await keys([keyCode(key)]); },
      dismiss: async () => { assertOpen(); await button('back'); },
      // 모르면(null) false: dismiss 가 뒤로 버튼이라 키보드가 없는데 누르면 화면을 떠난다
      shown: async () => { assertOpen(); const r = (await call('device.io.keyboard', { deviceId })) as { shown: boolean | null }; return r.shown === true; },
    },

    session: {
      open: async (target) => {
        assertOpen();
        const appId = target ?? options.appId;
        lastApp = appId;
        const before = await dump();
        // 이미 그 앱이 화면을 차지하고 있으면 실행해도 화면이 안 바뀐다: 변화 대기 상한만큼 늦어지지 않게 건너뛴다
        if (appId) { await call('device.apps.launch', { deviceId, appId }); if (foregroundPackage(before) !== appId) await settleLaunch(before); }
        else { await button('home'); await settleAfter(before); }
      },
      back: async () => { assertOpen(); const before = await dump(); assertUncovered(before); await button('back'); await settleAfter(before); },
      // 앱에서 누르면 홈 화면의 마지막에 보던 페이지로 가고, 홈 화면에서 한 번 더 누르면 첫 페이지로 간다
      home: async () => {
        assertOpen();
        lastApp = undefined;
        for (let i = 0; i < 2; i++) { const before = await dump(); await button('home'); await settleAfter(before); }
      },
      restart: async (target) => {
        assertOpen();
        const appId = appOrThrow(target, 'restart');
        await call('device.apps.terminate', { deviceId, appId });
        await relaunch(appId);
      },
      openUrl: async (url) => {
        assertOpen();
        if (!/^[a-z][\w+.-]*:/i.test(url)) throw new EngineError('unsupported-action', `스킴이 없는 URL: ${url}`);
        const before = await dump();
        try { await call('device.url', { deviceId, url }); } catch (e) {
          // 스킴은 위에서 봤으니 파라미터 거부는 '이 기기는 URL 을 못 연다' 는 뜻이다(iOS)
          if (e instanceof EngineError && e.details?.rpcCode === RPC_ERRORS.invalidParams) throw new EngineError('unsupported-action', e.message, e.details);
          throw e;
        }
        await settleLaunch(before);
      },
      reset: async (target, o) => {
        assertOpen();
        const appId = appOrThrow(target, 'reset');
        await changeApp('device.apps.clear', { deviceId, appId });
        if (o?.permissions) await changeApp('device.apps.permissions', { deviceId, appId, permissions: o.permissions });
        await relaunch(appId);
      },
      setPermissions: async (permissions, target) => {
        assertOpen();
        const appId = appOrThrow(target, 'setPermissions');
        // 떠 있는 앱은 새 권한을 모르거나(허용) 시스템이 죽인다(거부): 종료한 채 바꾸고 처음 화면부터
        await call('device.apps.terminate', { deviceId, appId });
        await changeApp('device.apps.permissions', { deviceId, appId, permissions });
        await relaunch(appId);
      },
    },

    diagnostics: async ({ sinceMs }) => {
      assertOpen();
      return lastApp ? ((await call('device.logs', { deviceId, appId: lastApp, sinceMs })) as DeviceLogsResult) : undefined;
    },

    async dispose() {
      closed = true;
    },
  };
  return engine;
}
