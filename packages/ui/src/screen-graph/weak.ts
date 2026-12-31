// 다 채운 지도에서 어디가 약한가: 오류가 났거나, 테스트가 실패했거나 없거나, 안 눌러 본 버튼이 많은 화면. 약한 순서로 준다.
import { isGuess, type ScreenGraph } from '@sinclair/protocol';
import { crashNode, nodeOfProblem } from './map-layout.ts';
import { PROBLEM_TEXT, screenName, untried } from './model.ts';

/** 화면별 테스트의 최근 상태. none 은 테스트가 없는 것, unknown 은 있지만 아직 돌리지 않은 것 */
export type TestState = 'passed' | 'failed' | 'none' | 'unknown';
export type WeakKind = 'problem' | 'test' | 'untried';
export interface WeakSpot {
  /** 지도의 자리(화면 id 나 앱이 꺼진 곳) */
  node: string;
  title: string;
  reasons: Array<{ kind: WeakKind; text: string }>;
  /** 가장 큰 까닭 */
  tone: 'sure' | 'guess' | 'failed' | 'untested' | 'untried';
  /** 그 자리에 보일 기호 */
  sign: string;
  /** 테스트가 실패했거나 없다. 가장 큰 까닭이 아니어도 카드에 따로 보인다 */
  test?: 'failed' | 'none';
}
export const TEST_TEXT = { failed: '테스트가 실패했어요', none: '테스트가 없어요' } as const;
/** 안 눌러 본 버튼이 이만큼이면 약한 곳 */
export const MANY_UNTRIED = 4;
const WEIGHT: Record<WeakSpot['tone'], number> = { sure: 100, failed: 60, guess: 50, untried: 30, untested: 20 };

/** tests 를 주지 않으면 테스트는 따지지 않는다(이 지도로 만든 테스트가 하나도 없으면 모든 화면이 약해 보인다) */
export function weakSpots(graph: ScreenGraph, tests?: Readonly<Record<string, TestState>>): WeakSpot[] {
  const found: Array<WeakSpot & { weight: number }> = [];
  const push = (node: string, title: string, marks: Array<{ tone: WeakSpot['tone']; kind: WeakKind; text: string; sign: string }>, test?: 'failed' | 'none'): void => {
    if (!marks.length) return;
    const by = marks.toSorted((a, b) => WEIGHT[b.tone] - WEIGHT[a.tone]);
    found.push({ node, title, reasons: by.map(({ kind, text }) => ({ kind, text })), tone: by[0]!.tone, sign: by[0]!.sign, ...(test ? { test } : {}), weight: by.reduce((n, m) => n + WEIGHT[m.tone], 0) });
  };
  const problems = (graph.problems ?? []).map((p, i) => ({ p, node: nodeOfProblem(graph, i), mark: { tone: isGuess(p) ? 'guess' as const : 'sure' as const, kind: 'problem' as const, text: PROBLEM_TEXT[p.kind], sign: isGuess(p) ? '?' : '!' } }));
  for (const s of graph.screens) {
    const left = untried(s).length, test = tests?.[s.id];
    push(s.id, screenName(s), [
      ...problems.filter((x) => x.node === s.id).map((x) => x.mark),
      ...(test === 'failed' ? [{ tone: 'failed' as const, kind: 'test' as const, text: TEST_TEXT.failed, sign: '×' }] : test === 'none' ? [{ tone: 'untested' as const, kind: 'test' as const, text: TEST_TEXT.none, sign: '–' }] : []),
      ...(left >= MANY_UNTRIED ? [{ tone: 'untried' as const, kind: 'untried' as const, text: `안 눌러 본 버튼 ${left}개`, sign: String(left) }] : []),
    ], test === 'failed' || test === 'none' ? test : undefined);
  }
  problems.forEach(({ p, node, mark }, i) => { if (node === crashNode(i)) push(node, screenName(graph.screens.find((s) => s.id === p.from)!), [mark]); });
  return found.sort((a, b) => b.weight - a.weight).map(({ weight: _weight, ...w }) => w);
}
