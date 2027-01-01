// 화면 하나까지 가는 길(할 조작을 순서대로)과, 지금 화면이 기록된 어느 화면인지. 화면별 테스트와 Studio 의 '여기서 세션 시작' 이 같은 길을 쓴다.
// 렌더러(브라우저)도 읽으므로 node 모듈을 쓰지 않는다.
import { isBackLabel, locateInTree, type GraphAction, type GraphElement, type GraphQuery, type GraphScreen, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { flatTree } from './find.ts';
import { avoided, routeTo, type Hop, type MoveRef } from './route.ts';
import { choosersIn, type ValueButtons } from './values.ts';

const MAX_CHECKS = 10;
/** 이보다 긴 글자는 화면의 것이 아니라 내용(기사 제목 등)이다 */
const MAX_CONTROL_LABEL = 24;
const MAX_WORDING = 80;
/** 한 이동을 하려고 그 화면에서 먼저 한 조작의 상한(선택해야 켜지는 '완료' 버튼 등) */
const MAX_SETUP = 5;
/** 갈 때마다 다른 화면을 열 수 있는 탭에 매기는 조작 수: 준비 조작이 가장 많은 길보다 비싸다 */
const RESTORES_COST = MAX_SETUP + 1;

const labelOf = (e: GraphElement): string => (e.name ?? e.text ?? '').trim();
/** 다음에 봐도 같을 글자인가. 숫자가 든 글자(시각·개수·가격)는 내용이다 */
const steady = (s: string, max: number): boolean => s.length > 0 && s.length <= max && !/\d/.test(s);
const covers = (outer: GraphElement, inner: GraphElement): boolean => !!outer.rect && !!inner.rect && outer.rect.x <= inner.rect.x && outer.rect.y <= inner.rect.y
  && inner.rect.x + inner.rect.width <= outer.rect.x + outer.rect.width && inner.rect.y + inner.rect.height <= outer.rect.y + outer.rect.height;

/** 요소의 id 와 역할(key 의 앞부분, `id|역할|글자`). id 가 없으면 '' */
const kindOf = (key = ''): string => (key.startsWith('|') ? '' : key.split('|').slice(0, 2).join('|'));

/** 눌러도 그 화면에 머문 조작들: `화면\n조작` */
const stayedIn = (graph: ScreenGraph): ReadonlySet<string> => new Set(graph.history.flatMap((e) => ('launch' in e || e.from !== e.arrived ? [] : [`${e.from}\n${e.action}`])));

/**
 * 누르면 이름이 바뀌는 버튼들(저장 ↔ 저장된 팁에서 제거): 화면에 하나뿐인 id 인데, 눌러도 그 화면에 머물렀고 처음에는 없던 다른 이름으로도 기록됐다.
 * 어느 이름인지는 앱에 남은 상태라 처음부터 다시 띄워도 기록과 다를 수 있다. id·역할 → 본 이름들
 */
export function renamedOf(graph: ScreenGraph): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, Set<string>>();
  const stayed = stayedIn(graph);
  for (const s of graph.screens) {
    const taps = s.actions.filter((a) => a.tool === 'tap' && kindOf(a.element));
    for (const a of taps) {
      const kind = kindOf(a.element);
      if (!stayed.has(`${s.id}\n${a.id}`) || s.elements.filter((e) => kindOf(e.key) === kind).length !== 1) continue;
      const names = [a, ...taps.filter((o) => kindOf(o.element) === kind && o.label !== a.label && !s.elements.some((e) => e.key === o.element))].map((o) => o.label);
      if (names.length > 1) out.set(kind, new Set([...(out.get(kind) ?? []), ...names]));
    }
  }
  return out;
}

/**
 * 그 가운데 켜고 끄는 버튼: 이름이 둘이고 두 이름 모두 그 자리에서 눌러 봤다. 켜 둔 것은 앱을 다시 띄워도 남으므로 그냥 누르면 끄게 된다. id·역할 → 두 이름.
 * 한쪽만 눌러 본 것은 넣지 않는다: '로그인 중…' 처럼 잠깐 보인 이름일 수 있다
 */
function togglesOf(graph: ScreenGraph, renamed: ReturnType<typeof renamedOf>): ReadonlyMap<string, readonly string[]> {
  const stayed = stayedIn(graph);
  const pressed = (kind: string, name: string): boolean => graph.screens.some((s) => s.actions.some((a) => a.tool === 'tap' && a.label === name && kindOf(a.element) === kind && stayed.has(`${s.id}\n${a.id}`)));
  return new Map([...renamed].flatMap(([kind, names]) => (names.size === 2 && [...names].every((n) => steady(n, MAX_CONTROL_LABEL) && pressed(kind, n)) ? [[kind, [...names]] as const] : [])));
}

/** 값이 붙는 버튼('Topping, Sprinkles')을 값 없이 찾는 질의. 무엇을 골라 두었는지는 앱에 남은 상태라 기록과 다를 수 있다. 아니면 undefined */
function withoutValue(key: string | undefined, q: GraphQuery | undefined, values: ValueButtons | undefined): GraphQuery | undefined {
  const name = key === undefined || !q?.role || !q.name ? undefined : values?.baseOf(key)?.split('|').slice(2).join('|');
  return name !== undefined && q!.name!.startsWith(name) ? { role: q!.role!, name } : undefined;
}

/**
 * 이 화면임을 보일 것들: 제목·고정 문구(목록 밖)와 이름이 고정된 조작 대상. 보이는 글자로 확인한다 — testId 로만 보면 문구가 바뀐 것을 놓친다.
 * 글자로 하나가 정해지지 않거나 누르면 이름이 바뀌는 버튼(renamedOf)이면 testId 로, 그것도 안 되면 뺀다(nth 는 자리가 바뀌면 남의 것을 가리킨다)
 */
export const checksOf = (screen: GraphScreen, renamed?: ReturnType<typeof renamedOf>, values?: ValueButtons): GraphQuery[] => allChecks(screen, renamed, values).slice(0, MAX_CHECKS);
/** 수를 줄이지 않은 것. 앞의 몇 개로는 페이지와 그 위에 메뉴를 연 화면을 가를 수 없다: 머리글이 같다 */
function allChecks(screen: GraphScreen, renamed?: ReturnType<typeof renamedOf>, values?: ValueButtons): GraphQuery[] {
  const { elements } = screen;
  const tree = flatTree(elements);
  const only = (q: GraphQuery): boolean => locateInTree(tree, q).length === 1;
  const isControl = (e: GraphElement): boolean => e.does?.some((d) => d !== 'scroll') ?? false;
  const lists = elements.filter((e) => e.does?.includes('scroll') && !isControl(e));
  const controls = elements.filter(isControl);
  /** 여러 항목(상품 상세 등)을 묶은 화면: 조작 대상 밖의 글자는 항목마다 다르다 */
  const several = (screen.titles?.length ?? 0) > 1;
  const picked: Array<{ query: GraphQuery; heading: boolean; order: number }> = [];
  elements.forEach((e, order) => {
    if (!e.find && !labelOf(e)) return;
    const control = isControl(e);
    // 버튼 안에 따로 그려진 글자는 그 버튼의 글자다
    const written = !control || labelOf(e) ? e : elements.find((o) => !isControl(o) && labelOf(o) && covers(e, o));
    const label = written ? labelOf(written) : '';
    const heading = !control && label === screen.title;
    if (control) {
      // 목록의 한 항목(번호가 든 id, 가격처럼 바뀌는 글자를 담은 카드)은 다음에 다른 것일 수 있다
      if ((label && !steady(label, MAX_CONTROL_LABEL)) || /\d/.test(e.testId ?? '') || elements.some((o) => !isControl(o) && labelOf(o) && !steady(labelOf(o), MAX_WORDING) && covers(e, o))) return;
    }
    else if (several || !steady(label, MAX_WORDING) || (!heading && (lists.some((l) => covers(l, e)) || controls.some((c) => covers(c, e))))) return;
    if (written && !written.find) return; // 그림에서 읽은 글자
    const named = control ? withoutValue(e.key, { role: e.role, name: e.name ?? '' }, values) : undefined;
    if (named && only(named)) { picked.push({ query: named, heading, order }); return; }
    const flips = control && renamed?.get(kindOf(e.key))?.has(label);
    const query = ([
      ...(written?.name && !flips ? [{ role: written.role, name: written.name, exact: true }] : []), ...(written?.text && !flips && !written.states?.secure ? [{ text: written.text, exact: true }] : []),
      ...(e.testId ? [{ testId: e.testId }] : []),
    ] satisfies GraphQuery[]).find(only);
    if (query) picked.push({ query, heading, order });
  });
  const seen = new Set<string>();
  const unique = picked.filter((p) => { const k = JSON.stringify(p.query); return seen.has(k) ? false : (seen.add(k), true); });
  // 많으면 앞에서부터 쓴다. 제목이 먼저다
  return unique.sort((a, b) => Number(b.heading) - Number(a.heading) || a.order - b.order).map((p) => p.query);
}

/**
 * 이동의 조작을 하기 전에 그 화면에서 해 둘 것(기록에서). 대상이 처음 본 화면에 없거나 꺼져 있었으면 처음 그 이동을 했을 때 먼저 한 조작 모두,
 * 처음 간 이동이고 갈 화면의 모습이 올 때마다 달랐으면 그때 먼저 한 조작 모두, 아니면 글자 넣기만(늘 켜져 있는 '찾기' 버튼도 글자를 넣어야 넘어간다) — 넣지 않고도 간 적이 있으면 없음
 */
function setupFor(graph: ScreenGraph, hop: Hop): { before: GraphAction[]; scroll: boolean; scrolled?: boolean; setup?: PathStep['setup'] } {
  const { from, to, action } = hop.move;
  const target = hop.screen.elements.find((e) => e.key === hop.action.element);
  const visits = graph.history.flatMap((e, at) => {
    if ('launch' in e || e.from !== from || e.action !== action || e.arrived !== to) return [];
    const done: GraphAction[] = [];
    for (let i = at - 1; i >= 0; i--) {
      const p = graph.history[i]!;
      if ('launch' in p || p.from !== from || p.arrived !== from) break;
      const a = hop.screen.actions.find((x) => x.id === p.action);
      if (a) done.unshift(a);
    }
    return [done];
  });
  const usable = (list: GraphAction[], tools: string[]): GraphAction[] => list.filter((a) => tools.includes(a.tool) && a.find).slice(-MAX_SETUP);
  if (!target || target.states?.disabled) {
    const first = visits[0] ?? [];
    const scrolled = first.some((a) => a.tool === 'scroll');
    return { before: usable(first, ['tap', 'type']), setup: 'ready', scrolled, scroll: scrolled || (!target && hop.screen.elements.some((e) => e.does?.includes('scroll'))) };
  }
  // 확인하는 것은 처음 본 모습이다. 올 때마다 모습이 다른 화면(담은 것이 보이는 장바구니)은, 이 이동으로 처음 갔을 때 먼저 한 조작까지 해야 그 모습이 된다
  const there = graph.screens.find((s) => s.id === to);
  const first = graph.history.findIndex((e) => e.arrived === to);
  const came = graph.history[first];
  if (visits[0] && there && !choosersIn(graph).opened.has(to) && there.fingerprints.length > 1 && came && !('launch' in came) && came.from === from && came.action === action) {
    // 이 화면에 다시 왔을 때 남아 있던 상태를 되돌린 것('팔로우 취소')은 뺀다: 처음 모습에 없던 버튼이라, 새로 띄운 앱에는 없다
    const at = visits[0].findIndex((a) => hop.screen.elements.some((e) => e.key === a.element));
    return { before: at < 0 ? [] : usable(visits[0].slice(at), ['tap', 'type']), scroll: false, setup: 'look' };
  }
  const typed = visits.map((v) => usable(v, ['type']));
  return { before: typed.some((t) => !t.length) ? [] : (typed[0] ?? []), scroll: false };
}

/**
 * 여러 화면에 있는 같은 버튼(탭 막대)이 이번 이동에서만 평소와 다른 화면으로 갔는가. 탭은 그 탭에서 마지막에 본 화면을 다시 열기도 하므로, 그 이동은
 * 탐색할 때 앞서 연 화면 덕에 통한 것이다. 간 화면에도 그 버튼이 있어야 탭으로 본다: 카드의 '열기' 버튼은 화면마다 다른 곳으로 가는 것이 맞다.
 * 간 화면에 그 버튼이 골라져 있으면 틀림없이 탭이다. 이때는 간 횟수와 상관없이 가장 먼저 간 곳이 그 탭의 첫 화면이다.
 * 화면 안의 '뒤로' 버튼도 온 곳으로 돌아갈 뿐이라, 새 화면으로 가는 길로는 탐색할 때만 통한 것이다
 */
function restoresLast(graph: ScreenGraph, { move, action, screen }: Hop): boolean {
  const to = graph.screens.find((s) => s.id === move.to);
  // 이름은 버튼이 아니라 그 안의 그림에 적혀 있기도 하다(Compose 의 화살표 버튼)
  const button = screen.elements.find((e) => e.key === action.element);
  if (isBackLabel(action.label) || (button && !labelOf(button) && screen.elements.some((e) => e !== button && isBackLabel(labelOf(e)) && covers(button, e)))) return true;
  if (to?.selections?.some((s) => s.includes(action.label))) return graph.moves.find((m) => m.action === move.action)!.to !== move.to;
  if (!to?.actions.some((a) => a.id === move.action)) return false;
  const times = new Map<string, number>();
  for (const m of graph.moves) if (m.action === move.action) times.set(m.to, (times.get(m.to) ?? 0) + m.count);
  return [...times.values()].some((n) => n > times.get(move.to)!);
}

/**
 * 여러 항목(상품, 주제)을 대신하는 화면에, 처음 본 것과 다른 항목으로 간 이동인가. 확인하는 것은 처음 본 항목의 모습이라 그 길로 가면 어긋난다.
 * 처음 간 이동이거나 누른 것의 이름에 그 화면의 제목이 있으면(다른 화면에서 연 같은 주제) 아니다
 */
function opensAnother(graph: ScreenGraph, { move, action }: Hop): boolean {
  const to = graph.screens.find((s) => s.id === move.to);
  if (!to || (to.titles?.length ?? 0) < 2 || action.label.toLowerCase().includes(to.title.toLowerCase())) return false;
  const came = graph.history.find((e) => e.arrived === to.id);
  return came !== undefined && !('launch' in came) && (came.from !== move.from || came.action !== move.action);
}

const KIND: Readonly<Record<string, string>> = { button: '버튼', link: '링크', checkbox: '체크박스', switch: '스위치', radio: '선택 버튼', tab: '탭', menuitem: '메뉴', option: '항목' };
/** 사람에게 보일 이름. 이름도 글자도 id 도 없는 버튼은 기록에 역할('button')이 이름으로 남는다: 어디로 가는지나 무엇 옆에 있는지로 부른다 */
function spokenLabel(a: GraphAction, screen: GraphScreen, to?: GraphScreen): string {
  const e = screen.elements.find((x) => x.key === a.element);
  const kind = KIND[a.label];
  if (!kind || (e ? e.role !== a.label || labelOf(e) || e.testId : a.find?.role !== a.label || a.find.name !== undefined)) return a.label;
  return `이름 없는 ${kind}${to?.title ? `('${to.title}'${/[가-힣]$/.test(to.title) ? (((to.title.charCodeAt(to.title.length - 1) - 0xac00) % 28) % 8 ? '으로' : '로') : '(으)로'} 감)` : a.find?.near ? `('${a.find.near.label}' 옆)` : ''}`;
}

export interface PathStep {
  tool: 'tap' | 'type' | 'scrollIntoView';
  find: GraphQuery;
  /** type 이 넣는 글자 */
  text?: string;
  /** 사람이 읽는 이름 */
  label: string;
  /** 이 조작으로 넘어가는 화면. 같은 화면에서 미리 해 두는 조작에는 없다 */
  to?: { id: string; title: string };
  /** 넘어가는 조작이면 기록의 그 이동. 어긋났을 때 이것을 빼고 다시 찾는다(PathOptions.without) */
  move?: MoveRef;
  /**
   * 이동 앞에 해 두는 조작인데, 기기에서 갈 때는 형편을 보고 뺄 수 있다(만든 테스트는 앱을 처음 상태로 띄우므로 그대로 한다).
   * ready: 다음에 누를 것이 기록에서는 없거나 꺼져 있었다 — 지금 누를 수 있으면 하지 않는다. look: 갈 화면을 처음 본 모습으로 만들 뿐이다 — 할 수 없으면 넘어간다
   */
  setup?: 'ready' | 'look';
  /** 켜고 끄는 버튼을 누르는 조작: 누르기 전과 누른 뒤의 이름으로 찾는 질의. 앞서 켜 둔 것이면 이미 `after` 라, 누르면 도로 꺼진다 */
  toggle?: { before: GraphQuery; after: GraphQuery };
  /** scrollIntoView: 탐색 때 밀고 나서 눌렀다(아니면 민 적은 없고 밀 수 있는 화면일 뿐이다) */
  scrolled?: true;
}
export interface ScreenPath {
  screen: { id: string; title: string };
  steps: PathStep[];
  /** 지나는 화면 수(미리 해 두는 조작은 세지 않는다) */
  hops: number;
  /** 도착한 화면에 보여야 할 것 */
  checks: GraphQuery[];
}
export interface PathOptions {
  /** 떠나는 화면. 없으면 그래프의 시작 화면 */
  from?: string;
  /** 누르지 않을 버튼(이름 전체 일치, 대소문자 무시 — 탐색과 같은 규칙) */
  avoid?: readonly string[];
  /** 지나지 않을 이동: 가 보니 기록과 다른 곳으로 간 것 */
  without?: readonly MoveRef[];
}
export type PathResult = { ok: true; path: ScreenPath } | { ok: false; reason: string };

export function pathTo(graph: ScreenGraph, target: string, options: PathOptions = {}): PathResult {
  const screen = graph.screens.find((s) => s.id === target);
  if (!screen) return { ok: false, reason: `그래프에 없는 화면: ${target}` };
  if (screen.loading) return { ok: false, reason: '불러오는 중에 기록된 화면이라 다시 만들 수 없음' };
  const route = routeTo(graph, target, { ...options, extra: (hop) => setupFor(graph, hop).before.length + (restoresLast(graph, hop) || opensAnother(graph, hop) ? RESTORES_COST : 0) });
  if (!route) return { ok: false, reason: options.avoid?.length && routeTo(graph, target, { ...options, avoid: [] }) ? '누르지 않을 버튼을 눌러야만 갈 수 있음' : '시작 화면에서 가는 기록된 길이 없음(뒤로 가기로만 갔거나, 가는 길의 버튼을 테스트로 찾을 수 없음)' };
  const renamed = renamedOf(graph), toggles = togglesOf(graph, renamed);
  const { values } = choosersIn(graph);
  const checks = checksOf(settledLook(graph, screen), renamed, values);
  if (!checks.length) return { ok: false, reason: '다시 봐도 같을 제목이나 버튼이 없음' };
  /** 넘어간 화면에 그 버튼이 없으면 켜고 끈 것이 아니라 넘어간 것이다 */
  const toggleOf = (a: GraphAction, arrived: GraphScreen): PathStep['toggle'] => {
    const kind = kindOf(a.element), names = a.tool === 'tap' ? toggles.get(kind) : undefined;
    const after = names?.includes(a.label) ? names.find((n) => n !== a.label) : undefined;
    if (!after || !arrived.elements.some((e) => kindOf(e.key) === kind)) return undefined;
    const named = (name: string): GraphQuery => ({ role: kind.split('|')[1]!, name, exact: true });
    return { before: named(a.label), after: named(after) };
  };
  const findOf = (a: GraphAction, at: GraphScreen): GraphQuery => { const q = a.tool === 'tap' ? withoutValue(a.element, a.find, values) : undefined; return q && locateInTree(flatTree(at.elements), q).length === 1 ? q : a.find!; };
  const step = (a: GraphAction, label: string, arrived: GraphScreen, at: GraphScreen): PathStep => {
    const toggle = toggleOf(a, arrived);
    return { tool: a.tool === 'type' ? 'type' : 'tap', find: findOf(a, at), label, ...(a.tool === 'type' ? { text: a.text ?? '' } : {}), ...(toggle ? { toggle } : {}) };
  };
  const steps = route.flatMap((hop): PathStep[] => {
    const { before, scroll, scrolled, setup } = setupFor(graph, hop);
    const to = graph.screens.find((s) => s.id === hop.move.to)!;
    const label = spokenLabel(hop.action, hop.screen, to);
    return [
      ...before.map((a) => ({ ...step(a, spokenLabel(a, hop.screen), hop.screen, hop.screen), ...(setup ? { setup } : {}) })),
      ...(scroll ? [{ tool: 'scrollIntoView' as const, find: findOf(hop.action, hop.screen), label, ...(scrolled ? { scrolled: true as const } : {}) }] : []),
      { ...step(hop.action, label, to, hop.screen), to: { id: to.id, title: to.title }, move: { from: hop.move.from, action: hop.move.action } },
    ];
  });
  const never = avoided(options.avoid);
  const blocked = steps.find((s) => never(s.label));
  if (blocked) return { ok: false, reason: `누르지 않을 버튼을 눌러야만 갈 수 있음: ${blocked.label}` };
  return { ok: true, path: { screen: { id: screen.id, title: screen.title }, steps, hops: route.length, checks } };
}

/** 데이터를 지우지 않고 다시 띄우면 뜨는 화면: 탐색이 그렇게 띄웠을 때 마지막으로 본 것. 첫 실행 안내처럼 한 번만 뜨는 시작 화면이 있는 앱에서 root 와 다르다 */
export function restartScreen(graph: ScreenGraph): string {
  const seen = graph.history.flatMap((e) => ('launch' in e && !e.reset && graph.screens.some((s) => s.id === e.arrived) ? [e.arrived] : []));
  return seen.at(-1) ?? graph.root;
}

export interface Places {
  /** 지금 화면이 그 화면인가. 화면이 조금 달라졌어도(버튼 하나가 없음) 그 화면에 가장 가까우면 그렇다 */
  isAt(root: SemanticNode, screen: string): boolean;
  /** 지금 화면에 가장 가까운 기록된 화면. 어느 것과도 가깝지 않으면 undefined */
  nearest(root: SemanticNode): GraphScreen | undefined;
}

const CONTROL_ROLES: ReadonlySet<string> = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'menuitem', 'option']);
const same = (s: string): string => s.replace(/\d+/g, '0').trim();
const ownLabel = (n: SemanticNode): string => (n.name || n.text || '').trim();
type Rect = NonNullable<SemanticNode['rect']>;
/** 화면을 절반 넘게 덮은 이름 없는 버튼(메뉴 뒤의 눌러서 닫는 막)은 그 자리의 글자를 이름으로 갖지 않는다 */
const isBackdrop = (n: { name?: string; text?: string; rect?: Rect }, screen: { width: number; height: number } | undefined): boolean =>
  !(n.name || n.text || '').trim() && !!n.rect && !!screen && 2 * n.rect.width * n.rect.height > screen.width * screen.height;
const firstLabel = (n: SemanticNode): string => ownLabel(n) || (n.children ?? []).reduce((found, c) => found || firstLabel(c), '');
/** 지금 화면에 적힌 글자(버튼·탭 안의 것은 그 버튼의 이름이라 뺀다)와 고른 탭·항목의 이름 */
function readNow(root: SemanticNode): { words: ReadonlySet<string>; selected: readonly string[] } {
  const words = new Set<string>(), selected: string[] = [];
  const visit = (n: SemanticNode): void => {
    if (n.states?.selected) { const label = same(firstLabel(n)); if (label) selected.push(label); return; }
    if (CONTROL_ROLES.has(n.role) && !isBackdrop(n, root.rect)) return;
    if (ownLabel(n)) words.add(ownLabel(n));
    n.children?.forEach(visit);
  };
  // 맨 바깥 노드의 이름은 앱의 이름이다(iOS): 앱과 이름이 같은 화면이 있으면 어느 화면이든 그 화면으로 보인다(실기 iPhone, 도넛 메뉴를 'Food Truck' 화면으로 봄)
  root.children?.forEach(visit);
  return { words, selected };
}

/**
 * 기록한 화면에서 버튼·탭 밖에 적힌 글자. 요소는 트리 순서(부모 먼저)로 기록되므로, 자리가 겹쳐도 버튼보다 앞에 있으면 그 버튼 안의 것이 아니다.
 * 덮는 막의 것으로 보면 그 화면에는 적힌 글자가 하나도 없는 것이 되어, 뒤에 남은 다른 화면의 제목을 가려내지 못한다
 */
function freeWords(s: GraphScreen): Set<string> {
  const size = s.size ?? s.elements.reduce((m, { rect: r }) => (r ? { width: Math.max(m.width, r.x + r.width), height: Math.max(m.height, r.y + r.height) } : m), { width: 0, height: 0 });
  const isOwner = (e: GraphElement): boolean => (CONTROL_ROLES.has(e.role) && !isBackdrop(e, size)) || !!e.states?.selected;
  return new Set(s.elements.filter((e, i) => !isOwner(e) && labelOf(e) && !s.elements.slice(0, i).some((c) => isOwner(c) && covers(c, e))).map(labelOf));
}

/** 기록할 때와 같이, 그려져 있고 화면 안에 있는 것만 남긴 트리(웹은 문서 전체: 밀면 나온다). 접힌 메뉴는 크기 없이, 또는 화면 밖 자리로 트리에 남기도 한다 */
function drawnOnly(root: SemanticNode, web: boolean): SemanticNode {
  const s = root.rect && root.rect.width > 0 && root.rect.height > 0 ? root.rect : undefined;
  const isSeen = ({ rect: r }: SemanticNode): boolean => !r || (r.width > 0 && r.height > 0 && (web || !s || (r.x < s.x + s.width && r.y < s.y + s.height && r.x + r.width > s.x && r.y + r.height > s.y)));
  const keep = (n: SemanticNode): SemanticNode[] => { const children = n.children?.flatMap(keep) ?? []; return isSeen(n) ? [children.length ? { ...n, children } : n.children ? { ...n, children: [] } : n] : children; };
  return { ...root, children: root.children?.flatMap(keep) ?? [] };
}

/** 처음 봤을 때 골라져 있던 탭·항목(켜 둔 체크박스는 빼고: 그것은 내용이다) */
const tabsOf = (s: GraphScreen): string => s.elements.filter((e) => e.states?.selected).map((e) => same(labelOf(e) || labelOf(s.elements.find((o) => o !== e && labelOf(o) && covers(e, o)) ?? e))).sort().join('\n');

/** 조작할 것의 모양들: id(번호 빼고)·역할·바뀌지 않을 글자. 글자를 따로 그린 버튼(Compose)은 안의 글자가 이름이다: 빼면 이름 없는 버튼끼리 모두 같아 보인다 */
const shapesOf = (s: GraphScreen): Set<string> => new Set(s.elements.filter((e) => e.does?.some((d) => d !== 'scroll')).map((e) => {
  const l = labelOf(e) || labelOf(s.elements.find((o) => o !== e && !o.does?.length && labelOf(o) && covers(e, o)) ?? e);
  return `${(e.testId ?? '').replace(/\d+/g, '')}|${e.role}|${steady(l, MAX_CONTROL_LABEL) ? l : ''}`;
}));

/** 넘어오는 도중에 기록돼 앞 화면의 것이 아직 섞인 화면인가: 제목과 고른 탭이 같고, 더 있는 것이 모두 바로 앞 화면의 것이다 */
function blurred(graph: ScreenGraph, mixed: GraphScreen, clean: GraphScreen): boolean {
  if (mixed.title !== clean.title || tabsOf(mixed) !== tabsOf(clean)) return false;
  const m = shapesOf(mixed), c = shapesOf(clean);
  if (!c.size || [...c].some((x) => !m.has(x))) return false;
  const before = new Set(graph.moves.filter((v) => v.to === mixed.id).flatMap((v) => [...shapesOf(graph.screens.find((s) => s.id === v.from)!)]));
  return [...m].every((x) => c.has(x) || before.has(x));
}
/** 도착해서 확인할 모습. 넘어오는 도중에 기록된 화면이면 섞이지 않게 기록된 같은 화면에 없는, 앞 화면의 것을 뺀다: 곧 사라진다. 이 화면에서 보지 못한 것을 더하지는 않는다 */
export function settledLook(graph: ScreenGraph, screen: GraphScreen): GraphScreen {
  const clean = graph.screens.find((s) => s !== screen && !s.loading && shapesOf(s).size < shapesOf(screen).size && blurred(graph, screen, s));
  if (!clean) return screen;
  const stays = new Set(clean.elements.map((e) => e.key));
  const before = new Set(graph.moves.filter((m) => m.to === screen.id).flatMap((m) => graph.screens.find((s) => s.id === m.from)!.elements.map((e) => e.key)));
  return { ...screen, elements: screen.elements.filter((e) => stays.has(e.key) || !before.has(e.key)) };
}

/** 앞 화면을 덮은 것(메뉴·시트)으로 보려면 그 화면에 없던 것이 이만큼은, 그 가운데 이 몫은 보여야 한다 */
const MIN_OVERLAY = 3;
const OVERLAY_SHARE = 0.8;

/**
 * 지금 화면이 기록된 어느 화면인지는 차례로 본다.
 * 0. 한 화면을 다른 화면(메뉴·시트)이 덮었으면 덮은 쪽이다: 뒤의 화면은 제목도 버튼도 트리에 남아 있지만, 그 화면에 없던 것이 여럿 보이면 덮인 것이다
 * 1. 제목이 적혀 있고 같은 탭이 골라져 있는가. 내용은 늘 달라지지만(담아 둔 것이 없는 보관함) 이 둘은 그대로다. 없다고 떨어뜨리지는 않는다: 제목이 내용인 화면도 있다.
 * 2. 화면마다 보여야 할 것(checksOf) 가운데 보이는 수에서 안 보이는 수를 뺀 값. 탭 막대처럼 여러 화면에 있는 버튼 몇 개로는 다른 화면을 그 화면으로 보지 않고,
 *    버튼이 적은 화면이 많은 화면을 이기지도 않는다. 모두 보여야 한다고 하면 켜고 끈 버튼 하나로 실패한다
 */
export function placesOf(graph: ScreenGraph): Places {
  /** 다른 화면에도 버튼 밖에 적혀 있는 글자(목록에 보이는 상품 이름)는 제목이어도 가르지 못한다 */
  const written = graph.screens.map((s) => ({ title: s.title, words: freeWords(s) }));
  const telling = (t: string, of: GraphScreen): boolean => t !== '' && !written.some((w) => w.title !== of.title && w.words.has(t));
  const renamed = renamedOf(graph), choosers = choosersIn(graph);
  const known = graph.screens.filter((s) => !s.loading).map((screen) => ({
    screen, checks: checksOf(screen, renamed, choosers.values), all: allChecks(screen, renamed, choosers.values), tree: flatTree(screen.elements), titles: [...new Set([screen.title, ...(screen.titles ?? [])])].filter((t) => telling(t, screen)), stands: written[graph.screens.indexOf(screen)]!.words,
    // 고르는 화면은 무엇이 골라져 있는지, 어디까지 밀려 열렸는지로 가르지 않는다: 아는 것 가운데 여럿이 보이면 그 화면이다
    choices: choosers.opened.has(screen.id) ? screen.actions.flatMap((a) => (a.tool === 'tap' && a.find?.name ? [a.find] : [])) : [],
    selections: choosers.opened.has(screen.id) ? [] : (screen.selections ?? [screen.elements.filter((e) => e.states?.selected).map(labelOf)]).map((c) => c.map(same).filter(Boolean)).filter((c) => c.length),
  })).filter((k) => k.checks.length > 0);
  type Known = (typeof known)[number];
  type Score = { of: Known; screen: GraphScreen; /** 제목이 보인다 */ titled: boolean; /** 가르는 제목이나 고른 탭이 다르다. 기록에서부터 버튼 안에만 있던 제목('본문으로' 링크)은 보이지 않는 것이 맞다 */ denied: boolean; seen: ReadonlySet<GraphQuery>; sure: number; score: number; /** 줄이지 않고 센 값 */ full: number };
  const scores = (whole: SemanticNode): Score[] => {
    const root = drawnOnly(whole, graph.app.platform === 'web'), now = readNow(root);
    const found = new Map<string, boolean>();
    const isSeen = (q: GraphQuery): boolean => { const k = JSON.stringify(q), v = found.get(k) ?? locateInTree(root, q).length > 0; found.set(k, v); return v; };
    return known.map((of) => {
      const { screen, titles, stands, selections } = of, choices = of.choices.filter(isSeen), isOpen = choices.length >= MIN_OVERLAY;
      const checks = isOpen ? choices : of.checks, all = isOpen ? choices : of.all;
      const titled = titles.some((t) => now.words.has(t));
      const picked = now.selected.length > 0 && selections.some((c) => now.selected.every((s) => c.includes(s)));
      const seen = new Set(all.filter(isSeen));
      return { of, screen, titled, denied: (!titled && titles.some((t) => stands.has(t))) || (now.selected.length > 0 && selections.length > 0 && !picked), seen, sure: Number(titled) + Number(picked), score: 2 * checks.filter(isSeen).length - checks.length, full: 2 * seen.size - all.length };
    });
  };
  /** 화면마다, 다른 화면의 기록에는 없는 확인할 것 */
  const own = new Map<Known, Map<Known, GraphQuery[]>>();
  const ownOf = (a: Known, b: Known): GraphQuery[] => {
    const row = own.get(a) ?? new Map<Known, GraphQuery[]>();
    own.set(a, row);
    const found = row.get(b) ?? a.all.filter((q) => !locateInTree(b.tree, q).length);
    row.set(b, found);
    return found;
  };
  const apart = (a: Score, b: Score): { mine: number; shown: number } => { const mine = ownOf(a.of, b.of); return { mine: mine.length, shown: mine.filter((q) => a.seen.has(q)).length }; };
  /** top 이 under 를 덮고 있는가 */
  const overlays = (top: Score, under: Score): boolean => {
    if (top.denied || top.seen.size < MIN_OVERLAY) return false;
    const { mine, shown } = apart(top, under);
    return shown >= MIN_OVERLAY && shown >= OVERLAY_SHARE * mine;
  };
  /** 덮었던 것이 닫힌 뒤인가: top 에만 있는 것은 안 보이고, under 의 것은 그대로다 */
  const closed = (top: Score, under: Score): boolean => {
    const a = apart(top, under), b = apart(under, top);
    return a.mine >= MIN_OVERLAY && a.shown <= (1 - OVERLAY_SHARE) * a.mine && b.shown >= OVERLAY_SHARE * b.mine;
  };
  const near = (s: Score): boolean => s.titled || s.score > 0;
  const ahead = (a: Score, b: Score): boolean => {
    if (a.sure !== b.sure) return a.sure > b.sure;
    const isShut = closed(b, a);
    if (isShut !== closed(a, b)) return isShut;
    // 버튼 하나만큼의 차이로는 앞의 열 개만으로 정하지 않는다
    return Math.abs(a.score - b.score) > 2 || a.full === b.full ? a.score > b.score : a.full > b.full;
  };
  // 서로 덮은 것으로 보이면(둘 다 다 보인다) 제목과 버튼 수로 돌아간다
  const beats = (a: Score, b: Score): boolean => { const over = overlays(a, b), under = overlays(b, a); return over !== under ? over : ahead(a, b); };

  return {
    isAt(root, screen) {
      const all = scores(root), mine = all.find((s) => s.screen.id === screen);
      if (!mine) return false;
      if (near(mine) && !all.some((s) => beats(s, mine))) return true;
      const best = all.reduce((a, b) => (beats(b, a) ? b : a));
      return near(best) && (blurred(graph, mine.screen, best.screen) || blurred(graph, best.screen, mine.screen));
    },
    nearest(root) {
      const best = scores(root).reduce<Score | undefined>((a, b) => (!a || beats(b, a) ? b : a), undefined);
      return best && near(best) ? best.screen : undefined;
    },
  };
}
