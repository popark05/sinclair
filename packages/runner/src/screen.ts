// 결정적 locator: `screen.getByRole('button', { name: '로그인' }).tap()`. 설계는 e2e 방식(ADR 0001), 규칙은 specs/0002.
// lazy 질의, 호출마다 재조회, strict(정확히 하나), 기한 내 자동 대기, secure 읽기 거부. 엔진 내부는 보지 않는다.
import { describeSystemAlert, EngineError, locateInTree, SCROLL_DIRECTIONS, systemAlertOf, type Engine, type LocatorQuery, type NearLabel, type NodeAction, type ScrollDirection, type SemanticNode, type StepUsage, type CacheDecision } from '@sinclair/protocol';
import { summarize } from './summary.ts';
import { scrollFind, tapKeys as tapKeysOn } from '@sinclair/agent';
import type { TraceRect, TraceTurn } from '@sinclair/protocol';

export interface ScreenOptions {
  /** 액션·읽기가 요소를 기다리는 상한(ms). 기본 10초: 모바일 화면 전환은 보통 1~3초, 콜드 스타트·네트워크 로딩은 그 이상 */
  timeoutMs?: number;
  /** 재조회 간격(ms). 실기기 dump 비용(수십~수백 ms)보다 짧게 두면 의미가 없어 100ms */
  pollMs?: number;
  /** locator 액션 한 건이 끝날 때(성공·실패 모두) 알린다. 러너가 스텝 기록에 쓴다 */
  onStep?: (step: StepEvent) => void;
  /** type 에 넘긴 글자의 비밀값 자리표시를 실제 값으로(러너가 준다). 없으면 글자 그대로 */
  reveal?: (text: string) => string;
  /** 액션 한 건을 시작하기 전에 기다린다(디버그 게이트 — Studio 가 스텝 앞에서 멈춘다). 기다린 시간은 스텝 시간에 넣지 않는다 */
  beforeStep?: (kind: StepEvent['kind'], instruction: string) => Promise<void>;
}

/** 스텝 기록용 이벤트. instruction 은 사람이 읽는 한 줄, error 는 실패 시 메시지 */
/** modelCalls: 에이전트 스텝(act)이 모델을 부른 횟수. 결정적 스텝은 0 */
export interface StepEvent { kind: 'locator' | 'assert' | 'act' | 'waitFor' | 'extract'; instruction: string; durationMs: number; error?: string; modelCalls?: number; usage?: StepUsage; cache?: CacheDecision; /** 트레이스: locator 스텝이 조작한 노드의 자리 */ target?: TraceRect; /** 트레이스: act 의 턴 */ turns?: TraceTurn[] }

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_MS = 100;
const DEFAULT_MAX_SCROLLS = 10;

export interface TextOptions { exact?: boolean }
export interface RoleOptions extends TextOptions {
  name?: string | RegExp;
  /** 같은 모양이 여럿일 때: up 단계 위의 묶음(행)에 이 글자가 정확히 있는 것만. 목록·화면 전체는 묶음으로 치지 않는다.
   * 행 묶음이 없는 화면은 offset(그 글자가 대상보다 몇 칸 앞인가, 음수면 뒤)을 함께 준다 */
  near?: NearLabel;
}

/** 화면 밖의 노드를 스크롤해 찾는 방법 */
export interface ScrollIntoViewOptions {
  /** 찾아 갈 쪽(기본 down) */
  direction?: ScrollDirection;
  /** 미는 횟수 상한(기본 10). 한 번에 화면의 약 60% */
  maxScrolls?: number;
  /** 밀 목록. 없으면 화면에서 가장 넓은 스크롤 영역 */
  container?: Locator;
}

export interface Locator {
  within(parent: Locator): Locator;
  nth(index: number): Locator;
  first(): Locator;
  /** 지금 화면에서 맞는 노드 수(대기 없음) */
  count(): Promise<number>;
  /** 지금 화면에 정확히 하나 있으면 true(대기·예외 없음). 활성 여부는 보지 않는다(expect.toBeDisabled 가 따로 본다) */
  isVisible(): Promise<boolean>;
  /**
   * 지금 화면에서 맞는 노드들(대기 없음). expect 의 폴링이 쓴다. within 부모는 deadline(기본 screen 기한)까지 strict 로 풀되,
   * 부모가 없으면 자식도 없는 것이므로 빈 배열이다(부모 중복은 ambiguous 그대로).
   */
  probe(deadline?: number): Promise<SemanticNode[]>;
  /** 노드의 text. secure 노드는 secure-read */
  text(): Promise<string | undefined>;
  /** 노드의 value. secure 노드는 secure-read */
  value(): Promise<string | undefined>;
  tap(): Promise<void>;
  longPress(): Promise<void>;
  type(text: string): Promise<void>;
  /** 입력 칸을 비운다(type 은 덧붙이므로 바꿔 쓸 때 앞에) */
  clear(): Promise<void>;
  press(key: string): Promise<void>;
  select(value: string): Promise<void>;
  /** 켠다. 이미 켜져 있으면 아무것도 하지 않는다(뒤집기가 아니다) */
  check(): Promise<void>;
  /** 끈다. 이미 꺼져 있으면 아무것도 하지 않는다 */
  uncheck(): Promise<void>;
  /** 화면에 완전히 보이게 한다. 화면에 없으면 스크롤하며 찾는다(Android 는 보이지 않는 노드를 트리에 싣지 않는다) */
  scrollIntoView(options?: ScrollIntoViewOptions): Promise<void>;
  /** 정확히 하나로 맞는 노드(기한 내 대기). expect 가 쓴다 */
  resolve(): Promise<SemanticNode>;
  /** 질의를 사람이 읽을 수 있게 */
  describe(): string;
}

export interface Screen {
  getByRole(role: string, options?: RoleOptions): Locator;
  getByText(text: string | RegExp, options?: TextOptions): Locator;
  getByTestId(testId: string): Locator;
  getByPlaceholder(placeholder: string): Locator;
  /** 접근성 이름(name)으로 */
  getByLabel(label: string | RegExp, options?: TextOptions): Locator;
  /** 키패드에 글자를 누른다: 글자마다 화면을 다시 보고 그 글자가 이름·글자인 키를 탭(섞이는 보안 키패드도). 보통 secret('PIN') 을 준다 — 기록에는 자리표시만 */
  tapKeys(text: string): Promise<void>;
}

function describeQuery(q: LocatorQuery): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(q)) if (v !== undefined) parts.push(`${k}=${v instanceof RegExp ? String(v) : JSON.stringify(v)}`);
  return `{ ${parts.join(', ')} }`;
}

interface LocatorSpec { query: LocatorQuery; parent?: LocatorSpec }

/** 공개 Locator 객체 → 질의. 공개 타입에 비공개 필드를 달지 않기 위해 모듈 밖에서는 보이지 않는 맵으로 둔다 */
const specs = new WeakMap<Locator, LocatorSpec>();

/** 실패 사유에 덧붙일 말: 앱 위에 시스템 알림창이 떠 있으면 대상이 없거나 둘인 진짜 이유일 때가 많다. 없으면 빈 글 */
const alertHint = (root: SemanticNode): string => { const a = systemAlertOf(root); return a ? ` 시스템 알림창이 떠 있음: ${describeSystemAlert(a)}` : ''; };
const alertHints = new WeakMap<Locator, () => Promise<string>>();
/** 이 locator 의 화면에 대한 alertHint(expect 의 실패 메시지용). 화면을 못 읽으면 빈 글 — 원래 실패를 가리지 않는다 */
export const alertHintFor = async (locator: Locator): Promise<string> => (await alertHints.get(locator)?.()) ?? '';

/** 이미 관찰한 트리에서 질의에 맞는 노드들(대기 없음). within 부모가 아직 없으면 자식도 없다. 둘 이상인 부모는 ambiguous */
function inTree(root: SemanticNode, spec: LocatorSpec): SemanticNode[] {
  if (!spec.parent) return locateInTree(root, spec.query);
  const parents = inTree(root, spec.parent);
  if (parents.length > 1) throw new EngineError('ambiguous', `${describeQuery(spec.parent.query)} 에 맞는 노드가 ${parents.length}개: ${summarize(parents)}. nth/first/testId/exact 로 좁히세요`, { query: spec.parent.query, candidates: parents.length });
  return parents[0] ? locateInTree(root, { ...spec.query, within: parents[0].ref }) : [];
}
/** 이미 관찰한 트리에서 locator 에 맞는 노드들(대기 없음). 화면 그림과 같은 관찰에서 자리를 찾을 때(스크린샷 비교) */
export function nodesInTree(root: SemanticNode, locator: Locator): SemanticNode[] {
  const spec = specs.get(locator);
  if (!spec) throw new EngineError('not-found', '같은 screen 이 만든 locator 만 넘길 수 있다');
  return inTree(root, spec);
}

export function createScreen(engine: Engine, options: ScreenOptions = {}): Screen {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;

  /** deadline 까지 fn 이 값을 돌려줄 때까지 pollMs 간격으로 반복. 기한을 넘기면 onTimeout 이 던진다 */
  async function pollUntil<T>(deadline: number, fn: () => Promise<T | undefined>, onTimeout: (waitedMs: number) => never | Promise<never>): Promise<T> {
    const started = Date.now();
    for (;;) {
      const v = await fn();
      if (v !== undefined) return v;
      if (Date.now() >= deadline) await onTimeout(Date.now() - started);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  const alertHintNow = async (): Promise<string> => { try { return alertHint((await engine.observe()).root); } catch { return ''; } };

  /** 질의를 지금 실행한다(within 부모를 먼저 strict 로 풀되 같은 기한을 쓴다). 대기 없음 */
  async function queryNow(spec: LocatorSpec, deadline: number): Promise<{ query: LocatorQuery; nodes: SemanticNode[] }> {
    let query = spec.query;
    if (spec.parent) {
      const parent = await resolveOne(spec.parent, deadline);
      query = { ...query, within: parent.ref };
    }
    return { query, nodes: await engine.locate(query) };
  }

  /** not-found 메시지용: 질의를 role 만 남긴(없으면 전체) 완화 질의로 마지막 화면의 관련 노드를 요약한다 */
  async function relatedNodes(query: LocatorQuery): Promise<SemanticNode[]> {
    const relaxed: LocatorQuery = query.role !== undefined ? { role: query.role } : {};
    if (query.within !== undefined) relaxed.within = query.within;
    try { return await engine.locate(relaxed); } catch { return []; }
  }

  /** 기한까지 정확히 하나가 될 때까지 재조회. 0개면 not-found, 2개 이상이면 ambiguous(대기 없음, specs/0002) */
  function resolveOne(spec: LocatorSpec, deadline: number): Promise<SemanticNode> {
    let last: LocatorQuery = spec.query;
    return pollUntil(deadline, async () => {
      const { query, nodes } = await queryNow(spec, deadline);
      last = query;
      if (nodes.length === 1) return nodes[0]!;
      if (nodes.length > 1) {
        throw new EngineError('ambiguous', `${describeQuery(query)} 에 맞는 노드가 ${nodes.length}개: ${summarize(nodes)}. nth/first/testId/exact 로 좁히세요.${await alertHintNow()}`, { query: spec.query, candidates: nodes.length });
      }
      return undefined;
    }, async (waitedMs) => {
      const related = await relatedNodes(last);
      const hint = related.length > 0 ? ` 마지막 화면의 관련 노드: ${summarize(related)}` : ' 마지막 화면에 관련 노드 없음';
      throw new EngineError('not-found', `${describeQuery(last)} 에 맞는 노드가 없음 (${waitedMs}ms 기다림).${hint}${await alertHintNow()}`, { query: spec.query, waitedMs });
    });
  }

  /** 하나로 맞고 비활성이 아닌 노드. 비활성이면 기한까지 활성화를 기다린다 */
  function resolveActionable(spec: LocatorSpec): Promise<SemanticNode> {
    const deadline = Date.now() + timeoutMs;
    let lastNode: SemanticNode | undefined;
    return pollUntil(deadline, async () => {
      const node = await resolveOne(spec, deadline);
      lastNode = node;
      return node.states?.disabled ? undefined : node;
    }, (waitedMs) => {
      throw new EngineError('not-actionable', `${describeQuery(spec.query)} 는 비활성 상태 (${waitedMs}ms 기다림): ${summarize(lastNode ? [lastNode] : [])}`, { query: spec.query, ref: lastNode?.ref, waitedMs });
    });
  }

  /**
   * 화면에 있으면 엔진이 완전히 보이게 하고, 없으면 밀며 찾는다. 미는 정책은 에이전트의 scroll_to 와 같다(agent scroll-find.ts).
   */
  async function scrollTo(spec: LocatorSpec, o: ScrollIntoViewOptions): Promise<TraceRect | undefined> {
    const direction = o.direction ?? 'down';
    const maxScrolls = o.maxScrolls ?? DEFAULT_MAX_SCROLLS;
    if (!SCROLL_DIRECTIONS.includes(direction)) throw new RangeError(`scrollIntoView direction 은 ${SCROLL_DIRECTIONS.join('/')} 중 하나: ${direction}`);
    if (!Number.isInteger(maxScrolls) || maxScrolls < 0) throw new RangeError(`scrollIntoView maxScrolls 는 0 이상의 정수: ${maxScrolls}`);
    const containerSpec = o.container ? specs.get(o.container) : undefined;
    if (o.container && !containerSpec) throw new EngineError('not-found', 'container 에는 같은 screen 이 만든 locator 만 넘길 수 있다');
    const r = await scrollFind(engine, {
      direction, maxScrolls, stallMs: timeoutMs, pollMs,
      find: (root) => {
        const nodes = inTree(root, spec);
        if (nodes.length > 1) throw new EngineError('ambiguous', `${describeQuery(spec.query)} 에 맞는 노드가 ${nodes.length}개: ${summarize(nodes)}. nth/first/testId/exact 로 좁히세요`, { query: spec.query, candidates: nodes.length });
        return nodes[0];
      },
      ...(containerSpec ? { area: (root: SemanticNode) => {
        const picked = inTree(root, containerSpec);
        if (picked.length > 1) throw new EngineError('ambiguous', `container ${describeQuery(containerSpec.query)} 에 맞는 노드가 ${picked.length}개: ${summarize(picked)}`, { candidates: picked.length });
        return picked[0];
      } } : {}),
    });
    if (r.found) return r.node.rect;
    const why = !r.area ? `스크롤할 ${describeQuery(containerSpec!.query)} 가 없음` : r.atEnd ? `${direction} 으로 ${r.scrolls}번 밀어 끝까지 봄` : `${direction} 으로 ${r.scrolls}번 밀어 봄(상한 ${maxScrolls})`;
    const role = spec.query.role;
    const related = role === undefined ? [] : locateInTree(r.root, { role });
    throw new EngineError('not-found', `${describeQuery(spec.query)} 를 스크롤로 찾지 못함: ${why}.${related.length ? ` 마지막 화면의 관련 노드: ${summarize(related)}` : ''}${alertHint(r.root)}`, { query: spec.query, scrolls: r.scrolls, atEnd: r.atEnd });
  }

  function make(spec: LocatorSpec): Locator {
    const act = async (action: NodeAction, arg?: string): Promise<void> => {
      // secure 노드의 입력값은 스텝 기록에 남기지 않는다
      const instruction = `${action}${arg !== undefined && action !== 'type' ? `(${JSON.stringify(arg)})` : action === 'type' ? '(…)' : ''} ${self.describe()}`;
      await options.beforeStep?.('locator', instruction);
      const started = Date.now();
      let target: TraceRect | undefined;
      try {
        const node = await resolveActionable(spec);
        target = node.rect;
        await engine.perform(node.ref, action, action === 'type' && arg !== undefined && options.reveal ? options.reveal(arg) : arg);
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started, ...(target ? { target } : {}) });
      } catch (e) {
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started, error: e instanceof Error ? e.message : String(e), ...(target ? { target } : {}) });
        throw e;
      }
    };
    const scrollIntoView = async (o: ScrollIntoViewOptions = {}): Promise<void> => {
      const instruction = `scroll_to ${self.describe()}`;
      await options.beforeStep?.('locator', instruction);
      const started = Date.now();
      try {
        const target = await scrollTo(spec, o);
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started, ...(target ? { target } : {}) });
      } catch (e) {
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    };
    const read = async (field: 'text' | 'value'): Promise<string | undefined> => {
      const node = await resolveOne(spec, Date.now() + timeoutMs);
      if (node.states?.secure) throw new EngineError('secure-read', `${describeQuery(spec.query)} 는 secure 노드라 ${field} 를 읽을 수 없음`, { query: spec.query, ref: node.ref });
      return node[field];
    };
    const self: Locator = {
      within: (parent) => {
        const parentSpec = specs.get(parent);
        if (!parentSpec) throw new EngineError('not-found', 'within() 에는 같은 screen 이 만든 locator 만 넘길 수 있다');
        return make({ ...spec, parent: parentSpec });
      },
      nth: (index) => make({ ...spec, query: { ...spec.query, nth: index } }),
      first: () => self.nth(0),
      count: async () => (await queryNow(spec, Date.now() + timeoutMs)).nodes.length,
      probe: async (deadline) => {
        try {
          return (await queryNow(spec, deadline ?? Date.now() + timeoutMs)).nodes;
        } catch (e) {
          if (e instanceof EngineError && e.code === 'not-found' && spec.parent) return [];
          throw e;
        }
      },
      isVisible: async () => (await queryNow(spec, Date.now() + timeoutMs)).nodes.length === 1,
      text: () => read('text'),
      value: () => read('value'),
      tap: () => act('tap'),
      longPress: () => act('long_press'),
      type: (text) => act('type', text),
      clear: () => act('clear'),
      press: (key) => act('press', key),
      select: (value) => act('select', value),
      check: () => act('check'),
      uncheck: () => act('uncheck'),
      scrollIntoView,
      resolve: () => resolveOne(spec, Date.now() + timeoutMs),
      describe: () => describeQuery(spec.query) + (spec.parent ? ` within ${describeQuery(spec.parent.query)}` : ''),
    };
    specs.set(self, spec);
    alertHints.set(self, alertHintNow);
    return self;
  }

  const withExact = (q: LocatorQuery, o?: TextOptions): LocatorQuery => (o?.exact ? { ...q, exact: true } : q);

  return {
    getByRole: (role, o) => make({ query: withExact({ role, ...(o?.name !== undefined ? { name: o.name } : {}), ...(o?.near ? { near: o.near } : {}) }, o) }),
    getByText: (text, o) => make({ query: withExact({ text }, o) }),
    getByTestId: (testId) => make({ query: { testId } }),
    getByPlaceholder: (placeholder) => make({ query: { placeholder } }),
    getByLabel: (label, o) => make({ query: withExact({ name: label }, o) }),
    async tapKeys(text) {
      const instruction = `tapKeys(${JSON.stringify(text)})`; // secret() 이면 자리표시라 값이 남지 않는다
      await options.beforeStep?.('locator', instruction);
      const started = Date.now();
      try {
        await tapKeysOn(engine, options.reveal ? options.reveal(text) : text);
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started });
      } catch (e) {
        options.onStep?.({ kind: 'locator', instruction, durationMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    },
  };
}
