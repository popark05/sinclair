// 안 눌러 본 버튼을 둘로 나눈다: 이 화면의 것과, 여러 화면에 똑같이 있는 것(메뉴, 뒤로, 새로고침). 뒤의 것은 화면마다 남아 있어도 볼 곳이 아니다. 순수 함수.
import { isBackLabel, type GraphAction, type ScreenGraph } from '@sinclair/protocol';
import { untried } from './model.ts';

export interface Left { own: GraphAction[]; shared: GraphAction[] }

/** 화면의 이 몫, 그리고 적어도 이만큼의 화면에 있으면 여러 화면의 버튼이다 */
const SHARE = 0.15, AT_LEAST = 3;
/** 이만큼은 남아야 많이 남은 곳이다(약한 곳의 기준과 같다) */
export const MANY_UNTRIED = 4;
/** 이만큼의 화면만 눈에 띄게 한다. 다 띄면 아무것도 띄지 않는다 */
const MOST = 5;
const keyOf = (a: GraphAction): string => `${a.tool}|${a.label.trim().toLowerCase() || a.id}`;
const isBack = (a: GraphAction): boolean => a.tool === 'back' || isBackLabel(a.label);

function split(graph: ScreenGraph): Map<string, Left> {
  const on = new Map<string, number>(), tried = new Set<string>(), need = Math.max(AT_LEAST, Math.ceil(graph.screens.length * SHARE));
  for (const s of graph.screens) {
    const done = new Set(s.tried);
    for (const k of new Set(s.actions.map(keyOf))) on.set(k, (on.get(k) ?? 0) + 1);
    for (const a of s.actions) if (done.has(a.id)) tried.add(keyOf(a));
  }
  return new Map(graph.screens.map((s) => {
    const out: Left = { own: [], shared: [] };
    for (const a of untried(s)) {
      const k = keyOf(a);
      // 스크롤은 화면마다 다른 것을 민다. 어디서도 안 눌러 본 버튼은 처음 나온 화면의 것으로 센다: 빼면 아무 데도 남지 않은 것처럼 보인다
      const isShared = isBack(a) || (a.tool !== 'scroll' && (on.get(k) ?? 0) >= need && tried.has(k));
      if (!isShared) tried.add(k);
      out[isShared ? 'shared' : 'own'].push(a);
    }
    out.own.sort((a, b) => Number(a.tool === 'scroll') - Number(b.tool === 'scroll')); // 버튼이 먼저
    return [s.id, out];
  }));
}

const made = new WeakMap<ScreenGraph, Map<string, Left>>();
const NONE: Left = { own: [], shared: [] };
export function leftOn(graph: ScreenGraph, screen: string): Left {
  let left = made.get(graph);
  if (!left) made.set(graph, left = split(graph));
  return left.get(screen) ?? NONE;
}
/** 이 화면의 버튼이 가장 많이 남은 몇 곳. 지금 누를 수 없는 화면은 뺀다 */
export const mostLeft = (graph: ScreenGraph): ReadonlySet<string> => new Set(graph.screens.map((s) => ({ s, n: leftOn(graph, s.id).own.length })).filter((x) => x.n >= MANY_UNTRIED && !x.s.outOfReach).sort((a, b) => b.n - a.n).slice(0, MOST).map((x) => x.s.id));
