// 탐색 Run 의 목표·예산(spec 0003 티켓 04): control-plane 등록 검증과 에이전트(클레임 응답)가 같은 닫힌 검증기를 쓴다.
import { describe, it, expect } from 'vitest';
import { parseExploreRunSpec, EXPLORE_GOAL_MAX, withKnownFindings, KNOWN_FINDINGS_LIMITS } from '../src/index.ts';

describe('parseExploreRunSpec', () => {
  it('목표와 예산(턴·시간, 선택 토큰)을 그대로 돌려준다', () => {
    const spec = { goal: '장바구니를 둘러본다', budget: { maxTurns: 40, timeoutMs: 900_000, maxTokens: 200_000 } };
    expect(parseExploreRunSpec(spec)).toEqual({ ok: true, value: spec });
    expect(parseExploreRunSpec({ goal: 'g', budget: { maxTurns: 1, timeoutMs: 1000 } })).toMatchObject({ ok: true });
  });

  it.each([
    ['객체가 아님', 'g', /explore/],
    ['목표 없음', { budget: { maxTurns: 1, timeoutMs: 1000 } }, /goal/],
    ['빈 목표', { goal: ' ', budget: { maxTurns: 1, timeoutMs: 1000 } }, /goal/],
    ['목표 상한 초과', { goal: 'x'.repeat(EXPLORE_GOAL_MAX + 1), budget: { maxTurns: 1, timeoutMs: 1000 } }, /goal/],
    ['예산 없음', { goal: 'g' }, /budget/],
    ['턴 0', { goal: 'g', budget: { maxTurns: 0, timeoutMs: 1000 } }, /maxTurns/],
    ['턴 200 초과', { goal: 'g', budget: { maxTurns: 201, timeoutMs: 1000 } }, /maxTurns/],
    ['시간 1초 미만', { goal: 'g', budget: { maxTurns: 1, timeoutMs: 999 } }, /timeoutMs/],
    ['시간 2시간 초과', { goal: 'g', budget: { maxTurns: 1, timeoutMs: 7_200_001 } }, /timeoutMs/],
    ['토큰이 정수가 아님', { goal: 'g', budget: { maxTurns: 1, timeoutMs: 1000, maxTokens: 1.5 } }, /maxTokens/],
    ['예산에 모르는 키', { goal: 'g', budget: { maxTurns: 1, timeoutMs: 1000, costUsd: 1 } }, /costUsd/],
    ['모르는 키', { goal: 'g', budget: { maxTurns: 1, timeoutMs: 1000 }, app: 'x' }, /app/],
  ])('거부: %s', (_, input, pattern) => {
    const r = parseExploreRunSpec(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(pattern);
  });
});

// 반복 보고 줄이기(버그 배시 후속 ⑥): 같은 Cycle 의 다른 탐색이 이미 보고한 발견을 목표에 붙여 다시 기록하지 않게 한다
describe('withKnownFindings', () => {
  it('없으면 목표 그대로, 있으면 목표 뒤에 이미 보고된 발견 목록(상한·한 줄 길이 상한)', () => {
    expect(withKnownFindings('둘러본다', [])).toBe('둘러본다');
    const g = withKnownFindings('둘러본다', ['결제 버튼 문구가 "결재하기"', '합계가 수량을 곱하지 않음']);
    expect(g).toBe('둘러본다\n\n이미 보고된 발견(다시 기록하지 않는다):\n- 결제 버튼 문구가 "결재하기"\n- 합계가 수량을 곱하지 않음');
    const many = withKnownFindings('g', Array.from({ length: 50 }, (_, i) => `발견 ${i} ${'x'.repeat(500)}`));
    expect(many.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(KNOWN_FINDINGS_LIMITS.count);
    expect(Math.max(...many.split('\n').map((l) => l.length))).toBeLessThanOrEqual(KNOWN_FINDINGS_LIMITS.each + 2);
  });
});
