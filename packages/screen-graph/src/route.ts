// 시작 화면에서 한 화면까지 가는 가장 짧은 기록된 길.
import { OUTSIDE_APP, type GraphAction, type GraphMove, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';

/** 창을 닫으면 열었던 곳으로 돌아간다: 뒤로와 같이 어디로 갈지 정해져 있지 않다 */
const DISMISS = new Set(['ok', 'close', 'cancel', 'dismiss', '확인', '닫기', '취소']);
export interface Hop { move: GraphMove; screen: GraphScreen; action: GraphAction }

/** 누르지 않을 버튼인가: 이름 전체가 같은 것만, 대소문자 무시(탐색의 avoid 와 같다) */
export const avoided = (avoid: readonly string[] = []): ((label: string) => boolean) => { const names = new Set(avoid.map((a) => a.trim().toLowerCase())); return (label) => names.has(label.trim().toLowerCase()); };

/** 테스트로 다시 할 수 있는 이동만으로. 없으면 undefined, 떠나는 화면(기본은 시작 화면)이면 빈 배열 */
export function routeTo(graph: ScreenGraph, target: string, { from = graph.root, avoid }: { from?: string; avoid?: readonly string[] } = {}): Hop[] | undefined {
  const never = avoided(avoid);
  const screens = new Map(graph.screens.map((s) => [s.id, s]));
  const out = new Map<string, Hop[]>();
  // 같은 조작이 여러 화면으로 간 적이 있으면(마지막에 본 것을 다시 여는 탭) 가장 자주 간 곳만 믿는다
  const usual = new Map<string, GraphMove>();
  for (const m of graph.moves) { const k = JSON.stringify([m.from, m.action]); if (m.count > (usual.get(k)?.count ?? 0)) usual.set(k, m); }
  for (const move of usual.values()) {
    const screen = screens.get(move.from)!;
    const action = screen.actions.find((a) => a.id === move.action)!;
    if (move.to === OUTSIDE_APP || (action.tool !== 'tap' && action.tool !== 'type') || !action.find || DISMISS.has(action.label.trim().toLowerCase()) || never(action.label)) continue;
    out.set(move.from, [...(out.get(move.from) ?? []), { move, screen, action }]);
  }
  const queue: Array<{ at: string; hops: Hop[] }> = [{ at: from, hops: [] }];
  const seen = new Set([from]);
  for (let next = queue.shift(); next; next = queue.shift()) {
    if (next.at === target) return next.hops;
    for (const hop of out.get(next.at) ?? []) {
      if (seen.has(hop.move.to)) continue;
      seen.add(hop.move.to);
      queue.push({ at: hop.move.to, hops: [...next.hops, hop] });
    }
  }
  return undefined;
}
