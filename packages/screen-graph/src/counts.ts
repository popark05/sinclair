import type { ScreenGraph } from '@sinclair/protocol';

export interface GraphCounts {
  screens: number; moves: number;
  /** 해 보지 않은 조작 */
  untried: number;
  /** 그 가운데, 마지막으로 끝까지 돌았을 때 할 수 없던 것(갈 길이 없거나 버튼이 보이지 않았다) */
  outOfReach: number;
  /** 만난 오류의 가짓수 */
  problems: number;
}
/** 지도가 얼마나 찼는가 */
export function countsOf(graph: ScreenGraph): GraphCounts {
  let untried = 0, outOfReach = 0;
  for (const s of graph.screens) {
    const done = new Set(s.tried), left = s.actions.filter((a) => !done.has(a.id)).length;
    untried += left;
    if (s.outOfReach) outOfReach += left;
  }
  return { screens: graph.screens.length, moves: graph.moves.length, untried, outOfReach, problems: graph.problems?.length ?? 0 };
}
