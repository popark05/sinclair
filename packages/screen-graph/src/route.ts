// 시작 화면에서 한 화면까지 가는, 기록된 길 가운데 가장 적게 조작하는 것.
import { OUTSIDE_APP, type GraphAction, type GraphMove, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { choosersIn } from './values.ts';

/** 창을 닫으면 열었던 곳으로 돌아간다: 뒤로와 같이 어디로 갈지 정해져 있지 않다 */
const DISMISS = new Set(['ok', 'close', 'cancel', 'dismiss', '확인', '닫기', '취소']);
/** 한 화면의 한 조작 */
export type MoveRef = Pick<GraphMove, 'from' | 'action'>;
export interface Hop { move: GraphMove; screen: GraphScreen; action: GraphAction }

/** 누르지 않을 버튼인가: 이름 전체가 같은 것만, 대소문자 무시(탐색의 avoid 와 같다) */
export const avoided = (avoid: readonly string[] = []): ((label: string) => boolean) => { const names = new Set(avoid.map((a) => a.trim().toLowerCase())); return (label) => names.has(label.trim().toLowerCase()); };

/** 테스트로 다시 할 수 있는 이동만으로. 없으면 undefined, 떠나는 화면(기본은 시작 화면)이면 빈 배열. extra 는 그 이동에 더 매기는 조작 수(앞에 더 해야 하는 조작), without 은 지나지 않을 이동 */
export function routeTo(graph: ScreenGraph, target: string, { from = graph.root, avoid, without = [], extra = () => 0 }: { from?: string; avoid?: readonly string[]; without?: readonly MoveRef[]; extra?: (hop: Hop) => number } = {}): Hop[] | undefined {
  const options = { from, without, extra, never: avoided(avoid) };
  const [usual, tied] = usualMoves(graph), choosers = choosersIn(graph);
  // 그 길로는 갈 수 없을 때만 횟수가 같은 나머지도 쓴다: 담은 뒤의 보관함처럼 앱의 상태에 따라 달리 갔거나, 잘못 적힌 이동이 먼저 있었던 것이다
  const among = (back: Backs): Hop[] | undefined => find(graph, target, usual, { ...options, back }) ?? (tied.length ? find(graph, target, [...usual, ...tied], { ...options, back }) : undefined);
  if (!choosers.opened.size) return among(() => true);
  // 메뉴에서 고르고 돌아간 길은 다른 길이 없을 때만. 그때도 메뉴를 연 화면에서 그렇게 간 적이 있는 것이 먼저다
  const went = new Set(graph.history.flatMap((e, i) => { const before = graph.history[i - 1]; return 'launch' in e || !before || 'launch' in before || before.arrived !== e.from ? [] : [`${before.from}\n${e.from}\n${e.arrived}`]; }));
  return among((m) => !choosers.returns(m)) ?? among((m, came) => !choosers.returns(m) || went.has(`${came}\n${m.from}\n${m.to}`)) ?? among(() => true);
}
/** 이 이동을 길에 쓰는가. came 은 그 앞의 화면 */
type Backs = (m: GraphMove, came: string | undefined) => boolean;

/** 같은 조작이 여러 화면으로 간 적이 있으면(마지막에 본 것을 다시 여는 탭) 가장 자주 간 곳만 믿는다. 횟수가 같으면 먼저 간 곳이고, 나머지는 tied */
function usualMoves(graph: ScreenGraph): [usual: GraphMove[], tied: GraphMove[]] {
  const usual = new Map<string, GraphMove>();
  const key = (m: GraphMove): string => JSON.stringify([m.from, m.action]);
  for (const m of graph.moves) if (m.count > (usual.get(key(m))?.count ?? 0)) usual.set(key(m), m);
  return [[...usual.values()], graph.moves.filter((m) => usual.get(key(m)) !== m && usual.get(key(m))!.count === m.count)];
}

interface FindOptions { from: string; without: readonly MoveRef[]; extra: (hop: Hop) => number; never: (label: string) => boolean; back: Backs }
function find(graph: ScreenGraph, target: string, moves: readonly GraphMove[], { from, without, extra, never, back }: FindOptions): Hop[] | undefined {
  const screens = new Map(graph.screens.map((s) => [s.id, s]));
  const out = new Map<string, Hop[]>(), { opened } = choosersIn(graph);
  for (const move of moves) {
    if (without.some((w) => w.from === move.from && w.action === move.action)) continue;
    const screen = screens.get(move.from)!;
    const action = screen.actions.find((a) => a.id === move.action)!;
    if (move.to === OUTSIDE_APP || (action.tool !== 'tap' && action.tool !== 'type') || !action.find || DISMISS.has(action.label.trim().toLowerCase()) || never(action.label)) continue;
    out.set(move.from, [...(out.get(move.from) ?? []), { move, screen, action }]);
  }
  // 조작 수가 같은 것끼리 모아 적은 것부터 본다. 수가 같으면 먼저 찾은 길
  const byCost: Array<Array<{ at: string; hops: Hop[] }>> = [[{ at: from, hops: [] }]];
  const seen = new Set<string>();
  for (let cost = 0; cost < byCost.length; cost++) {
    for (const next of byCost[cost] ?? []) {
      // 고르는 메뉴는 어디서 열었는지에 따라 돌아갈 곳이 다르다
      const came = next.hops.at(-1)?.move.from, state = opened.has(next.at) ? `${came}\n${next.at}` : next.at;
      if (seen.has(state)) continue;
      seen.add(state);
      if (next.at === target) return next.hops;
      for (const hop of out.get(next.at) ?? []) if (!seen.has(hop.move.to) && back(hop.move, came)) (byCost[cost + 1 + extra(hop)] ??= []).push({ at: hop.move.to, hops: [...next.hops, hop] });
    }
  }
  return undefined;
}
