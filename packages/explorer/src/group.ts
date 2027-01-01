// 전에 탐색한 기록에서, 고른 값만 다른 화면들(재료만 다른 도넛 편집, 다른 곳까지 밀려 열린 같은 메뉴)을 하나로 묶은 새 기록을 만든다. 받은 기록은 고치지 않는다.
// 탐색하며 가르는 규칙(same-screen.ts)과 같은 근거를, 남은 기록(순서·요소·이동)에서 찾는다. 기록에 없는 것(칸에 담긴 글)으로 정하던 것은 더 좁게 본다: 잘못 묶으면 다른 화면이 사라진다.
import { SCREEN_GRAPH_LIMITS, type GraphAction, type GraphMove, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { choosersOf, ValueButtons } from '@sinclair/screen-graph';
import { kindOfKey, likeness, signatureOfKey } from './view.ts';

const ALIKE = 0.6, SAME_CHOICES = 0.5, MAX_RENAMED = 3, MAX_TITLES = 8;

export interface Grouped { graph: ScreenGraph; /** 없어진 화면 → 그것을 대신하는 화면 */ into: ReadonlyMap<string, string> }

/** 묶을 것이 없으면 undefined */
export function groupCopies(graph: ScreenGraph): Grouped | undefined {
  const values = ValueButtons.of(graph);
  if (!values.size) return undefined;
  const screens = new Map(graph.screens.map((s) => [s.id, s])), order = new Map(graph.screens.map((s, i) => [s.id, i]));
  const into = new Map<string, string>();
  const of = (id: string): string => { let at = id; while (into.has(at)) at = into.get(at)!; return at; };
  const join = (a: string, b: string): void => { const [x, y] = [of(a), of(b)]; if (x !== y) { if (order.get(x)! < order.get(y)!) into.set(y, x); else into.set(x, y); } };
  const tapOf = (s: GraphScreen | undefined, id: string): GraphAction | undefined => s?.actions.find((a) => a.id === id && a.tool === 'tap');

  const controls = (s: GraphScreen) => s.elements.filter((e) => e.does?.length || e.states?.selected || e.states?.checked);
  /** 처음 본 모습에 아직 없던 것도 조작으로는 적혀 있다 */
  const keys = (s: GraphScreen): Array<[key: string, types: boolean]> => [...controls(s).map((e): [string, boolean] => [e.key, e.does?.includes('type') ?? false]), ...s.actions.flatMap((a): Array<[string, boolean]> => (a.element !== undefined && (a.tool === 'tap' || a.tool === 'type') ? [[a.element, a.tool === 'type']] : []))];
  const shapes = new Map(graph.screens.map((s) => [s.id, new Set(keys(s).map(([key, types]) => values.baseOf(key) ?? signatureOfKey(key, types)))]));
  const bases = new Map(graph.screens.map((s) => [s.id, new Set(keys(s).flatMap(([key]) => values.baseOf(key) ?? []))]));
  const shape = (s: GraphScreen): ReadonlySet<string> => shapes.get(s.id)!;
  const apart = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => { const both = [...a].filter((x) => b.has(x)).length; return a.size + b.size - 2 * both; };
  const titles = (s: GraphScreen): readonly string[] => s.titles ?? [s.title];
  const picked = (s: GraphScreen): string => (s.selections?.[0] ?? []).join('\n');
  const fieldsOf = (s: GraphScreen): string[] => s.elements.flatMap((e) => (e.does?.includes('type') && e.role !== 'searchbox' ? [e.key] : []));

  // 글을 바꾸니 제목이 그 글이 되고 나머지는 그대로였던 칸: 그 칸이 있는 화면의 제목은 이름일 뿐이다
  const titling = new Set(graph.moves.flatMap((m) => {
    const from = screens.get(m.from)!, to = screens.get(m.to), a = from.actions.find((x) => x.id === m.action && x.tool === 'type');
    return to && a?.element !== undefined && fieldsOf(from).includes(a.element) && fieldsOf(to).includes(a.element) && titles(to).includes(a.text!) && apart(shape(from), shape(to)) <= MAX_RENAMED ? [a.element] : [];
  }));
  const names = new Map(graph.screens.map((s) => [s.id, new Set(keys(s).flatMap(([key, types]) => (!types && titles(s).includes(key.replace(/#[1-9]\d*$/, '').split('|').slice(2).join('|')) ? [signatureOfKey(key, false)] : [])))]));
  /** 그런 칸이 있는 화면의 조작 대상에서, 이름을 단 버튼을 뺀 것 */
  const unnamed = (s: GraphScreen): ReadonlySet<string> => new Set([...shape(s)].filter((x) => !names.get(s.id)!.has(x)));
  const titlesFit = (a: GraphScreen, b: GraphScreen): boolean => titles(a).some((t) => titles(b).includes(t)) || fieldsOf(a).some((k) => titling.has(k) && fieldsOf(b).includes(k));
  /** 고른 값을 단 같은 버튼이 있는 두 화면이, 값과 이름을 빼면 같은 화면인가 */
  const fits = (a: GraphScreen, b: GraphScreen): boolean => a !== b && !a.loading && !b.loading && a.location === b.location && picked(a) === picked(b)
    && [...bases.get(a.id)!].some((x) => bases.get(b.id)!.has(x)) && titlesFit(a, b) && likeness(shape(a), shape(b)).labels >= ALIKE;

  const choosers = choosersOf(graph, values);
  const choices = new Map([...choosers.keys()].map((id) => [id, new Set(screens.get(id)!.actions.flatMap((a) => (a.tool === 'tap' ? [a.label] : [])))]));
  // 메뉴를 열었다 고르고 돌아온 곳은 연 곳이고, 저절로 바뀐 모습은 보던 화면이다
  const pairs: Array<[string, string]> = graph.screens.flatMap((s): Array<[string, string]> => (s.after !== undefined ? [[s.after, s.id]] : []));
  let opener: string | undefined, inside: string | undefined;
  for (const e of graph.history) {
    if ('launch' in e || e.from !== inside) opener = inside = undefined;
    if ('launch' in e || !screens.has(e.arrived) || !tapOf(screens.get(e.from), e.action)) { if (!('launch' in e) && e.arrived !== e.from) opener = inside = undefined; continue; }
    if (e.arrived === e.from) continue;
    if (opener !== undefined) pairs.push([opener, e.arrived]);
    opener = e.from;
    inside = e.arrived;
  }
  // 같은 목록의 같은 모양 버튼이 연 것들(도넛마다의 편집 화면)
  const opened = new Map<string, Set<string>>();
  for (const m of graph.moves) {
    const key = tapOf(screens.get(m.from), m.action)?.element;
    if (key === undefined || !screens.has(m.to) || choosers.has(m.from)) continue;
    const by = `${m.from}\n${kindOfKey(key)}`;
    opened.set(by, (opened.get(by) ?? new Set()).add(m.to));
  }
  for (const set of opened.values()) { const all = [...set]; for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) pairs.push([a, b]); }
  const named = (s: GraphScreen): string[] => fieldsOf(s).filter((k) => titling.has(k));
  for (const [i, a] of graph.screens.entries()) {
    for (const b of graph.screens.slice(i + 1)) if (bases.get(a.id)!.size && (apart(shape(a), shape(b)) === 0 || (named(a).some((k) => named(b).includes(k)) && apart(unnamed(a), unnamed(b)) === 0))) pairs.push([a.id, b.id]);
  }
  for (const [a, b] of pairs) if (!choosers.has(a) && !choosers.has(b) && fits(screens.get(a)!, screens.get(b)!)) join(a, b);

  // 메뉴는 그것을 연 화면들이 묶인 뒤에: 같은 화면의 같은 버튼이 열었거나, 고를 것이 많이 겹친다
  const openers = (id: string, base: string): Set<string> => new Set(graph.moves.flatMap((m) => (m.to === id && values.baseOf(tapOf(screens.get(m.from), m.action)?.element ?? '') === base ? [of(m.from)] : [])));
  const menus = [...choosers];
  for (const [i, [a, by]] of menus.entries()) {
    for (const [b, other] of menus.slice(i + 1)) {
      const base = [...by].find((x) => other.has(x)), [x, y] = [choices.get(a)!, choices.get(b)!];
      if (base === undefined) continue;
      const from = openers(b, base);
      if ([...openers(a, base)].some((f) => from.has(f)) || [...x].filter((c) => y.has(c)).length >= SAME_CHOICES * Math.min(x.size, y.size)) join(a, b);
    }
  }
  return into.size ? { graph: merged(graph, new Map([...into.keys()].map((id) => [id, of(id)])), values), into: new Map([...into.keys()].map((id) => [id, of(id)])) } : undefined;
}

function merged(graph: ScreenGraph, into: ReadonlyMap<string, string>, values: ValueButtons): ScreenGraph {
  const at = (id: string): string => into.get(id) ?? id;
  /** 화면과 조작 → 묶은 화면에서의 조작. 값만 다른 버튼은 처음 본 것 하나다 */
  const renamed = new Map<string, string>(), key = (screen: string, action: string): string => `${screen}\n${action}`;
  const screens = graph.screens.filter((s) => !into.has(s.id)).map((first): GraphScreen => {
    const all = [first, ...graph.screens.filter((s) => into.get(s.id) === first.id)];
    if (all.length === 1) { for (const a of first.actions) renamed.set(key(first.id, a.id), a.id); return relinked(first); }
    const actions: GraphAction[] = [], tried = new Set<string>();
    for (const s of all) {
      for (const a of s.actions) {
        let same = actions.find((x) => x.id === a.id || (x.tool === a.tool && x.element !== undefined && a.element !== undefined && values.same(x.element, a.element)));
        if (!same) { if (actions.length >= SCREEN_GRAPH_LIMITS.actions && !s.tried.includes(a.id)) continue; actions.push(same = a); }
        renamed.set(key(s.id, a.id), same.id);
      }
      for (const t of s.tried) tried.add(renamed.get(key(s.id, t))!);
    }
    const { outOfReach: _reach, ...rest } = first, isLeft = actions.some((a) => !tried.has(a.id));
    const selections = [...new Map(all.flatMap((s) => s.selections ?? []).map((x) => [x.join('\n'), x])).values()].slice(0, MAX_TITLES);
    return relinked({
      ...rest, titles: [...new Set(all.flatMap((s) => s.titles ?? [s.title]))].slice(0, MAX_TITLES), depth: Math.min(...all.map((s) => s.depth)), visits: all.reduce((n, s) => n + s.visits, 0),
      fingerprints: [...new Set(all.flatMap((s) => s.fingerprints))], ...(selections.length ? { selections } : {}), actions, tried: [...tried],
      ...(isLeft && all.every((s) => s.outOfReach || s.tried.length === s.actions.length) ? { outOfReach: true as const } : {}),
    });
  });
  /** 묶여 없어진 화면을 가리키던 것을 옮긴다. 자기 자신을 가리키게 되면 뺀다 */
  function relinked({ like, after, ...s }: GraphScreen): GraphScreen {
    return { ...s, ...(like !== undefined && at(like) !== s.id ? { like: at(like) } : {}), ...(after !== undefined && at(after) !== s.id ? { after: at(after) } : {}) };
  }
  const actionAt = (screen: string, action: string): string => renamed.get(key(screen, action)) ?? action;
  const moves = new Map<string, GraphMove>();
  for (const m of graph.moves) {
    const from = at(m.from), to = at(m.to), action = actionAt(m.from, m.action), by = JSON.stringify([from, to, action]), had = moves.get(by);
    if (from === to) continue;
    if (had) had.count += m.count; else moves.set(by, { from, to, action, count: m.count });
  }
  return {
    ...graph, root: at(graph.root), screens, moves: [...moves.values()],
    history: graph.history.map((e) => ('launch' in e ? { ...e, arrived: at(e.arrived) } : { from: at(e.from), action: actionAt(e.from, e.action), arrived: at(e.arrived) })),
    ...(graph.problems ? { problems: graph.problems.map((p) => ({ ...p, ...(p.from !== undefined ? { from: at(p.from) } : {}), ...(p.from !== undefined && p.action !== undefined ? { action: actionAt(p.from, p.action) } : {}), ...(p.screen !== undefined ? { screen: at(p.screen) } : {}) })) } : {}),
  };
}
