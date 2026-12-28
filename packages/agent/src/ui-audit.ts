// 모델 없는 화면 점검(mobai-adoption 06): 트리만으로 확실한 것만. 지금은 이름 없는 컨트롤 하나.
// 넣지 않은 것 — 잘린 글자: 트리에는 전체 글자가 들어 있어 화면의 … 를 알 수 없다. 작은 터치 영역: 실기 설정 앱에서 24dp 로는 하나도 없고 48dp 로는 정상 컨트롤이 걸린다.
import { findNear, SCROLLABLE_ROLES, systemAlertOf, type SemanticNode } from '@sinclair/protocol';
import { isVolatileLabel } from './recording.ts';

const CONTROLS: ReadonlySet<string> = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'menuitem']);
const hasName = (n: SemanticNode): boolean => !!(n.name || n.text || n.placeholder) || (n.children ?? []).some(hasName);

type Rect = NonNullable<SemanticNode['rect']>;
/** 한 축의 구간 [시작, 끝] */
type Span = readonly [number, number];
const spanOf = (r: Rect, axis: 'x' | 'y'): Span => (axis === 'x' ? [r.x, r.x + r.width] : [r.y, r.y + r.height]);
const sizeOf = (r: Rect, axis: 'x' | 'y'): number => (axis === 'x' ? r.width : r.height);
/** rect 는 정수로 반올림돼 온다 */
const ROUND = 1;

function intersect(a: Rect, b: Rect | undefined): Rect {
  if (!b) return a;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

/** 스크롤 영역의 첫·마지막 가지가 가장자리에서 잘렸을 수 있는가. box: 그 영역의 보이는 부분.
 *  트리는 영역이 실제로 스크롤되는지 알려 주지 않으므로(웹의 ul 도 list) 자리로 본다. 확실하지 않으면 잘린 것으로 본다 — 놓치는 것보다 거짓 경고가 나쁘다 */
function maybeClipped(children: readonly SemanticNode[], i: number, box: Rect | undefined): boolean {
  const last = children.length - 1;
  if (i !== 0 && i !== last) return false;
  const r = children[i]!.rect, first = children[0]!.rect, end = children[last]!.rect;
  if (!r || !first || !end || !box) return true;
  // 늘어선 방향만 본다: 세로 목록의 줄은 늘 좌우 끝에 닿는다. 가지가 하나면 영역을 꽉 채우지 않은 쪽이 그 방향이다(둘 다 채우면 알 수 없다)
  const fills = (axis: 'x' | 'y'): boolean => Math.abs(sizeOf(r, axis) - sizeOf(box, axis)) <= ROUND;
  const axes: Array<'x' | 'y'> = last === 0 ? (['x', 'y'] as const).filter((a) => !fills(a)) : [Math.abs(end.x - first.x) > Math.abs(end.y - first.y) ? 'x' : 'y'];
  return !axes.length || axes.some((axis) => {
    const [from, to] = spanOf(r, axis), [lo, hi] = spanOf(box, axis);
    if (from < lo - ROUND || to > hi + ROUND) return true; // 밖으로 나감(iOS·웹은 rect 를 자르지 않는다)
    if (from > lo + ROUND && to < hi - ROUND) return false;
    // 가장자리에 딱 닿음: Android 는 보이는 만큼으로 줄인 rect 를 준다. 잘리지 않은 가지와 크기가 같으면 온전하다.
    // 양 끝끼리는 견주지 않는다(가로 카드 줄은 양쪽이 똑같이 삐져나온다) — 둘뿐이면 견줄 것이 서로밖에 없다
    const peers = children.length === 2 ? [children[1 - i]!] : children.slice(1, -1);
    return !peers.some((p) => p.rect && Math.abs(sizeOf(p.rect, axis) - sizeOf(r, axis)) <= ROUND);
  });
}

/** 화면 읽기 사용자가 무엇인지 알 수 없는 컨트롤들 */
export function unnamedControls(root: SemanticNode): SemanticNode[] {
  const out: SemanticNode[] = [];
  const alert = systemAlertOf(root);
  /** edge: 스크롤 영역의 가장자리에서 잘렸을 수 있는 가지 — 가장자리에 걸친 행은 자식(글자)이 아직 트리에 없다. box: 화면과 바깥 스크롤 영역들이 보여 주는 부분 */
  const visit = (n: SemanticNode, edge: boolean, box: Rect | undefined): void => {
    if (n === alert) return;
    if (CONTROLS.has(n.role)) {
      if (!edge && !hasName(n)) out.push(n);
      return; // 안의 스위치·아이콘은 이 컨트롤이 이름을 말한다
    }
    const children = n.children ?? [];
    const scrolls = SCROLLABLE_ROLES.has(n.role);
    const inner = scrolls && n.rect ? intersect(n.rect, box) : box;
    children.forEach((c, i) => visit(c, edge || (scrolls && maybeClipped(children, i, n.rect && inner)), inner));
  };
  visit(root, false, root.rect);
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
