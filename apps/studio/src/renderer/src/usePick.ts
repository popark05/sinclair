// 고른 요소(Inspector 의 선택, 기기 화면 위의 상자, 세션의 요소 확인 대상이 함께 쓴다): 고른 그 화면에서만 산다.
// 트리를 읽을 때마다 번호(ref)가 새로 매겨져, 번호만 들고 있으면 다음 화면의 엉뚱한 요소에 상자가 남았다(실기 iPhone, 2027-01-02).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SemanticNode } from '@sinclair/protocol';
import type { StudioSnapshot } from '../../shared/studio-ipc.ts';

/** 두 트리의 글자·이름이 이만큼 같으면 같은 화면: 시각이나 개수, 글자 한둘은 저절로 바뀐다 */
const SAME_SHARE = 0.8;
/** 글자 하나짜리 버튼이 이만큼 모여 있으면 iPhone 의 키보드(앱의 트리에 섞여 온다) */
const KEYBOARD_KEYS = 10;

/** 값(입력한 글)과 자리는 보지 않는다. 글자 속 숫자는 볼 때마다 달라진다 */
const wordsOf = (n: SemanticNode): string => [n.testId ?? '', n.name ?? n.text ?? '', n.placeholder ?? ''].join('|').replace(/\d+/g, '0');
const identityOf = (n: SemanticNode): string => `${n.role}|${wordsOf(n)}`;
const keysIn = (n: SemanticNode): number => (n.role === 'button' && n.name?.length === 1 ? 1 : 0) + (n.children ?? []).reduce((sum, c) => sum + keysIn(c), 0);

function nodesOf(root: SemanticNode): SemanticNode[] {
  // 키를 다 담은 가장 안쪽 묶음. 맨 바깥뿐이면 키보드가 아니라 그런 앱이다
  let keyboard: SemanticNode | undefined = keysIn(root) >= KEYBOARD_KEYS ? root : undefined;
  for (let next = keyboard; next; next = next.children?.find((c) => keysIn(c) >= KEYBOARD_KEYS)) keyboard = next;
  const walk = (n: SemanticNode): SemanticNode[] => (n === keyboard && n !== root ? [] : [n, ...(n.children ?? []).flatMap(walk)]);
  return walk(root);
}

/** before 에서 고른 요소가 after 에도 있으면 거기서의 번호. 다른 화면이거나 그 요소가 없으면 undefined */
export function stillThere(before: StudioSnapshot, ref: string, after: StudioSnapshot): string | undefined {
  if (before.location !== after.location) return undefined;
  const was = nodesOf(before.root), now = nodesOf(after.root);
  const picked = was.find((n) => n.ref === ref);
  if (!picked) return undefined;
  const look = (nodes: SemanticNode[]): Set<string> => new Set(nodes.filter((n) => wordsOf(n) !== '||').map((n) => `${identityOf(n)}|${n.states?.selected ? '고름' : ''}`));
  const a = look(was), b = look(now), both = [...a].filter((x) => b.has(x)).length;
  if (both < SAME_SHARE * (a.size + b.size - both)) return undefined;
  // 번호는 앞에 무엇이 하나 끼어도 밀린다: 그 번호가 다른 것이면 같은 요소가 하나뿐일 때 그것으로
  const same = now.filter((n) => identityOf(n) === identityOf(picked));
  return (same.find((n) => n.ref === ref) ?? (same.length === 1 ? same[0] : undefined))?.ref;
}

/** 화면이 바뀌면 고른 것도 없어진다(그 화면으로 돌아와도 되살아나지 않는다) */
export function usePick(snapshot: StudioSnapshot | undefined): { ref: string | undefined; pick: (ref: string) => void; clear: () => void } {
  const [picked, setPicked] = useState<{ ref: string; on: StudioSnapshot }>();
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const ref = useMemo(() => (!picked || !snapshot ? undefined : picked.on === snapshot ? picked.ref : stillThere(picked.on, picked.ref, snapshot)), [picked, snapshot]);
  useEffect(() => { if (picked && ref === undefined) setPicked(undefined); }, [picked, ref]);
  const pick = useCallback((r: string): void => { if (latest.current) setPicked({ ref: r, on: latest.current }); }, []);
  const clear = useCallback((): void => setPicked(undefined), []);
  return { ref, pick, clear };
}
