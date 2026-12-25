// 화면 트리 노드 → locator 후보·속성(studio 04, 06): Inspector(렌더러)와 세션 턴의 결정적 locator(작업 프로세스)가 같은 규칙을 쓴다.
// 매치 수는 엔진과 같은 규칙(protocol locateInTree)으로 센다 — Inspector 가 1 이라고 하면 테스트에서도 하나로 정해진다.
import { findNear, locateInTree, type LocatorQuery, type SemanticNode } from '@sinclair/protocol';

export interface LocatorCandidate { code: string; query: LocatorQuery; count: number }
export interface Point { x: number; y: number }

import { jsString } from './js-string.ts';

export { jsString };

export function findNode(root: SemanticNode, ref: string): SemanticNode | undefined {
  if (root.ref === ref) return root;
  for (const c of root.children ?? []) { const f = findNode(c, ref); if (f) return f; }
  return undefined;
}

/** 우선순위: testId(가장 안정) → 역할+이름(정확) → 글자(정확) → placeholder. 질의를 만들 수 없는 노드는 빈 목록 */
export function locatorCandidates(root: SemanticNode, node: SemanticNode): LocatorCandidate[] {
  const out: Array<{ code: string; query: LocatorQuery }> = [];
  if (node.testId) out.push({ code: `screen.getByTestId(${jsString(node.testId)})`, query: { testId: node.testId } });
  if (node.name) out.push({ code: `screen.getByRole(${jsString(node.role)}, { name: ${jsString(node.name)}, exact: true })`, query: { role: node.role, name: node.name, exact: true } });
  if (node.text && !node.name && !node.states?.secure) out.push({ code: `screen.getByText(${jsString(node.text)}, { exact: true })`, query: { text: node.text, exact: true } });
  if (node.placeholder) out.push({ code: `screen.getByPlaceholder(${jsString(node.placeholder)})`, query: { placeholder: node.placeholder } });
  return out.map((c) => ({ ...c, count: locateInTree(root, c.query).length }));
}

/** 그 점(기기 픽셀)을 품은 가장 안쪽 노드. 같은 깊이에서 겹치면 문서 순서상 나중(위에 그려진) 것 */
export function nodeAt(root: SemanticNode, p: Point): SemanticNode | undefined {
  const inside = (n: SemanticNode): boolean => !!n.rect && p.x >= n.rect.x && p.y >= n.rect.y && p.x <= n.rect.x + n.rect.width && p.y <= n.rect.y + n.rect.height;
  if (!inside(root)) return undefined;
  let hit = root;
  for (const c of root.children ?? []) { const d = nodeAt(c, p); if (d) hit = d; }
  return hit;
}

/** 속성 행 [이름, 값]. secure 노드의 값은 보이지 않는다 */
export function nodeProps(n: SemanticNode): Array<[string, string]> {
  const rows: Array<[string, string]> = [['ref', n.ref], ['role', n.role]];
  if (n.name !== undefined) rows.push(['name', n.name]);
  if (n.text !== undefined) rows.push(['text', n.states?.secure ? '(secure — 가림)' : n.text]);
  if (n.value !== undefined || n.states?.secure) rows.push(['value', n.states?.secure ? '(secure — 가림)' : String(n.value)]);
  if (n.testId !== undefined) rows.push(['testId', n.testId]);
  if (n.placeholder !== undefined) rows.push(['placeholder', n.placeholder]);
  if (n.rect) rows.push(['rect', `${n.rect.x},${n.rect.y} ${n.rect.width}×${n.rect.height}`]);
  const states = Object.entries(n.states ?? {}).filter(([, v]) => v).map(([k]) => k);
  if (states.length) rows.push(['states', states.join(', ')]);
  return rows;
}

/** 트리 한 줄: 역할 "이름(또는 글자)" · testId 끝(리소스 id 의 이름 부분) */
export function treeLabel(n: SemanticNode): string {
  const label = n.name ?? (n.states?.secure ? undefined : n.text);
  const id = n.testId ? n.testId.split('/').pop() : undefined;
  return `${n.role}${label ? ` "${label.length > 40 ? `${label.slice(0, 40)}…` : label}"` : ''}${id ? ` · ${id}` : ''}`;
}

/** 이름 없는 행 안에서 탭해도 그 행이 눌리는 글자들: 따로 조작되는 자손(버튼·스위치·입력칸) 안은 뺀다 */
const PASSIVE_ROLES = new Set(['text', 'image', 'group', 'view']);
function labelsOf(node: SemanticNode): SemanticNode[] {
  return (node.children ?? []).filter((c) => PASSIVE_ROLES.has(c.role)).flatMap((c) => [...(c.text ? [c] : []), ...labelsOf(c)]);
}

/** 그 화면에서 정확히 하나로 정해지는 첫 후보(우선순위대로). 자기 것으로 안 되는 이름 없는 버튼(Android 목록의 행)은 그 안의 글자로. 없으면 undefined — 결정적 내보내기가 TODO 로 남긴다 */
export function uniqueLocator(root: SemanticNode, ref: string): string | undefined {
  const node = findNode(root, ref);
  if (!node) return undefined;
  const sources = node.role === 'button' && !node.name ? [node, ...labelsOf(node)] : [node];
  const own = sources.flatMap((n) => locatorCandidates(root, n)).find((c) => c.count === 1)?.code;
  if (own) return own;
  // 같은 모양이 여럿: 같은 행의 글자로 좁힌다(가격·개수처럼 숫자가 든 글자는 바뀌므로 쓰지 않는다)
  const label = node.name ?? (node.states?.secure ? undefined : node.text);
  const named: LocatorQuery = { role: node.role, ...(label ? { name: label, exact: true } : {}) };
  const byName = locateInTree(root, named).some((n) => n.ref === ref); // 글자가 곧 이름인 역할(버튼 등)이 아니면 역할만으로
  const query: LocatorQuery = byName ? named : { role: node.role };
  const near = findNear(root, ref, locateInTree(root, query).map((n) => n.ref).filter((r) => r !== ref), { usable: (l) => !/\d/.test(l) });
  if (!near) return undefined;
  return `screen.getByRole(${jsString(node.role)}, { ${byName && label ? `name: ${jsString(label)}, exact: true, ` : ''}near: { label: ${jsString(near.label)}, up: ${near.up}${near.offset !== undefined ? `, offset: ${near.offset}` : ''} } })`;
}
