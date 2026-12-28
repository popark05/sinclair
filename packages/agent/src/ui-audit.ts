// 모델 없는 화면 점검(mobai-adoption 06): 트리만으로 확실한 것만. 지금은 이름 없는 컨트롤 하나.
// 넣지 않은 것 — 잘린 글자: 트리에는 전체 글자가 들어 있어 화면의 … 를 알 수 없다. 작은 터치 영역: 실기 설정 앱에서 24dp 로는 하나도 없고 48dp 로는 정상 컨트롤이 걸린다.
import { findNear, SCROLLABLE_ROLES, systemAlertOf, type SemanticNode } from '@sinclair/protocol';
import { isVolatileLabel } from './recording.ts';

const CONTROLS: ReadonlySet<string> = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'menuitem']);
const hasName = (n: SemanticNode): boolean => !!(n.name || n.text || n.placeholder) || (n.children ?? []).some(hasName);

type Rect = NonNullable<SemanticNode['rect']>;
/** 잘릴 수 있는 테두리. axis: 항목이 늘어선 방향, 모르면(항목 하나) 둘 다 */
interface Clip { rect: Rect | undefined; axis: 'x' | 'y' | undefined }

const span = (r: Rect, axis: 'x' | 'y'): [number, number] => axis === 'x' ? [r.x, r.x + r.width] : [r.y, r.y + r.height];
/** 테두리에 닿거나 넘쳤다. 좌우를 꽉 채운 것은 가로로 잘린 것이 아니다(보통의 목록 행) */
function touches(r: Rect, clip: Rect, axis: 'x' | 'y'): boolean {
  const [a, b] = span(r, axis), [lo, hi] = span(clip, axis);
  const start = a <= lo + 1, end = b >= hi - 1;
  return axis === 'x' ? start !== end : start || end;
}
/** 이름은 컨트롤의 자식에서 오므로 컨트롤 자신이 테두리에 걸렸는지만 본다. 자리를 모르면 걸린 것으로 친다 */
const mayBeCut = (n: SemanticNode, clips: readonly Clip[]): boolean => clips.some(({ rect, axis }) =>
  !n.rect || !rect || (axis ? [axis] : ['x', 'y'] as const).some((x) => touches(n.rect!, rect, x)));

function axisOf(children: readonly SemanticNode[]): 'x' | 'y' | undefined {
  const a = children[0]?.rect, b = children.at(-1)?.rect;
  if (children.length < 2 || !a || !b) return undefined;
  return Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y';
}

/** 화면 읽기 사용자가 무엇인지 알 수 없는 컨트롤들 */
export function unnamedControls(root: SemanticNode): SemanticNode[] {
  const out: SemanticNode[] = [];
  const alert = systemAlertOf(root);
  /** clips: 스크롤 영역의 첫·마지막 가지에 있으면 그 영역과 화면 — 가장자리에 걸친 행은 자식(글자)이 아직 트리에 없다 */
  const visit = (n: SemanticNode, clips: readonly Clip[]): void => {
    if (n === alert) return;
    if (CONTROLS.has(n.role)) {
      if (!hasName(n) && !mayBeCut(n, clips)) out.push(n);
      return; // 안의 스위치·아이콘은 이 컨트롤이 이름을 말한다
    }
    const children = n.children ?? [];
    const axis = axisOf(children);
    const edge: readonly Clip[] = SCROLLABLE_ROLES.has(n.role) ? [...clips, { rect: n.rect, axis }, ...(root.rect ? [{ rect: root.rect, axis }] : [])] : clips;
    children.forEach((c, i) => visit(c, i === 0 || i === children.length - 1 ? edge : clips));
  };
  visit(root, []);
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
