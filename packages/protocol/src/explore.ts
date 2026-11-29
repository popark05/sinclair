// 탐색 Run 의 목표·예산(spec 0003 티켓 04). control-plane 이 등록 때 닫힌 검증을 하고, 클레임 응답으로 에이전트에 간다.
export const EXPLORE_GOAL_MAX = 1000;
/** 예산 범위: 턴 1~200, 시간 1초~2시간, 토큰(선택) 1 이상 */
export const EXPLORE_BUDGET_LIMITS = { maxTurns: 200, minTimeoutMs: 1000, maxTimeoutMs: 7_200_000 } as const;

export interface ExploreRunSpec {
  /** 탐색 목표(charter): 영역·관점·금지를 한 문장으로 */
  goal: string;
  budget: { maxTurns: number; timeoutMs: number; maxTokens?: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const intIn = (v: unknown, min: number, max = Infinity): boolean => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function parseExploreRunSpec(input: unknown): { ok: true; value: ExploreRunSpec } | { ok: false; errors: string[] } {
  if (!isRecord(input)) return { ok: false, errors: ['explore: { goal, budget } 객체여야 함'] };
  const errors: string[] = [];
  for (const k of Object.keys(input)) if (k !== 'goal' && k !== 'budget') errors.push(`explore.${k}: 모르는 키`);
  if (typeof input.goal !== 'string' || !input.goal.trim() || input.goal.length > EXPLORE_GOAL_MAX) errors.push(`explore.goal: 비어 있지 않은 ${EXPLORE_GOAL_MAX}자 이하 문자열이어야 함`);
  const b = input.budget;
  if (!isRecord(b)) errors.push('explore.budget: { maxTurns, timeoutMs, maxTokens? } 객체여야 함');
  else {
    for (const k of Object.keys(b)) if (!['maxTurns', 'timeoutMs', 'maxTokens'].includes(k)) errors.push(`explore.budget.${k}: 모르는 키`);
    if (!intIn(b.maxTurns, 1, EXPLORE_BUDGET_LIMITS.maxTurns)) errors.push(`explore.budget.maxTurns: 1~${EXPLORE_BUDGET_LIMITS.maxTurns} 정수여야 함`);
    if (!intIn(b.timeoutMs, EXPLORE_BUDGET_LIMITS.minTimeoutMs, EXPLORE_BUDGET_LIMITS.maxTimeoutMs)) errors.push(`explore.budget.timeoutMs: ${EXPLORE_BUDGET_LIMITS.minTimeoutMs}~${EXPLORE_BUDGET_LIMITS.maxTimeoutMs} 정수여야 함`);
    if (b.maxTokens !== undefined && !intIn(b.maxTokens, 1)) errors.push('explore.budget.maxTokens: 1 이상 정수여야 함');
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as ExploreRunSpec };
}

/** 클레임 응답의 이미 보고된 발견(버그 배시 후속 ⑥): 개수·한 줄 길이 상한 — 목표가 끝없이 길어지지 않게 */
export const KNOWN_FINDINGS_LIMITS = { count: 20, each: 200 } as const;

/**
 * 목표 뒤에 같은 Cycle 의 다른 탐색이 이미 보고한 발견을 붙인다(다시 기록하지 않게). 실기 버그 배시에서 탐색 9개가 모두 같은 문구 오류를 보고해 턴을 썼다.
 * 에이전트(데몬)가 클레임 응답의 knownFindings 로 부른다. 없으면 목표 그대로
 */
export function withKnownFindings(goal: string, known: readonly string[]): string {
  const items = known.filter((k) => k.trim()).slice(0, KNOWN_FINDINGS_LIMITS.count).map((k) => `- ${k.trim().slice(0, KNOWN_FINDINGS_LIMITS.each)}`);
  return items.length ? `${goal}\n\n이미 보고된 발견(다시 기록하지 않는다):\n${items.join('\n')}` : goal;
}
