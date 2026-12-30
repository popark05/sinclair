// 기록한 화면에서 요소 하나를 가리키는 질의 찾기. 맞는 수는 러너와 같은 규칙(protocol locateInTree)으로 센다.
import { locateInTree, type GraphElement, type GraphQuery, type SemanticNode } from '@sinclair/protocol';

/** 요소 목록을 한 겹 트리로(트리 구조가 없는 기록에서도 같은 규칙으로 세려고) */
export const flatTree = (elements: readonly GraphElement[]): SemanticNode => ({
  ref: 'root', role: 'root',
  children: elements.map((e, i) => ({
    ref: String(i), role: e.role,
    ...(e.name !== undefined ? { name: e.name } : {}), ...(e.text !== undefined ? { text: e.text } : {}), ...(e.testId !== undefined ? { testId: e.testId } : {}),
    ...(e.placeholder !== undefined ? { placeholder: e.placeholder } : {}), ...(e.states ? { states: e.states } : {}),
  })),
});

/** 요소의 정체로 만들 수 있는 질의, 오래 가는 것부터. 숫자가 든 id 는 항목 번호일 수 있어(newsCard:138) 글자 뒤로 미룬다 */
export function queriesOf(e: Pick<GraphElement, 'role' | 'name' | 'text' | 'testId' | 'placeholder' | 'states'>): GraphQuery[] {
  const byId = e.testId ? [{ testId: e.testId }] : [];
  const numbered = /\d/.test(e.testId?.split('/').pop() ?? '');
  return [
    ...(numbered ? [] : byId),
    ...(e.name ? [{ role: e.role, name: e.name, exact: true }] : []),
    ...(e.text && !e.states?.secure ? [{ text: e.text, exact: true }] : []),
    ...(numbered ? byId : []),
    ...(e.placeholder ? [{ placeholder: e.placeholder }] : []),
  ];
}

/**
 * elements[index] 만 가리키는 질의. 자기 것으로 안 되면 label(그 요소 안에 그려진 글자 — 눌러도 그 요소가 눌린다)의 것으로,
 * 그래도 여럿이면 몇 번째인지(nth)로. 정체가 없으면 undefined
 */
export function findQuery(elements: readonly GraphElement[], index: number, labelIndex?: number): GraphQuery | undefined {
  const tree = flatTree(elements);
  const own = [index, ...(labelIndex !== undefined ? [labelIndex] : [])].flatMap((i) => queriesOf(elements[i]!).map((q) => ({ q, ref: String(i) })));
  const matched = own.map(({ q, ref }) => { const refs = locateInTree(tree, q).map((n) => n.ref); return { q, at: refs.indexOf(ref), total: refs.length }; });
  const one = matched.find((m) => m.total === 1 && m.at === 0);
  if (one) return one.q;
  const nth = matched.find((m) => m.at >= 0);
  return nth ? { ...nth.q, nth: nth.at } : undefined;
}
