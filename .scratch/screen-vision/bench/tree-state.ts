// 화면 하나의 트리 상태를 숫자로만(screen-vision 15): 조작 노드·이름 없는 컨트롤·스크롤 영역·아무 정보도 없는 넓이. 화면 글자는 돌려주지 않는다.
import { SCROLLABLE_ROLES, type SemanticNode } from '../../../packages/protocol/src/index.ts';
import { unnamedControls } from '../../../packages/agent/src/ui-audit.ts';
export const CONTROLS = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'menuitem', 'textbox', 'searchbox', 'combobox', 'slider', 'option']);
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
export interface TreeState { nodes: number; controls: number; unnamed: number; scrollables: number; bigLeaves: number; blankPct: number }
const N = 40;
/** 화면의 이만큼을 혼자 덮는 잎은 안에 무엇이 있는지 알려 주지 않는다(지도·캔버스가 이름 하나로 온다) */
const BIG_LEAF = 0.25;
/** blankPct: 40×40 점 중 조작 노드도 글자도 없는 점의 비율. 여백도 세므로 혼자서 종류를 정하지 못한다 — 화면 그림과 함께 본다 */
export function treeState(root: SemanticNode): TreeState {
  const nodes = all(root), s = root.rect ?? { x: 0, y: 0, width: 0, height: 0 };
  const big = (n: SemanticNode): boolean => n !== root && !n.children?.length && !!n.rect && Math.max(0, Math.min(n.rect.x + n.rect.width, s.x + s.width) - Math.max(n.rect.x, s.x)) * Math.max(0, Math.min(n.rect.y + n.rect.height, s.y + s.height) - Math.max(n.rect.y, s.y)) >= s.width * s.height * BIG_LEAF;
  // 글자는 잎의 것만: 화면 전체 묶음이 이름을 가지면 모두 덮인 것으로 보인다
  const known = nodes.filter((n) => n !== root && n.rect && !big(n) && (CONTROLS.has(n.role) || (!n.children?.length && (n.name || n.text || n.value))));
  let blank = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = s.x + ((i + 0.5) * s.width) / N, y = s.y + ((j + 0.5) * s.height) / N;
    if (!known.some(({ rect: r }) => x >= r!.x && x < r!.x + r!.width && y >= r!.y && y < r!.y + r!.height)) blank++;
  }
  return { nodes: nodes.length, controls: nodes.filter((n) => CONTROLS.has(n.role)).length, unnamed: unnamedControls(root).length, scrollables: nodes.filter((n) => SCROLLABLE_ROLES.has(n.role)).length, bigLeaves: nodes.filter(big).length, blankPct: Math.round((blank * 100) / (N * N)) };
}
