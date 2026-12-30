// 화면 하나까지 가는 길(할 조작을 순서대로)과, 지금 화면이 기록된 어느 화면인지. 화면별 테스트와 Studio 의 '여기서 세션 시작' 이 같은 길을 쓴다.
// 렌더러(브라우저)도 읽으므로 node 모듈을 쓰지 않는다.
import { locateInTree, type GraphAction, type GraphElement, type GraphQuery, type GraphScreen, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { flatTree } from './find.ts';
import { avoided, routeTo, type Hop } from './route.ts';

const MAX_CHECKS = 10;
/** 이보다 긴 글자는 화면의 것이 아니라 내용(기사 제목 등)이다 */
const MAX_CONTROL_LABEL = 24;
const MAX_WORDING = 80;
/** 한 이동을 하려고 그 화면에서 먼저 한 조작의 상한(선택해야 켜지는 '완료' 버튼 등) */
const MAX_SETUP = 5;

const labelOf = (e: GraphElement): string => (e.name ?? e.text ?? '').trim();
/** 다음에 봐도 같을 글자인가. 숫자가 든 글자(시각·개수·가격)는 내용이다 */
const steady = (s: string, max: number): boolean => s.length > 0 && s.length <= max && !/\d/.test(s);
const covers = (outer: GraphElement, inner: GraphElement): boolean => !!outer.rect && !!inner.rect && outer.rect.x <= inner.rect.x && outer.rect.y <= inner.rect.y
  && inner.rect.x + inner.rect.width <= outer.rect.x + outer.rect.width && inner.rect.y + inner.rect.height <= outer.rect.y + outer.rect.height;

/**
 * 이 화면임을 보일 것들: 제목·고정 문구(목록 밖)와 이름이 고정된 조작 대상. 보이는 글자로 확인한다 — testId 로만 보면 문구가 바뀐 것을 놓친다.
 * 글자로 하나가 정해지지 않으면 testId 로, 그것도 안 되면 뺀다(nth 는 자리가 바뀌면 남의 것을 가리킨다)
 */
export function checksOf(screen: GraphScreen): GraphQuery[] {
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
    const query = ([
      ...(written?.name ? [{ role: written.role, name: written.name, exact: true }] : []), ...(written?.text && !written.states?.secure ? [{ text: written.text, exact: true }] : []),
      ...(e.testId ? [{ testId: e.testId }] : []),
    ] satisfies GraphQuery[]).find(only);
    if (query) picked.push({ query, heading, order });
  });
  const seen = new Set<string>();
  const unique = picked.filter((p) => { const k = JSON.stringify(p.query); return seen.has(k) ? false : (seen.add(k), true); });
  // 많으면 제목을 남기고 앞에서부터
  return unique.sort((a, b) => Number(b.heading) - Number(a.heading) || a.order - b.order).slice(0, MAX_CHECKS).map((p) => p.query);
}

/**
 * 이동의 조작을 하기 전에 그 화면에서 해 둘 것(기록에서). 대상이 처음 본 화면에 없거나 꺼져 있었으면 처음 그 이동을 했을 때 먼저 한 조작 모두,
 * 처음 간 이동이고 갈 화면의 모습이 올 때마다 달랐으면 그때 먼저 한 조작 모두, 아니면 글자 넣기만(늘 켜져 있는 '찾기' 버튼도 글자를 넣어야 넘어간다) — 넣지 않고도 간 적이 있으면 없음
 */
function setupFor(graph: ScreenGraph, hop: Hop): { before: GraphAction[]; scroll: boolean } {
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
    return { before: usable(first, ['tap', 'type']), scroll: first.some((a) => a.tool === 'scroll') || (!target && hop.screen.elements.some((e) => e.does?.includes('scroll'))) };
  }
  // 확인하는 것은 처음 본 모습이다. 올 때마다 모습이 다른 화면(담은 것이 보이는 장바구니)은, 이 이동으로 처음 갔을 때 먼저 한 조작까지 해야 그 모습이 된다
  const there = graph.screens.find((s) => s.id === to);
  const first = graph.history.findIndex((e) => e.arrived === to);
  const came = graph.history[first];
  if (visits[0] && there && there.fingerprints.length > 1 && came && !('launch' in came) && came.from === from && came.action === action) return { before: usable(visits[0], ['tap', 'type']), scroll: false };
  const typed = visits.map((v) => usable(v, ['type']));
  return { before: typed.some((t) => !t.length) ? [] : (typed[0] ?? []), scroll: false };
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
}
export type PathResult = { ok: true; path: ScreenPath } | { ok: false; reason: string };

export function pathTo(graph: ScreenGraph, target: string, options: PathOptions = {}): PathResult {
  const screen = graph.screens.find((s) => s.id === target);
  if (!screen) return { ok: false, reason: `그래프에 없는 화면: ${target}` };
  if (screen.loading) return { ok: false, reason: '불러오는 중에 기록된 화면이라 다시 만들 수 없음' };
  const route = routeTo(graph, target, options);
  if (!route) return { ok: false, reason: options.avoid?.length && routeTo(graph, target, { ...options, avoid: [] }) ? '누르지 않을 버튼을 눌러야만 갈 수 있음' : '시작 화면에서 가는 기록된 길이 없음(뒤로 가기로만 갔거나, 가는 길의 버튼을 테스트로 찾을 수 없음)' };
  const checks = checksOf(screen);
  if (!checks.length) return { ok: false, reason: '다시 봐도 같을 제목이나 버튼이 없음' };
  const step = (a: GraphAction): PathStep => ({ tool: a.tool === 'type' ? 'type' : 'tap', find: a.find!, label: a.label, ...(a.tool === 'type' ? { text: a.text ?? '' } : {}) });
  const steps = route.flatMap((hop): PathStep[] => {
    const { before, scroll } = setupFor(graph, hop);
    const to = graph.screens.find((s) => s.id === hop.move.to)!;
    return [...before.map(step), ...(scroll ? [{ tool: 'scrollIntoView' as const, find: hop.action.find!, label: hop.action.label }] : []), { ...step(hop.action), to: { id: to.id, title: to.title } }];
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

/**
 * 화면마다 보여야 할 것(checksOf) 가운데 보이는 수에서 안 보이는 수를 뺀 값으로 견준다. 탭 막대처럼 여러 화면에 있는 버튼 몇 개로는 다른 화면을 그 화면으로 보지 않고,
 * 버튼이 적은 화면이 많은 화면을 이기지도 않는다. 모두 보여야 한다고 하면 켜고 끈 버튼 하나로 실패한다
 */
export function placesOf(graph: ScreenGraph): Places {
  const known = graph.screens.filter((s) => !s.loading).map((screen) => ({ screen, checks: checksOf(screen) })).filter((k) => k.checks.length > 0);
  const scores = (root: SemanticNode) => known.map(({ screen, checks }) => ({ screen, score: 2 * checks.filter((q) => locateInTree(root, q).length > 0).length - checks.length }));
  return {
    isAt(root, screen) {
      const all = scores(root), mine = all.find((s) => s.screen.id === screen)?.score ?? 0;
      return mine > 0 && all.every((s) => s.score <= mine);
    },
    nearest(root) {
      const best = scores(root).reduce<{ screen: GraphScreen; score: number } | undefined>((a, b) => (!a || b.score > a.score ? b : a), undefined);
      return best && best.score > 0 ? best.screen : undefined;
    },
  };
}
