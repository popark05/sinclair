// 탐색 Run 의 목표·예산(spec 0003 티켓 04): control-plane 등록 검증과 에이전트(클레임 응답)가 같은 닫힌 검증기를 쓴다.
import { describe, it, expect } from 'vitest';
import { parseExploreRunSpec, EXPLORE_GOAL_MAX } from '../src/index.ts';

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
