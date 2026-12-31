// 웹 엔진(spec 0004): Chromium 한 개(설치된 Chrome 우선)를 엔진 계약으로. 관찰은 CDP 접근성 트리 + DOM 스냅샷(tree.ts),
// 조작은 ref 의 DOM 노드를 보이게 한 뒤 그 자리에 사람처럼(마우스·키보드) — 이벤트가 실제로 일어난다. 액션 뒤 화면이 바뀌기를(바뀌면 잠잠해지기를) 기다린다.
import { CHECKABLE_ROLES, EngineError, isChecked, NODE_ACTIONS, locateInTree, parseScrollArg, redactTree, type Engine, type LocatorQuery, type NodeAction, type Observation, type ObserveOptions, type SemanticNode } from '@sinclair/protocol';
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright-core';
import { findBrowser, launchBrowser, NO_BROWSER } from './browser.ts';
import { PageLog } from './page-log.ts';
import { buildTree, seenArea, type AxNode, type DomDoc, type LayoutMetrics } from './tree.ts';

export interface WebEngineOptions {
  /** 시작 URL(session.open·restart 의 기본) */
  startUrl?: string;
  env?: NodeJS.ProcessEnv;
  /** 기본 true. SINCLAIR_WEB_HEADED=1 이면 창을 띄운다 */
  headless?: boolean;
  /** 화면 크기(CSS px). 기본 1280×800, mobile 이면 390×844 */
  viewport?: { width: number; height: number };
  /** 휴대폰 흉내: 페이지가 휴대폰 폭으로 그려지고(meta viewport), 누르기가 손가락 터치로 가고, 휴대폰 Chrome 의 사용자 에이전트를 보낸다. 엔진은 여전히 데스크톱 Chromium 이라 iPhone Safari 의 차이는 나타나지 않는다 */
  mobile?: boolean;
  /** 화면 배율(devicePixelRatio). 기본 1. 트리의 자리와 그림의 크기는 배율과 상관없이 CSS px */
  scale?: number;
  /** 사용자 에이전트. 기본: mobile 이면 휴대폰 Chrome 의 것, 아니면 브라우저의 것 */
  userAgent?: string;
  /** 액션 뒤 화면이 바뀌기를 기다리는 상한(바뀌지 않는 액션도 있다) */
  settleChangeMs?: number;
  /** 바뀐 뒤 잠잠해졌다고 볼 시간 */
  settleQuietMs?: number;
  /** JS 대화상자(alert/confirm/prompt) 정책 — 기본 accept(테스트·에이전트가 막히지 않게) */
  dialogs?: 'accept' | 'dismiss';
}

export const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
export const MOBILE_VIEWPORT = { width: 390, height: 844 };
/** 휴대폰 Chrome 이 보내는 것. 버전은 앞자리만 — Chrome 이 스스로 그렇게 줄인다 */
export const mobileUserAgent = (version: string): string => `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version.split('.')[0]}.0.0.0 Mobile Safari/537.36`;

const WEB_ACTIONS: readonly NodeAction[] = NODE_ACTIONS.filter((a) => a !== 'drag');
const EDITABLE = new Set(['textbox', 'searchbox', 'combobox']);
const LONG_PRESS_MS = 800;
const DRAG_STEPS = 10;
const POLL_MS = 80;
const SETTLE_CAP_MS = 4_000;
const SCROLL_FRACTION = 0.8;
/** `:slow`: 휠에는 관성이 없어 거리만 줄인다(항목을 건너뛰지 않게) */
const SLOW_SCROLL_FRACTION = 0.6;
/** check·uncheck 의 클릭 뒤 상태가 바뀌기를 기다리는 상한 */
const CHECK_TIMEOUT_MS = 2_000;

/** 화면이 바뀌었는지 볼 서명: 역할·이름·testId(글자·위치는 시계·애니메이션 때문에 보지 않는다 — engine-mobile 과 같은 규칙) */
const signature = (n: SemanticNode): string => `${n.role}|${n.name ?? ''}|${n.testId ?? ''}(${(n.children ?? []).map(signature).join(',')})`;

/** 웹 엔진: 계약의 선택 기능(session·keyboard·performAt)을 모두 갖고, 계약 밖으로 브라우저 정보와 마우스 휠(Studio 패널의 드래그)을 더한다 */
export type WebEngine = Engine & Required<Pick<Engine, 'session' | 'keyboard' | 'performAt' | 'dispose'>> & {
  readonly browserVersion: string;
  readonly browserLabel: string;
  /** (x, y) 에서 마우스 휠 dx·dy(CSS px, 양수 = 아래·오른쪽으로 스크롤). 화면이 움직이면 잠잠해질 때까지 기다린다 */
  wheel(x: number, y: number, dx: number, dy: number): Promise<void>;
  /** 실시간 화면(live-stream 03): CDP screencast 의 JPEG 프레임(width·height = 뷰포트 CSS px). 탭이 바뀌어도(restart) 이어진다. 돌려준 함수로 멈춘다 */
  screencast(onFrame: (f: { jpeg: Uint8Array; width: number; height: number }) => void): Promise<() => Promise<void>>;
};

export async function createWebEngine(opts: WebEngineOptions = {}): Promise<WebEngine> {
  const env = opts.env ?? process.env;
  const choice = findBrowser(env);
  if (!choice) throw new EngineError('device-unavailable', env.SINCLAIR_WEB_BROWSER ? `${NO_BROWSER} (SINCLAIR_WEB_BROWSER=${env.SINCLAIR_WEB_BROWSER} 가 없음)` : NO_BROWSER);
  let browser: Browser;
  try { browser = await launchBrowser(choice, { headless: opts.headless ?? env.SINCLAIR_WEB_HEADED !== '1' }); } catch (err) {
    throw new EngineError('device-unavailable', `${choice.label} 를 띄우지 못함: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
  }
  const mobile = opts.mobile === true, scale = opts.scale ?? 1;
  const viewport = opts.viewport ?? (mobile ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT);
  const userAgent = opts.userAgent ?? (mobile ? mobileUserAgent(browser.version()) : undefined);
  const settleChangeMs = opts.settleChangeMs ?? 1_000;
  const settleQuietMs = opts.settleQuietMs ?? 300;
  /** 페이지가 축소돼 보이는 비율(휴대폰 흉내에서 휴대폰에 맞추지 않은 페이지). 마지막으로 읽은 화면의 것 */
  let zoom = 1;
  let context: BrowserContext;
  let page: Page;
  let cdp: CDPSession;
  let closed = false;
  /** 마지막 관찰의 ref → DOM 노드·노드(상태 전제 검사용) */
  let refs = new Map<string, number>();
  let nodes = new Map<string, SemanticNode>();
  let lastRoot: SemanticNode | undefined;
  let screenReads = 0;

  /** screencast 를 받는 쪽(있으면 새 탭에도 다시 건다) */
  let castListener: ((f: { jpeg: Uint8Array; width: number; height: number }) => void) | undefined;
  const castSessions = new WeakSet<CDPSession>();
  const startCast = async (c: CDPSession): Promise<void> => {
    if (!castSessions.has(c)) castSessions.add(c); else { await c.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: viewport.width, maxHeight: viewport.height }); return; }
    c.on('Page.screencastFrame', (e: { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }) => {
      void c.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
      castListener?.({ jpeg: new Uint8Array(Buffer.from(e.data, 'base64')), width: Math.round(e.metadata.deviceWidth), height: Math.round(e.metadata.deviceHeight) });
    });
    await c.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: viewport.width, maxHeight: viewport.height });
  };
  const log = new PageLog();
  const openPage = async (): Promise<void> => {
    page = await context.newPage();
    page.on('dialog', (d) => { void (opts.dialogs === 'dismiss' ? d.dismiss() : d.accept()).catch(() => {}); });
    log.watch(page);
    cdp = await context.newCDPSession(page);
    if (castListener) await startCast(cdp).catch(() => {});
  };
  const newContext = async (): Promise<void> => { context = await browser.newContext({ viewport, ...(mobile ? { isMobile: true, hasTouch: true } : {}), ...(scale !== 1 ? { deviceScaleFactor: scale } : {}), ...(userAgent ? { userAgent } : {}) }); await openPage(); };
  await newContext();

  const assertOpen = (): void => { if (closed) throw new EngineError('engine-closed', 'engine-web 이 닫혔다'); };
  const goto = async (url: string): Promise<void> => {
    try { await page.goto(url, { waitUntil: 'domcontentloaded' }); } catch (err) { throw new EngineError('device-error', `${url} 을 열지 못함: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`); }
  };
  const targetUrl = (target?: string): string => {
    const url = target ?? opts.startUrl;
    if (!url) throw new EngineError('unsupported-action', '열 URL 이 없음 — startUrl(--app) 이나 대상 URL 을 준다');
    if (!/^[a-z][\w+.-]*:/i.test(url)) throw new EngineError('unsupported-action', `웹의 앱은 URL 이다: ${url}`);
    return url;
  };

  /** 지금 화면 트리(가림 전). 탐색 중이면 잠깐 기다렸다 다시 */
  const dump = async (): Promise<SemanticNode> => {
    for (let attempt = 0; ; attempt++) {
      try {
        screenReads++;
        const ax = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: AxNode[] };
        const snap = (await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [], includeDOMRects: true })) as unknown as { documents: DomDoc[]; strings: string[] };
        const doc = snap.documents[0]!;
        // 휴대폰 흉내에서는 페이지가 축소돼 보이거나(meta viewport 없는 페이지) 스냅샷이 기기 픽셀로 올 수 있어, 지금 보이는 자리로 옮긴다
        const seen = mobile || scale !== 1 ? seenArea(doc, (await cdp.send('Page.getLayoutMetrics')) as unknown as LayoutMetrics, scale) : undefined;
        zoom = seen?.zoom ?? 1;
        const built = buildTree(ax.nodes, doc, snap.strings, await page.title().catch(() => ''), viewport, seen);
        refs = built.refs;
        nodes = new Map();
        const index = (n: SemanticNode): void => { nodes.set(n.ref, n); for (const c of n.children ?? []) index(c); };
        index(built.root);
        lastRoot = built.root;
        return built.root;
      } catch (err) {
        // 페이지가 바뀌는 순간(실행 문맥이 사라짐)의 실패는 다시. 그 밖은 기기 오류
        if (attempt < 10 && !page.isClosed()) { await page.waitForLoadState('domcontentloaded').catch(() => {}); await sleep(POLL_MS); continue; }
        throw new EngineError('device-error', `화면 트리를 읽지 못함: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
      }
    }
  };

  /** 액션 뒤: 화면이 바뀌기를 settleChangeMs 까지, 바뀌면 settleQuietMs 동안 그대로일 때까지(상한 SETTLE_CAP_MS) */
  const settleAfter = async (before: SemanticNode | undefined): Promise<void> => {
    if (!before) return;
    // 기다리는 사이 탭이 바뀌면(세션의 restart 가 닫고 새로 엶) 이 조작은 이미 끝났다 — 새 탭을 비교하지 않고 그만둔다(닫힌 탭 오류로 실패시키지 않게)
    const watched = page;
    const start = Date.now();
    let prev = signature(before);
    let changedAt: number | undefined;
    while (Date.now() - start < SETTLE_CAP_MS) {
      await sleep(POLL_MS);
      const replaced = (): boolean => page !== watched || watched.isClosed(); // restart 는 옛 탭을 먼저 닫고 새 탭을 연다
      if (replaced()) return;
      let root: SemanticNode;
      try { root = await dump(); } catch (err) { if (replaced()) return; throw err; }
      const sig = signature(root);
      if (sig !== prev) { changedAt = Date.now(); prev = sig; continue; }
      if (changedAt === undefined ? Date.now() - start >= settleChangeMs : Date.now() - changedAt >= settleQuietMs) return;
    }
  };

  /** ref 의 노드를 보이게 하고 그 가운데(뷰포트 CSS px). 사라졌으면 not-found */
  const center = async (ref: string, reveal = true): Promise<{ x: number; y: number; width: number; height: number }> => {
    const backendNodeId = refs.get(ref);
    if (backendNodeId === undefined) throw new EngineError('not-found', `ref 가 현재 화면에 없음: ${ref}`, { ref });
    return centerOf(backendNodeId, ref, reveal);
  };
  /** 이미 뷰포트에 걸쳐 있으면 되돌려 맞추지 않고 보이는 부분의 가운데(긴 목록을 이어서 밀 때). 안 보이면 보이게 한 뒤 */
  const visibleCenter = async (ref: string): Promise<{ x: number; y: number; height: number }> => {
    const r = await center(ref, false);
    const top = Math.max(r.y - r.height / 2, 0), bottom = Math.min(r.y + r.height / 2, area().height);
    const left = Math.max(r.x - r.width / 2, 0), right = Math.min(r.x + r.width / 2, area().width);
    return bottom - top > 1 && right - left > 1 ? { x: (left + right) / 2, y: (top + bottom) / 2, height: r.height } : center(ref);
  };
  const centerOf = async (backendNodeId: number, ref: string, reveal = true): Promise<{ x: number; y: number; width: number; height: number }> => {
    try {
      if (reveal) await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {});
      const { quads } = (await cdp.send('DOM.getContentQuads', { backendNodeId })) as { quads: number[][] };
      const q = quads[0];
      if (!q) throw new Error('화면에 그려지지 않음');
      const xs = [q[0]!, q[2]!, q[4]!, q[6]!], ys = [q[1]!, q[3]!, q[5]!, q[7]!];
      const left = Math.min(...xs), top = Math.min(...ys), width = Math.max(...xs) - left, height = Math.max(...ys) - top;
      return { x: left + width / 2, y: top + height / 2, width, height };
    } catch (err) {
      throw new EngineError('not-found', `ref 의 노드가 화면에 없음: ${ref} (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`, { ref });
    }
  };

  /** 트리·그림의 자리 → CDP 입력의 자리. 페이지가 축소돼 보이면 입력은 축소하기 전의 CSS px 로 센다(center 의 자리도 그렇다) */
  const unzoom = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x / zoom, y: p.y / zoom });
  /** 보이는 화면의 크기, 입력과 같은 단위로 */
  const area = (): { width: number; height: number } => ({ width: viewport.width / zoom, height: viewport.height / zoom });
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  /** 누르기: 데스크톱은 마우스, 휴대폰 흉내는 손가락(touchstart·touchend 뒤 click 이 온다) */
  const tapAt = (x: number, y: number): Promise<void> => (mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const holdAt = async (x: number, y: number): Promise<void> => {
    if (mobile) { await touch('touchStart', { x, y }); await sleep(LONG_PRESS_MS); await touch('touchEnd'); return; }
    await page.mouse.move(x, y); await page.mouse.down(); await sleep(LONG_PRESS_MS); await page.mouse.up();
  };
  const dragTo = async (from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> => {
    if (mobile) {
      await touch('touchStart', from);
      for (let i = 1; i <= DRAG_STEPS; i++) await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / DRAG_STEPS, y: from.y + ((to.y - from.y) * i) / DRAG_STEPS });
      await touch('touchEnd');
      return;
    }
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS }); await page.mouse.up();
  };

  const engine = {
    name: 'web',
    spiVersion: 1,
    actions: WEB_ACTIONS,
    screenReads: () => screenReads,
    browserVersion: browser.version(),
    browserLabel: choice.label,

    async observe(o?: ObserveOptions): Promise<Observation> {
      assertOpen();
      const root = redactTree(await dump());
      const location = page.url();
      /** 그림 뒤의 주소로: 찍는 사이 다른 곳으로 넘어갔을 수 있다. http(s) 가 아니면 앱을 모른다. 화면 키보드는 없다 */
      const foreground = () => { const u = new URL(page.url()); return { ...(/^https?:$/.test(u.protocol) ? { app: u.origin } : {}), keyboardShown: false }; };
      if (!o?.pixels) return { root, location, ...(o?.foreground ? { foreground: foreground() } : {}) };
      screenReads++;
      // 트리와 스크린샷은 같은 순간이 아니다(atomic false) — 녹화 앵커 검사는 트리로
      const pixels = new Uint8Array(await page.screenshot({ animations: o.still ? 'disabled' : 'allow', caret: 'hide', ...(scale !== 1 ? { scale: 'css' as const } : {}) }));
      return { root, location, pixels, atomic: false, ...(o.foreground ? { foreground: foreground() } : {}) };
    },

    async locate(query: LocatorQuery): Promise<SemanticNode[]> {
      assertOpen();
      return locateInTree(redactTree(await dump()), query);
    },

    async perform(ref: string, action: NodeAction, arg?: string): Promise<void> {
      assertOpen();
      if (!WEB_ACTIONS.includes(action)) throw new EngineError('unsupported-action', `engine-web 은 ${action} 을 지원하지 않는다`, { action });
      const node = nodes.get(ref);
      if (!node) throw new EngineError('not-found', `ref 가 현재 화면에 없음: ${ref}`, { ref });
      if (node.states?.disabled) throw new EngineError('not-actionable', `비활성 노드: ${ref}`, { ref });
      const before = lastRoot;
      const backendNodeId = refs.get(ref);
      switch (action) {
        case 'tap': { const c = await center(ref); await tapAt(c.x, c.y); break; }
        case 'double_tap': { const c = await center(ref); if (mobile) { await tapAt(c.x, c.y); await tapAt(c.x, c.y); } else await page.mouse.dblclick(c.x, c.y); break; }
        case 'long_press': { const c = await center(ref); await holdAt(c.x, c.y); break; }
        case 'type':
        case 'clear': {
          if (!EDITABLE.has(node.role)) throw new EngineError('not-actionable', `편집할 수 없는 노드: ${ref} (${node.role})`, { ref });
          const c = await center(ref);
          await tapAt(c.x, c.y); // 포커스
          if (action === 'type') await page.keyboard.insertText(arg ?? '');
          else { await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Backspace'); }
          return; // 입력은 화면 구조를 바꾸지 않는 것이 보통 — 값은 다음 관찰이 본다
        }
        case 'press': { const c = await center(ref).catch(() => undefined); if (c && EDITABLE.has(node.role)) await tapAt(c.x, c.y); await page.keyboard.press(arg ?? 'Enter'); break; }
        case 'check':
        case 'uncheck': {
          if (!CHECKABLE_ROLES.has(node.role)) throw new EngineError('not-actionable', `체크할 수 없는 노드: ${ref} (${node.role})`, { ref });
          const want = action === 'check';
          // 상태는 지금 다시 본다: 직전 관찰 뒤 앱이 바꿨을 수 있다(뒤집기가 아니라 목표 상태)
          const stateNow = async (): Promise<boolean | undefined> => {
            await dump();
            const now = [...refs].find(([, id]) => id === backendNodeId)?.[0];
            return now === undefined ? undefined : isChecked(nodes.get(now)!);
          };
          const current = await stateNow();
          if (current === undefined) throw new EngineError('not-found', `ref 의 노드가 화면에 없음: ${ref}`, { ref });
          if (current === want) return;
          if (!want && node.role === 'radio') throw new EngineError('not-actionable', `라디오는 끌 수 없다(다른 항목을 고른다): ${ref}`, { ref });
          const c = await centerOf(backendNodeId!, ref); await tapAt(c.x, c.y);
          const deadline = Date.now() + CHECK_TIMEOUT_MS;
          for (;;) {
            const s = await stateNow();
            if (s === undefined || s === want) break; // 사라졌으면(확인 대화상자·다음 화면) 페이지가 받은 것으로 본다
            if (Date.now() >= deadline) throw new EngineError('not-actionable', `클릭했지만 ${CHECK_TIMEOUT_MS}ms 안에 ${want ? '켜지지' : '꺼지지'} 않음: ${ref} (${node.role})`, { ref });
            await sleep(POLL_MS);
          }
          break;
        }
        case 'select': {
          if (node.role !== 'combobox') throw new EngineError('not-actionable', `선택할 수 없는 노드: ${ref} (${node.role})`, { ref });
          const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: backendNodeId! })) as { object: { objectId?: string } };
          const r = (await cdp.send('Runtime.callFunctionOn', {
            objectId: object.objectId!, arguments: [{ value: arg ?? '' }], returnByValue: true,
            functionDeclaration: `function (v) { if (this.tagName !== 'SELECT') return 'not-select'; const o = [...this.options].find((x) => x.value === v || x.label === v); if (!o) return 'no-option'; this.value = o.value; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; }`,
          })) as { result: { value?: string } };
          if (r.result.value !== 'ok') throw new EngineError('not-actionable', r.result.value === 'no-option' ? `없는 선택지: ${arg}` : `select 요소가 아님: ${ref}`, { ref, arg });
          break;
        }
        case 'scroll_to': await center(ref); return;
        case 'scroll': {
          const parsed = parseScrollArg(arg);
          if (!parsed) throw new EngineError('not-actionable', `scroll 방향은 up/down/left/right 중 하나: ${arg}`, { ref, arg });
          // 루트는 DOM 노드가 아니라 뷰포트다(ref → 노드 표에 없다). 뷰포트보다 큰 노드의 가운데는 화면 밖일 수 있어 안으로 당긴다
          const c = node.role === 'root' ? { x: area().width / 2, y: area().height / 2, height: area().height } : await visibleCenter(ref);
          const at = { x: Math.min(Math.max(c.x, 1), area().width - 1), y: Math.min(Math.max(c.y, 1), area().height - 1) };
          const v = { down: [0, 1], up: [0, -1], right: [1, 0], left: [-1, 0] }[parsed.direction];
          const fraction = parsed.slow ? SLOW_SCROLL_FRACTION : SCROLL_FRACTION;
          await page.mouse.move(at.x, at.y);
          await page.mouse.wheel(v[0]! * area().width * fraction, v[1]! * Math.min(c.height, area().height) * fraction);
          break;
        }
        default: throw new EngineError('unsupported-action', `engine-web 은 ${action} 을 지원하지 않는다`, { action });
      }
      await settleAfter(before);
    },

    async performAt(x: number, y: number, action: 'tap' | 'long_press' | 'drag_to', to?: { x: number; y: number }): Promise<void> {
      assertOpen();
      const before = lastRoot ?? (await dump());
      const at = unzoom({ x, y });
      if (action === 'tap') await tapAt(at.x, at.y);
      else if (action === 'long_press') await holdAt(at.x, at.y);
      else {
        if (!to) throw new EngineError('not-actionable', 'drag_to 에는 목적지 좌표가 필요하다');
        await dragTo(at, unzoom(to));
      }
      await settleAfter(before);
    },

    keyboard: {
      async type(text: string) { assertOpen(); await page.keyboard.insertText(text); },
      async press(key: string) { assertOpen(); const before = lastRoot ?? (await dump()); await page.keyboard.press(key); await settleAfter(before); },
      /** 웹에는 화면 키보드가 없다 — 포커스만 놓는다 */
      async dismiss() { assertOpen(); await page.evaluate('document.activeElement && document.activeElement.blur && document.activeElement.blur()').catch(() => {}); /* 문자열: 엔진 패키지는 DOM 타입을 쓰지 않는다 */ },
    },

    session: {
      /** 대상도 시작 URL 도 없으면(Studio 웹 기기 — 패널의 주소 칸이 연 페이지) 지금 페이지 그대로: 모바일이 앱 없이 홈으로 가듯 실패하지 않는다 */
      async open(target?: string) { assertOpen(); if (target ?? opts.startUrl) await goto(targetUrl(target)); await dump(); },
      async back() { assertOpen(); const before = lastRoot ?? (await dump()); await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); await settleAfter(before); },
      /** 페이지를 닫고 새 탭으로 처음 URL(쿠키·저장소는 유지 — 모바일 '앱 다시 띄우기' 와 같은 뜻) */
      async restart(target?: string) {
        assertOpen();
        // 대상·시작 URL 이 없으면 지금 페이지를 새 탭으로(빈 탭이면 빈 새 탭)
        const current = page.url();
        const url = target ?? opts.startUrl ?? (current && current !== 'about:blank' ? current : undefined);
        const next = url ? targetUrl(url) : undefined;
        await page.close().catch(() => {}); await openPage();
        if (next) await goto(next);
        await dump();
      },
      async openUrl(url: string) { assertOpen(); await goto(targetUrl(url)); await dump(); },
      /** 새 브라우저 컨텍스트(쿠키·저장소를 지움) */
      async reset(target?: string, o?: { permissions?: object }) {
        assertOpen();
        if (o?.permissions) throw new EngineError('unsupported-action', '웹에서는 권한을 미리 맞출 수 없음');
        const next = target ?? opts.startUrl ? targetUrl(target) : undefined;
        await context.close().catch(() => {}); await newContext();
        if (next) { await goto(next); await dump(); }
      },
    },

    /** 콘솔·예외·실패한 응답. 앱 밖(다른 사이트)의 것도 그대로 온다: 어느 화면의 것인지는 시각으로 가른다 */
    diagnostics: async ({ sinceMs }: { sinceMs: number }) => { assertOpen(); return log.read(sinceMs, page.url()); },

    async screencast(onFrame) {
      assertOpen();
      castListener = onFrame;
      await startCast(cdp);
      return async () => {
        if (castListener !== onFrame) return;
        castListener = undefined;
        await cdp.send('Page.stopScreencast').catch(() => {});
      };
    },

    async wheel(x: number, y: number, dx: number, dy: number): Promise<void> {
      assertOpen();
      const before = lastRoot ?? (await dump());
      const at = unzoom({ x, y });
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(dx / zoom, dy / zoom);
      await settleAfter(before);
    },

    async dispose() { if (closed) return; closed = true; await browser.close().catch(() => {}); },
  } satisfies WebEngine;
  return engine;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
