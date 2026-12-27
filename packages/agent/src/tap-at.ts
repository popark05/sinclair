// 좌표 탭(screen-vision 08)의 판단: 모델이 고른 그림의 점이 어느 노드에 묶이는지, 누르기 직전에 그 자리가 모델이 본 그대로인지.
// 원칙은 '모르면 누르지 않는다' — 좌표 탭은 이름으로 다시 확인할 수 없어, 어긋난 채 누르면 무엇을 눌렀는지도 알 수 없다.
import type { CacheTarget, Observation, SemanticNode } from '@sinclair/protocol';
import type { Point } from './image.ts';
import { INTERACTIVE_ROLES } from './ledger.ts';
import { peakDiff } from './pixels.ts';
import { cacheTargetOf } from './recording.ts';
import { exactMatches } from './replay.ts';

/** 점 주변을 볼 반경: 화면 긴 변의 이만큼(폰에서 약 24dp — 아이콘 하나) */
const AROUND = 0.03;
/** 점 주변에서 가장 많이 바뀐 칸(peakDiff)의 상한. 가는 선 하나가 칸을 지나가면 0.1 을 넘고, 압축·안티앨리어싱의 흔들림은 0.03 아래다 */
export const POINT_DIFF_THRESHOLD = 0.06;
/** 이보다 넓은 노드(화면 대비)는 대상이 아니라 틀이다 */
const MAX_NODE_AREA = 0.1;
/** 점이 노드 가운데에서 이 비율(변 대비) 안이면 tap(ref) 와 같은 것으로 보고 그렇게 녹화한다 */
const CENTER = 0.15;

const inside = (n: SemanticNode, p: Point): boolean => !!n.rect && p.x >= n.rect.x && p.x < n.rect.x + n.rect.width && p.y >= n.rect.y && p.y < n.rect.y + n.rect.height;
const hasControl = (n: SemanticNode): boolean => (n.children ?? []).some((c) => INTERACTIVE_ROLES.has(c.role) || hasControl(c));

/** 점을 묶을 노드: 점을 감싼 가장 안쪽 조작 노드가 작고, 안에 다른 조작 노드가 없고, 기술자로 하나로 정해질 때만 */
export function nodeAt(root: SemanticNode, p: Point): { node: SemanticNode; target: CacheTarget; centered: boolean } | undefined {
  let node: SemanticNode | undefined;
  const visit = (n: SemanticNode): void => { if (INTERACTIVE_ROLES.has(n.role) && inside(n, p)) node = n; for (const c of n.children ?? []) visit(c); };
  visit(root);
  const r = node?.rect, s = root.rect;
  if (!node || !r || !s || hasControl(node) || r.width * r.height > s.width * s.height * MAX_NODE_AREA) return undefined;
  const target = cacheTargetOf(node);
  if (exactMatches(target, root).length !== 1) return undefined;
  return { node, target, centered: Math.abs(p.x - (r.x + r.width / 2)) <= r.width * CENTER && Math.abs(p.y - (r.y + r.height / 2)) <= r.height * CENTER };
}

const pngWidth = (png: Uint8Array): number => new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16);

/** 모델이 본 그림의 점 주변과 지금 그림의 점 주변이 같은가. 비교할 수 없으면 false(누르지 않는다) */
export function sameAround(seen: Observation, a: Point, now: Observation, b: Point): boolean {
  const s = seen.root.rect;
  if (!seen.pixels || !now.pixels || seen.pixels.byteLength < 24 || !s || !s.width) return false;
  const k = pngWidth(seen.pixels) / s.width; // iOS·웹의 트리는 포인트(CSS px), 그림은 픽셀
  const r = Math.max(s.width, s.height) * AROUND;
  const px = (p: Point): Point => ({ x: (p.x - s.x) * k, y: (p.y - s.y) * k });
  const diff = peakDiff(seen.pixels, now.pixels, px(a), px(b), r * k);
  return diff !== undefined && diff <= POINT_DIFF_THRESHOLD;
}
