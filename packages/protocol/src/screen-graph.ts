// 화면 그래프(spec 0007): 앱을 돌며 본 화면(GraphScreen)과 화면 사이의 이동(GraphMove). 탐색이 쓰고 테스트 내보내기·그래프 화면·변경 영향 분석이 읽는다.
// 요소와 조작 대상은 트리와 같은 어휘(역할·이름·글자·testId)로, 기록한 순간 그 화면에서 하나로 정해진 질의(find)를 함께 둔다 — ref 는 화면마다 바뀌므로 넣지 않는다.
import { MAX_NEAR_OFFSET, MAX_NEAR_UP, type NearLabel, type SemanticNode } from './engine.ts';
import { testTags } from './tags.ts';

export const SCREEN_GRAPH_SCHEMA = 'sg-1';
/** 앱을 벗어난 곳(브라우저·공유 창·홈 화면)을 가리키는 이동의 도착지. 화면 목록에는 없다 */
export const OUTSIDE_APP = 'outside';

const BACK_LABELS: ReadonlySet<string> = new Set(['back', 'navigate up', 'go back', '뒤로', '뒤로 가기', '위로 이동', '이전']);
/** 화면 안의 '뒤로' 버튼인가: 온 곳으로 돌아가므로 어디로 갈지는 어떻게 왔는지에 달렸다 */
export const isBackLabel = (label: string): boolean => BACK_LABELS.has(label.trim().toLowerCase());
export const SCREEN_GRAPH_LIMITS = { screens: 2000, moves: 20_000, history: 50_000, elements: 1000, actions: 200, label: 1000, problems: 500, problemText: 300 } as const;
/** 화면 id: 파일 이름·테스트 태그(@screen-<id>)로 그대로 쓴다 */
export const SCREEN_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const GRAPH_PLATFORMS = ['android', 'ios', 'web', 'fake'] as const;
export type GraphPlatform = (typeof GRAPH_PLATFORMS)[number];
export const GRAPH_TOOLS = ['tap', 'type', 'scroll', 'back'] as const;
export type GraphTool = (typeof GRAPH_TOOLS)[number];

/** JSON 에 그대로 담기는 locator 질의(정규식·within 없음). nth 는 다른 방법으로 하나를 정할 수 없을 때만 */
export interface GraphQuery { role?: string; name?: string; text?: string; testId?: string; placeholder?: string; near?: NearLabel; nth?: number; exact?: boolean }

export interface GraphElement {
  /** 이 화면 안에서 이 요소를 가리키는 이름. 다시 봐도 같다 */
  key: string;
  role: string; name?: string; text?: string; testId?: string; placeholder?: string;
  rect?: NonNullable<SemanticNode['rect']>;
  states?: SemanticNode['states'];
  /** 이 요소에 할 수 있는 것 */
  does?: Array<Exclude<GraphTool, 'back'>>;
  /** 기록한 화면에서 정확히 이 요소 하나로 정해지는 질의. 없으면 테스트로 찾을 수 없다(그림에서 읽은 글자 등) */
  find?: GraphQuery;
}

export interface GraphAction {
  /** 화면 안에서 유일. back 은 'back' */
  id: string;
  tool: GraphTool;
  /** 사람이 읽는 이름 */
  label: string;
  /** 대상 요소의 key. 나중에(스크롤 뒤 등) 나타난 요소면 elements 에 없을 수 있다 */
  element?: string;
  find?: GraphQuery;
  /** type 이 넣은 글자 */
  text?: string;
}

export interface GraphScreen {
  id: string;
  title: string;
  /** 이 화면에서 본 제목들. 둘 이상이면 같은 모양의 여러 항목(상품 상세 등)을 한 화면으로 묶은 것 */
  titles?: string[];
  /** Android 액티비티·웹 주소의 경로 */
  location?: string;
  size?: { width: number; height: number };
  /** 시작 화면에서 가장 적은 조작 수 */
  depth: number;
  visits: number;
  /** 그래프 파일이 있는 폴더 기준 상대 경로 */
  screenshot?: string;
  /** 같은 화면인지 가르는 지문. 첫 값이 처음 본 모습이다 */
  fingerprints: string[];
  /** 고른 탭·항목의 조합들 */
  selections?: string[][];
  /** 불러오는 중에 기록됨: 다시 만들 수 없는 순간이라 확인 대상이 아니다 */
  loading?: boolean;
  /** 처음 나타났을 때까지 history 가 몇 개였나 */
  firstSeen?: number;
  /** 버튼은 같고 이름만 다른 화면(다른 주제)이면, 그 가운데 처음 본 화면의 id */
  like?: string;
  /** 처음 나왔을 때 바로 앞에 보던 화면의 id. 저절로 바뀌었거나 버튼으로 적지 않는 조작(글자 넣기 등)으로 넘어와, history 에 온 길이 없을 때만 있다 */
  after?: string;
  /** 해 보지 않은 조작이 남았는데, 마지막으로 끝까지 돌았을 때 할 수 없었다: 갈 길이 없거나(한 번만 뜨는 안내) 그 버튼이 보이지 않았다. 이 화면을 다시 보면 지운다 */
  outOfReach?: true;
  /** 처음 본 순간의 요소 */
  elements: GraphElement[];
  actions: GraphAction[];
  /** 해 본 조작의 id */
  tried: string[];
}

export interface GraphMove { from: string; to: string; action: string; count: number }
/** 한 일을 순서대로: 앱을 띄움(reset 은 데이터를 지우고) 또는 화면 from 에서 한 조작. arrived 는 도착한 화면(OUTSIDE_APP 가능, 기록하지 못했으면 빈 글) */
export type GraphEvent = { launch: true; reset: boolean; arrived: string } | { from: string; action: string; arrived: string };

/** crash·anr 은 앱이 죽거나 멈춘 것, error-screen 은 오류라고 말하는 화면, blank 는 거의 아무것도 없는 화면, log-error 는 화면에는 없고 앱 로그에만 남은 오류 */
export const GRAPH_PROBLEM_KINDS = ['crash', 'anr', 'error-screen', 'blank', 'log-error'] as const;
/** 무엇을 보고 알았나. record: 기기의 크래시 기록, dialog: 기기가 띄운 오류 창(기록은 읽지 못함), words: 화면에 적힌 문구, empty: 화면에 보이는 것이 거의 없음, log: 앱 로그의 줄 */
export const GRAPH_PROBLEM_SOURCES = ['record', 'dialog', 'words', 'empty', 'log'] as const;
/** 짐작인 근거인가: 앱이 죽었다는 기록·창은 확실하고, 나머지는 사람이 봐야 안다 */
export const isGuess = (p: Pick<GraphProblem, 'by'>): boolean => p.by !== 'record' && p.by !== 'dialog';
const PROBLEM_BY: Record<GraphProblem['kind'], ReadonlyArray<GraphProblem['by']>> = { crash: ['record', 'dialog'], anr: ['record', 'dialog'], 'error-screen': ['words'], blank: ['empty'], 'log-error': ['log'] };
/** 탐색하거나 세션을 돌다 만난 오류 하나. 같은 버튼에서 또 나면 count 만 는다 */
export interface GraphProblem {
  kind: (typeof GRAPH_PROBLEM_KINDS)[number];
  by: (typeof GRAPH_PROBLEM_SOURCES)[number];
  /** 그때 있던 화면과 한 조작. 조작이 없으면 어느 버튼에서 났는지 모르거나(뒤늦게 기록에서 찾음) 앱을 띄울 때 난 것 */
  from?: string; action?: string;
  /** error-screen·blank: 그 화면(from 과 같으면 그 화면 위에 뜬 창·안내). log-error: 그때 도착한 화면(있으면) */
  screen?: string;
  /** 예외 이름과 메시지, 화면의 문구, 로그의 줄. 개인정보·토큰을 가린 것 */
  summary: string;
  /** 그때의 기록(스택 등)을 담은 파일. 그래프 폴더 기준 상대 경로. 로그에는 계정·토큰이 섞일 수 있어 그래프에는 넣지 않고, 그래프를 올릴 때도 함께 보내지 않는다 */
  log?: string;
  count: number;
}

export interface ScreenGraph {
  schema: typeof SCREEN_GRAPH_SCHEMA;
  app: { platform: GraphPlatform; name?: string; /** 패키지·번들 id·시작 URL */ id?: string };
  /** 시작 화면 */
  root: string;
  /** 탐색이 한 조작 수 */
  steps: number;
  screens: GraphScreen[];
  moves: GraphMove[];
  history: GraphEvent[];
  /** 만난 오류들(처음 난 순서). 없는 그래프는 오류가 없었거나, 오류를 적기 전(2026-12-31)에 만든 것 */
  problems?: GraphProblem[];
}

// ---- 화면별 테스트의 태그 ----

/** 그래프 id: 내용에서 정해진다(screen-graph `graphId`). 화면 id(s1, s2…)는 그래프마다 다시 쓰이므로 둘을 함께 적어야 한 화면이다 */
export const GRAPH_ID = /^[0-9a-f]{12}$/;
/** 만든 테스트의 이름에 붙이는 태그 */
export const screenTestTags = (graphId: string, screen: string): string => `@screen-${screen} @graph-${graphId}`;
/** 테스트 이름이 말하는 그래프와 화면. 화면별 테스트가 아니면 undefined */
export function screenOfTest(testId: string): { graphId: string; screen: string } | undefined {
  const tag = (prefix: string, shape: RegExp): string | undefined => testTags(testId).map((t) => (t.startsWith(prefix) ? t.slice(prefix.length) : '')).find((v) => shape.test(v));
  const graphId = tag('graph-', GRAPH_ID), screen = tag('screen-', SCREEN_ID);
  return graphId && screen ? { graphId, screen } : undefined;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0;
const label = (v: unknown): v is string => typeof v === 'string' && v.length <= SCREEN_GRAPH_LIMITS.label;
/** 그래프 폴더 안의 상대 경로만(밖의 파일을 읽히지 않게) */
const insidePath = (v: unknown): boolean => typeof v === 'string' && v.length > 0 && v.length <= 300 && !/^([/\\]|[A-Za-z]:)/.test(v) && !v.split(/[/\\]/).includes('..') && !v.includes('\0');

function keys(v: Record<string, unknown>, allowed: readonly string[], at: string, errors: string[]): void {
  for (const k of Object.keys(v)) if (!allowed.includes(k)) errors.push(`${at}${at ? '.' : ''}${k}: 모르는 필드`);
}

function checkQuery(q: unknown, at: string, errors: string[]): void {
  if (!isRecord(q)) { errors.push(`${at}: 객체여야 함`); return; }
  keys(q, ['role', 'name', 'text', 'testId', 'placeholder', 'near', 'nth', 'exact'], at, errors);
  const strings = ['role', 'name', 'text', 'testId', 'placeholder'] as const;
  for (const k of strings) if (q[k] !== undefined && (!label(q[k]) || !q[k])) errors.push(`${at}.${k}: 1~${SCREEN_GRAPH_LIMITS.label}자 문자열이어야 함`);
  if (!strings.some((k) => q[k] !== undefined)) errors.push(`${at}: ${strings.join('·')} 중 하나는 있어야 함`);
  if (q.nth !== undefined && !count(q.nth)) errors.push(`${at}.nth: 0 이상의 정수여야 함`);
  if (q.exact !== undefined && typeof q.exact !== 'boolean') errors.push(`${at}.exact: 불리언이어야 함`);
  if (q.near !== undefined) {
    const n = q.near;
    if (!isRecord(n) || Object.keys(n).some((k) => !['label', 'up', 'offset'].includes(k)) || !label(n.label) || !n.label || !Number.isInteger(n.up) || (n.up as number) < 1 || (n.up as number) > MAX_NEAR_UP
      || (n.offset !== undefined && (!Number.isInteger(n.offset) || n.offset === 0 || Math.abs(n.offset as number) > MAX_NEAR_OFFSET))) errors.push(`${at}.near: { label, up: 1~${MAX_NEAR_UP}, offset?: ±1~${MAX_NEAR_OFFSET} } 이어야 함`);
  }
}

function checkElement(e: unknown, at: string, errors: string[]): void {
  if (!isRecord(e)) { errors.push(`${at}: 객체여야 함`); return; }
  keys(e, ['key', 'role', 'name', 'text', 'testId', 'placeholder', 'rect', 'states', 'does', 'find'], at, errors);
  for (const k of ['key', 'role'] as const) if (!label(e[k]) || !e[k]) errors.push(`${at}.${k}: 비어 있지 않은 문자열이어야 함`);
  for (const k of ['name', 'text', 'testId', 'placeholder'] as const) if (e[k] !== undefined && !label(e[k])) errors.push(`${at}.${k}: ${SCREEN_GRAPH_LIMITS.label}자 이하 문자열이어야 함`);
  if (e.rect !== undefined && (!isRecord(e.rect) || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite((e.rect as Record<string, unknown>)[k])))) errors.push(`${at}.rect: { x, y, width, height } 숫자여야 함`);
  if (e.states !== undefined && (!isRecord(e.states) || Object.entries(e.states).some(([k, v]) => !['focused', 'selected', 'checked', 'disabled', 'secure'].includes(k) || typeof v !== 'boolean'))) errors.push(`${at}.states: 모르는 상태`);
  // 비밀번호 칸에 담긴 글자는 어디에도 남기지 않는다(REVIEW.md 차단 항목)
  if (isRecord(e.states) && e.states.secure === true && e.text !== undefined) errors.push(`${at}.text: secure 요소의 글자는 담지 않는다`);
  if (e.does !== undefined && (!Array.isArray(e.does) || e.does.some((d) => d !== 'tap' && d !== 'type' && d !== 'scroll'))) errors.push(`${at}.does: tap|type|scroll 의 목록이어야 함`);
  if (e.find !== undefined) checkQuery(e.find, `${at}.find`, errors);
}

function checkScreen(s: unknown, at: string, errors: string[]): s is GraphScreen {
  if (!isRecord(s)) { errors.push(`${at}: 객체여야 함`); return false; }
  const before = errors.length;
  keys(s, ['id', 'title', 'titles', 'location', 'size', 'depth', 'visits', 'screenshot', 'fingerprints', 'selections', 'loading', 'firstSeen', 'like', 'after', 'outOfReach', 'elements', 'actions', 'tried'], at, errors);
  if (typeof s.id !== 'string' || !SCREEN_ID.test(s.id) || s.id === OUTSIDE_APP) errors.push(`${at}.id: 영문·숫자·_·- 64자 이하여야 함('${OUTSIDE_APP}' 는 쓸 수 없음)`);
  if (!label(s.title)) errors.push(`${at}.title: 문자열이어야 함`);
  const strings = (v: unknown): boolean => Array.isArray(v) && v.every(label);
  for (const k of ['fingerprints', 'tried'] as const) if (!strings(s[k])) errors.push(`${at}.${k}: 문자열 배열이어야 함`);
  if (s.titles !== undefined && !strings(s.titles)) errors.push(`${at}.titles: 문자열 배열이어야 함`);
  if (s.selections !== undefined && (!Array.isArray(s.selections) || !s.selections.every(strings))) errors.push(`${at}.selections: 문자열 배열의 배열이어야 함`);
  if (s.location !== undefined && !label(s.location)) errors.push(`${at}.location: 문자열이어야 함`);
  if (s.size !== undefined && (!isRecord(s.size) || !count(s.size.width) || !count(s.size.height))) errors.push(`${at}.size: { width, height } 여야 함`);
  for (const k of ['depth', 'visits'] as const) if (!count(s[k])) errors.push(`${at}.${k}: 0 이상의 정수여야 함`);
  if (s.firstSeen !== undefined && !count(s.firstSeen)) errors.push(`${at}.firstSeen: 0 이상의 정수여야 함`);
  if (s.loading !== undefined && typeof s.loading !== 'boolean') errors.push(`${at}.loading: 불리언이어야 함`);
  if (s.outOfReach !== undefined && s.outOfReach !== true) errors.push(`${at}.outOfReach: true 이거나 없어야 함`);
  if (s.screenshot !== undefined && !insidePath(s.screenshot)) errors.push(`${at}.screenshot: 그래프 폴더 안의 상대 경로여야 함`);
  if (!Array.isArray(s.elements) || s.elements.length > SCREEN_GRAPH_LIMITS.elements) errors.push(`${at}.elements: ${SCREEN_GRAPH_LIMITS.elements}개 이하의 배열이어야 함`);
  else s.elements.forEach((e, i) => checkElement(e, `${at}.elements[${i}]`, errors));
  if (!Array.isArray(s.actions) || s.actions.length > SCREEN_GRAPH_LIMITS.actions) errors.push(`${at}.actions: ${SCREEN_GRAPH_LIMITS.actions}개 이하의 배열이어야 함`);
  else {
    const ids = new Set<unknown>();
    s.actions.forEach((a: unknown, i) => {
      const here = `${at}.actions[${i}]`;
      if (!isRecord(a)) { errors.push(`${here}: 객체여야 함`); return; }
      keys(a, ['id', 'tool', 'label', 'element', 'find', 'text'], here, errors);
      if (!label(a.id) || !a.id || ids.has(a.id)) errors.push(`${here}.id: 화면 안에서 유일한 문자열이어야 함`);
      ids.add(a.id);
      if (!(GRAPH_TOOLS as readonly unknown[]).includes(a.tool)) errors.push(`${here}.tool: ${GRAPH_TOOLS.join('|')} 중 하나여야 함`);
      if (!label(a.label)) errors.push(`${here}.label: 문자열이어야 함`);
      if (a.element !== undefined && !label(a.element)) errors.push(`${here}.element: 문자열이어야 함`);
      if ((a.tool === 'type') !== (typeof a.text === 'string')) errors.push(`${here}.text: type 에만, 반드시 있어야 함`);
      if (a.tool === 'back' && (a.element !== undefined || a.find !== undefined)) errors.push(`${here}: back 에는 대상이 없어야 함`);
      if (a.find !== undefined) checkQuery(a.find, `${here}.find`, errors);
    });
  }
  return errors.length === before;
}

export type ScreenGraphParse = { ok: true; value: ScreenGraph } | { ok: false; errors: string[] };

/** 닫힌 검사: 모르는 필드·값과, 없는 화면·조작을 가리키는 이동을 거부한다 */
export function parseScreenGraph(input: unknown): ScreenGraphParse {
  if (!isRecord(input)) return { ok: false, errors: ['그래프는 객체여야 함'] };
  if (input.schema !== SCREEN_GRAPH_SCHEMA) return { ok: false, errors: [`schema: ${SCREEN_GRAPH_SCHEMA} 이어야 함`] };
  const errors: string[] = [];
  keys(input, ['schema', 'app', 'root', 'steps', 'screens', 'moves', 'history', 'problems'], '', errors);
  if (!isRecord(input.app)) errors.push('app: 객체여야 함');
  else {
    keys(input.app, ['platform', 'name', 'id'], 'app', errors);
    if (!(GRAPH_PLATFORMS as readonly unknown[]).includes(input.app.platform)) errors.push(`app.platform: ${GRAPH_PLATFORMS.join('|')} 중 하나여야 함`);
    for (const k of ['name', 'id'] as const) if (input.app[k] !== undefined && (!label(input.app[k]) || !input.app[k])) errors.push(`app.${k}: 비어 있지 않은 문자열이어야 함`);
  }
  if (!count(input.steps)) errors.push('steps: 0 이상의 정수여야 함');
  for (const [k, max] of [['screens', SCREEN_GRAPH_LIMITS.screens], ['moves', SCREEN_GRAPH_LIMITS.moves], ['history', SCREEN_GRAPH_LIMITS.history]] as const) {
    if (!Array.isArray(input[k]) || (input[k] as unknown[]).length > max) errors.push(`${k}: ${max}개 이하의 배열이어야 함`);
  }
  if (input.problems !== undefined && (!Array.isArray(input.problems) || input.problems.length > SCREEN_GRAPH_LIMITS.problems)) errors.push(`problems: ${SCREEN_GRAPH_LIMITS.problems}개 이하의 배열이어야 함`);
  if (errors.length) return { ok: false, errors };

  const actions = new Map<string, Set<string>>();
  (input.screens as unknown[]).forEach((s, i) => {
    const at = `screens[${i}]`;
    if (!checkScreen(s, at, errors)) return;
    if (actions.has(s.id)) errors.push(`${at}.id: 같은 id 가 둘: ${s.id}`);
    actions.set(s.id, new Set(s.actions.map((a) => a.id)));
    for (const t of s.tried) if (!actions.get(s.id)!.has(t)) errors.push(`${at}.tried: 없는 조작: ${t}`);
  });
  if (errors.length) return { ok: false, errors };

  const place = (v: unknown): boolean => v === OUTSIDE_APP || actions.has(v as string);
  (input.screens as GraphScreen[]).forEach((s, i) => { for (const k of ['like', 'after'] as const) if (s[k] !== undefined && (!actions.has(s[k]) || s[k] === s.id)) errors.push(`screens[${i}].${k}: 다른 화면의 id 여야 함: ${String(s[k])}`); });
  if (!actions.has(input.root as string)) errors.push(`root: 없는 화면: ${String(input.root)}`);
  (input.moves as unknown[]).forEach((m, i) => {
    const at = `moves[${i}]`;
    if (!isRecord(m)) { errors.push(`${at}: 객체여야 함`); return; }
    keys(m, ['from', 'to', 'action', 'count'], at, errors);
    if (!actions.has(m.from as string)) errors.push(`${at}.from: 없는 화면: ${String(m.from)}`);
    else if (!actions.get(m.from as string)!.has(m.action as string)) errors.push(`${at}.action: ${String(m.from)} 에 없는 조작: ${String(m.action)}`);
    if (!place(m.to)) errors.push(`${at}.to: 없는 화면: ${String(m.to)}`);
    if (!count(m.count)) errors.push(`${at}.count: 0 이상의 정수여야 함`);
  });
  (input.history as unknown[]).forEach((h, i) => {
    const at = `history[${i}]`;
    if (!isRecord(h)) { errors.push(`${at}: 객체여야 함`); return; }
    if (h.arrived !== '' && !place(h.arrived)) errors.push(`${at}.arrived: 없는 화면: ${String(h.arrived)}`);
    if (h.launch !== undefined) {
      keys(h, ['launch', 'reset', 'arrived'], at, errors);
      if (h.launch !== true || typeof h.reset !== 'boolean') errors.push(`${at}: { launch: true, reset, arrived } 여야 함`);
      return;
    }
    keys(h, ['from', 'action', 'arrived'], at, errors);
    if (!place(h.from)) errors.push(`${at}.from: 없는 화면: ${String(h.from)}`);
    else if (h.from !== OUTSIDE_APP && !actions.get(h.from as string)!.has(h.action as string)) errors.push(`${at}.action: ${String(h.from)} 에 없는 조작: ${String(h.action)}`);
    else if (h.from === OUTSIDE_APP && h.action !== 'back') errors.push(`${at}.action: 앱 밖에서는 back 뿐`);
  });
  ((input.problems ?? []) as unknown[]).forEach((p, i) => {
    const at = `problems[${i}]`;
    if (!isRecord(p)) { errors.push(`${at}: 객체여야 함`); return; }
    keys(p, ['kind', 'by', 'from', 'action', 'screen', 'summary', 'log', 'count'], at, errors);
    if (!(GRAPH_PROBLEM_KINDS as readonly unknown[]).includes(p.kind)) errors.push(`${at}.kind: ${GRAPH_PROBLEM_KINDS.join('|')} 중 하나여야 함`);
    if (!(GRAPH_PROBLEM_SOURCES as readonly unknown[]).includes(p.by)) errors.push(`${at}.by: ${GRAPH_PROBLEM_SOURCES.join('|')} 중 하나여야 함`);
    if (p.from !== undefined && !actions.has(p.from as string)) errors.push(`${at}.from: 없는 화면: ${String(p.from)}`);
    if (p.action !== undefined && !actions.get(p.from as string)?.has(p.action as string)) errors.push(`${at}.action: ${String(p.from)} 에 없는 조작: ${String(p.action)}`);
    if ((GRAPH_PROBLEM_KINDS as readonly unknown[]).includes(p.kind) && !PROBLEM_BY[p.kind as GraphProblem['kind']].includes(p.by as GraphProblem['by'])) errors.push(`${at}.by: ${String(p.kind)} 의 근거가 아님: ${String(p.by)}`);
    if (p.screen === undefined ? p.kind === 'error-screen' || p.kind === 'blank' : p.kind === 'crash' || p.kind === 'anr' || !actions.has(p.screen as string)) errors.push(`${at}.screen: 오류 화면·빈 화면에는 반드시, 앱이 죽은 것에는 없이, 있는 화면이어야 함`);
    if (typeof p.summary !== 'string' || !p.summary || p.summary.length > SCREEN_GRAPH_LIMITS.problemText) errors.push(`${at}.summary: 1~${SCREEN_GRAPH_LIMITS.problemText}자 문자열이어야 함`);
    if (p.log !== undefined && !insidePath(p.log)) errors.push(`${at}.log: 그래프 폴더 안의 상대 경로여야 함`);
    if (!count(p.count) || p.count === 0) errors.push(`${at}.count: 1 이상의 정수여야 함`);
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as ScreenGraph };
}
