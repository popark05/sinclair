// 관문 1 채점(모델 없음). 답이 ref 면 그 노드의 가운데, 아니면 보낸 그림의 픽셀 좌표 — 어느 쪽이든 누를 점이 정답 상자 안이어야 맞다.
import type { SemanticNode } from '../../packages/protocol/src/index.ts';
import type { Case } from './capture.ts';
export interface Answer { ref: string; x: number; y: number }
export type Condition = 'text' | 'image' | 'boxes';
export interface Result { id: string; group: Case['group']; app: string; cond: Condition; rep: number; ok: boolean; answer: Answer; ms: number; input: number; output: number }
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];

/** ref 없음은 'none'. 글만 준 조건의 좌표는 본 적 없는 화면의 짐작이라 세지 않는다 */
export function right(c: Pick<Case, 'group' | 'root' | 'box' | 'scale'>, a: Answer, cond: Condition): boolean {
  // 트리에 없는 대상을 ref 로 답하면 틀림: 화면 전체 묶음의 가운데가 우연히 정답 상자에 든다
  if (c.group === 'missing' && a.ref !== 'none') return false;
  let p: { x: number; y: number } | undefined;
  if (a.ref !== 'none') { const r = all(c.root).find((n) => n.ref.replace(/^@/, '') === a.ref.replace(/^@/, ''))?.rect; if (r) p = { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
  else if (cond !== 'text' && a.x >= 0 && a.y >= 0) p = { x: a.x / c.scale, y: a.y / c.scale };
  return !!p && p.x >= c.box.x && p.x < c.box.x + c.box.width && p.y >= c.box.y && p.y < c.box.y + c.box.height;
}

/** spec 0005 관문 1: 어려운 20장 중 16장 이상을 두 번 다, 평범한 화면에서 새로 틀린 것 1장 이하. tap_at 은 트리에 없는 10장 중 8장 이상을 두 번 다 */
export function verdict(results: Result[], cond: Exclude<Condition, 'text'>) {
  const both = (id: string, c: Condition): boolean => { const r = results.filter((x) => x.id === id && x.cond === c); return r.length >= 2 && r.every((x) => x.ok); };
  const ids = (...g: Case['group'][]): string[] => [...new Set(results.filter((r) => g.includes(r.group)).map((r) => r.id))];
  const hard = ids('icon', 'missing').filter((id) => both(id, cond)).length, missing = ids('missing').filter((id) => both(id, cond)).length;
  const newlyWrong = ids('plain').filter((id) => both(id, 'text') && !both(id, cond));
  return { hard, hardOf: ids('icon', 'missing').length, missing, missingOf: ids('missing').length, newlyWrong, gate1: hard >= 16 && newlyWrong.length <= 1, tapAt: missing >= 8 };
}
