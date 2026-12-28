// 켜기/끄기·잠금/해제처럼 방향이 있는 버튼이 목표와 반대인지(screen-vision 19). 버튼 글자는 누르면 일어날 일이라, 이미 목표 상태이면 반대 글자가 보인다.
// 목표가 한쪽만 말할 때만 본다. 글자로 하는 짐작이라 막는 쪽은 한 번만 거부한다(loop.ts).

import type { SemanticNode } from '@sinclair/protocol';

/** 노드와 자식의 글자를 이은 것(카드 버튼은 제목과 할 일이 따로 있다) */
export const wordsOf = (n: SemanticNode | undefined): string => (n ? [n.name ?? n.text ?? '', ...(n.children ?? []).map(wordsOf)].filter(Boolean).join(' ') : '');

interface Pair { goal: readonly [RegExp, RegExp]; label: readonly [RegExp, RegExp]; says: readonly [string, string] }
const PAIRS: readonly Pair[] = [
  { says: ['켜기', '끄기'],
    goal: [/켜|켠|켤|켰|켭|turn(ing|ed)?\s+(\S+\s+){0,4}?on\b|switch on/i, /끄|끈|끌\s|껐|꺼|끕|turn(ing|ed)?\s+(\S+\s+){0,4}?off\b|switch off/i],
    label: [/\bturn on\b|켜기/i, /\bturn off\b|끄기/i] },
  { says: ['잠금', '잠금 해제'],
    goal: [/잠그|잠근|잠글|잠가|잠갔|잠급|(?<!un)lock\b/i, /잠금(을|를)?\s*(해제|풀|푼)|unlock/i],
    label: [/(?<!un)lock\b|잠그기|잠금(?!\s*해제)/i, /\bunlock\b|잠금\s*해제/i] },
];

/** 목표와 반대인 버튼이면 [목표의 방향, 버튼의 방향]. 모르거나 목표에 양쪽이 다 있으면 undefined */
export function oppositeOf(goal: string, label: string): { want: string; button: string } | undefined {
  for (const { goal: g, label: l, says } of PAIRS) {
    const want = [g[0].test(goal), g[1].test(goal)], has = [l[0].test(label), l[1].test(label)];
    if (want[0] === want[1] || has[0] === has[1]) continue;
    const w = want[0] ? 0 : 1, b = has[0] ? 0 : 1;
    if (w !== b) return { want: says[w], button: says[b] };
  }
  return undefined;
}

/** 모델이 스스로 결과를 확인하지 못했다고 쓴 요약 */
export const UNCONFIRMED = /확인(하지|되지|할 수|은 못|을 못)\s*(못|않|없|했)|(could ?n[o']t|unable to|not able to) (confirm|verify)/i;
