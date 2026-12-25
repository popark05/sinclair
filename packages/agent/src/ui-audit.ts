// 모델 없는 화면 점검(mobai-adoption 06): 트리만으로 확실한 것만. 지금은 이름 없는 컨트롤 하나.
// 넣지 않은 것 — 잘린 글자: 트리에는 전체 글자가 들어 있어 화면의 … 를 알 수 없다. 작은 터치 영역: 실기 설정 앱에서 24dp 로는 하나도 없고 48dp 로는 정상 컨트롤이 걸린다.
import { findNear, SCROLLABLE_ROLES, systemAlertOf, type SemanticNode } from '@sinclair/protocol';
import { isVolatileLabel } from './recording.ts';

const CONTROLS: ReadonlySet<string> = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'menuitem']);
const hasName = (n: SemanticNode): boolean => !!(n.name || n.text || n.placeholder) || (n.children ?? []).some(hasName);

/** 화면 읽기 사용자가 무엇인지 알 수 없는 컨트롤들 */
export function unnamedControls(root: SemanticNode): SemanticNode[] {
  const out: SemanticNode[] = [];
  const alert = systemAlertOf(root);
  /** edge: 스크롤 영역의 첫·마지막 가지 — 가장자리에 걸친 행은 자식(글자)이 아직 트리에 없다 */
  const visit = (n: SemanticNode, edge: boolean): void => {
    if (n === alert) return;
    if (CONTROLS.has(n.role)) {
      if (!edge && !hasName(n)) out.push(n);
      return; // 안의 스위치·아이콘은 이 컨트롤이 이름을 말한다
    }
    const children = n.children ?? [];
    children.forEach((c, i) => visit(c, edge || (SCROLLABLE_ROLES.has(n.role) && (i === 0 || i === children.length - 1))));
  };
  visit(root, false);
  return out;
}

/** 어느 컨트롤인지 한 마디: testId 끝, 없으면 같은 행의 글자, 그것도 없으면 크기(자리는 스크롤마다 바뀐다) */
export function controlLabel(root: SemanticNode, n: SemanticNode, hide: (s: string) => string): string {
  const id = n.testId?.split('/').pop();
  if (id && hide(id) === id) return id;
  const near = findNear(root, n.ref, [], { usable: (l) => l.length <= 60 && !isVolatileLabel(l) && hide(l) === l });
  if (near) return `"${near.label}" 옆`;
  return n.rect ? `크기 ${n.rect.width}×${n.rect.height}` : '자리 모름';
}
