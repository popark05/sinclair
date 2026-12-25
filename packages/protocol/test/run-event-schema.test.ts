// parseRunEvent: Ingest 와 러너 Reporter 가 같이 쓰는 닫힌 런타임 검증기. 통과 예시는 events.ts 의 타입과 spec 0001 의 이벤트 흐름에서 가져왔다.
import { describe, it, expect } from 'vitest';
import { parseRunEvent, EXPLORE_ACTIONS_LIMITS, type RunEvent } from '../src/index.ts';

const base = { schema: 1 as const, eventId: 'e1', runId: 'r1', at: '2026-11-07T00:00:00.000Z' };

const VALID: RunEvent[] = [
  { ...base, type: 'run.started', targetId: 'android-SM-N981N' },
  { ...base, type: 'run.started', cycleId: 'c1', targetId: 't1', deviceId: 'd1', agentId: 'node-1' },
  { ...base, type: 'attempt.started', attemptId: 'a1', testId: '설정 앱 > 열면 "설정" 제목이 보인다', attemptNo: 1 },
  { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'assert', instruction: 'expect { text="설정" } toBeVisible', modelCalls: 0, durationMs: 82 },
  { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 1, kind: 'act', cache: 'replayed', modelCalls: 0, durationMs: 10 },
  { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'failed', errorCode: 'not-found', appCrash: '앱이 죽음(com.shop): NPE', artifacts: [{ kind: 'device-log', key: 'a1.device-log.txt' }] },
  { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'failed', errorCode: 'not-found', artifacts: [{ kind: 'screenshot', key: 'a1.screenshot.png' }] },
  { ...base, type: 'run.finished', state: 'infra-failed' },
  // 모델 스텝의 토큰 사용량(Console 비용). 캐시 필드는 적중·기록이 있을 때만
  { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 3, kind: 'act', instruction: 'act "로그인" → tap @e4 (2턴)', modelCalls: 2, durationMs: 4100, usage: { inputTokens: 2400, outputTokens: 180 } },
  { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 4, kind: 'act', modelCalls: 3, durationMs: 5000, usage: { inputTokens: 300, outputTokens: 90, cacheReadTokens: 4200, cacheWriteTokens: 0 } },
  // 모델별 분해(요약 모델 Haiku 와 본 모델이 한 스텝에 섞일 때). 합계는 위 필드, byModel 은 그 내역
  { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 5, kind: 'act', modelCalls: 2, durationMs: 4000, usage: { inputTokens: 1200, outputTokens: 70, byModel: { 'claude-sonnet-5-5': { inputTokens: 1000, outputTokens: 50 }, 'claude-haiku-5-5': { inputTokens: 200, outputTokens: 20, cacheReadTokens: 0 } } } },
  { ...base, at: '2026-11-07T09:00:00+09:00', type: 'step.recorded', attemptId: 'a1', stepIndex: 2, kind: 'locator', instruction: '', modelCalls: 0, durationMs: 0 }, // 오프셋 타임존, 빈 instruction 허용
  // 탐색(spec 0003): Run 종류, 발견, 끝 평가
  { ...base, type: 'run.started', cycleId: 'c1', targetId: 'android', kind: 'explore' },
  { ...base, type: 'run.started', targetId: 't', kind: 'tests' },
  { ...base, type: 'finding.recorded', finding: {
    findingId: 'f1', kind: 'issue', severity: 'high', summary: '장바구니 합계가 수량을 늘려도 바뀌지 않는다', expected: '수량 2 면 합계가 두 배',
    steps: ['tap button "장바구니"', 'tap button "수량 늘리기"'], screen: 'com.shop/장바구니', artifacts: [{ kind: 'screenshot', key: 'f1.screenshot.png' }, { kind: 'screen-tree', key: 'f1.screen-tree.json' }],
  } },
  { ...base, type: 'finding.recorded', finding: { findingId: 'f3', kind: 'issue', severity: 'critical', summary: '앱이 죽음', expected: 'e', steps: [], appCrash: '앱이 죽음(com.shop): NullPointerException', artifacts: [{ kind: 'device-log', key: 'k.device-log.txt' }] } },
  { ...base, type: 'finding.recorded', finding: { findingId: 'f2', kind: 'warning', severity: 'low', summary: '안내 문구 맞춤법', expected: '"받기"', steps: [] } },
  { ...base, type: 'explore.finished', endedBy: 'covered', assessment: '장바구니·결제 직전까지 덮음. 결제는 금지라 보지 않음', usage: { inputTokens: 9000, outputTokens: 700 } },
  { ...base, type: 'explore.finished', endedBy: 'budget-turns', assessment: '' },
  // 실행한 액션 전부(감사: 읽기 전용 지시를 지켰는지 — 실기 버그 배시에서 개인 iPhone 설정을 바꾸지 않았는지 증명할 수 없었다)
  { ...base, type: 'explore.finished', endedBy: 'covered', assessment: '배터리 화면을 덮음', actions: ['tap cell "배터리"', 'scroll list down', 'back'] },
];

describe('parseRunEvent', () => {
  it.each(VALID.map((e) => [e.type, e] as const))('올바른 %s 이벤트를 그대로 돌려준다', (_, ev) => {
    expect(parseRunEvent(ev)).toEqual({ ok: true, event: ev });
  });

  it('객체가 아니면 거부한다', () => {
    for (const bad of [null, undefined, 'run.started', 42, []]) {
      const r = parseRunEvent(bad);
      expect(r.ok).toBe(false);
    }
  });

  it.each([
    ['모르는 type', { ...base, type: 'run.paused' }, /type/],
    ['schema 버전 불일치', { ...base, schema: 2, type: 'run.finished', state: 'finished' }, /schema/],
    ['필수 필드 누락 (attempt.finished 의 result)', { ...base, type: 'attempt.finished', attemptId: 'a1', artifacts: [] }, /result/],
    ['상한을 넘는 appCrash', { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'failed', appCrash: 'x'.repeat(501), artifacts: [] }, /appCrash/],
    ['상수 밖의 result', { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'ok', artifacts: [] }, /result/],
    ['상수 밖의 step kind', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'click', modelCalls: 0, durationMs: 1 }, /kind/],
    ['상수 밖의 run.finished state', { ...base, type: 'run.finished', state: 'done' }, /state/],
    ['상수 밖의 cache 결정', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', cache: 'hit', modelCalls: 0, durationMs: 1 }, /cache/],
    ['artifacts 원소의 kind 가 상수 밖', { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'passed', artifacts: [{ kind: 'har', key: 'x' }] }, /artifacts/],
    ['모르는 키 (닫힌 스키마)', { ...base, type: 'run.finished', state: 'finished', extra: 1 }, /extra/],
    ['필드 타입 불일치 (attemptNo 문자열)', { ...base, type: 'attempt.started', attemptId: 'a1', testId: 't', attemptNo: '1' }, /attemptNo/],
    ['at 이 ISO 8601 이 아님', { ...base, at: '어제', type: 'run.finished', state: 'finished' }, /at/],
    ['at 에 타임존이 없음', { ...base, at: '2026-11-07T00:00:00', type: 'run.finished', state: 'finished' }, /at/],
    ['artifacts 원소에 모르는 키', { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'passed', artifacts: [{ kind: 'trace', key: 'x', size: 1 }] }, /artifacts/],
    ['errorCode 가 빈 문자열', { ...base, type: 'attempt.finished', attemptId: 'a1', result: 'failed', errorCode: '', artifacts: [] }, /errorCode/],
    ['stepIndex 가 음수', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: -1, kind: 'act', modelCalls: 0, durationMs: 1 }, /stepIndex/],
    ['usage 가 객체가 아님', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: 12 }, /usage/],
    ['usage 의 필수 토큰 누락', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: { inputTokens: 1 } }, /usage.*outputTokens/],
    ['usage 에 모르는 키', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.1 } }, /usage.*costUsd/],
    ['usage 토큰이 음수', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: { inputTokens: -1, outputTokens: 1 } }, /usage.*inputTokens/],
    ['byModel 내역에 모르는 키', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: { inputTokens: 1, outputTokens: 1, byModel: { m: { inputTokens: 1, outputTokens: 1, cost: 1 } } } }, /byModel.*cost/],
    ['byModel 이 객체가 아님', { ...base, type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'act', modelCalls: 1, durationMs: 1, usage: { inputTokens: 1, outputTokens: 1, byModel: [] } }, /byModel/],
    ['attemptNo 가 0', { ...base, type: 'attempt.started', attemptId: 'a1', testId: 't', attemptNo: 0 }, /attemptNo/],
    // 탐색(spec 0003)
    ['run.started 의 kind 가 상수 밖', { ...base, type: 'run.started', targetId: 't', kind: 'bugbash' }, /kind/],
    ['finding 이 없음', { ...base, type: 'finding.recorded' }, /finding/],
    ['finding.kind 가 상수 밖', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, kind: 'bug' } }, /finding.*kind/],
    ['finding.severity 가 상수 밖', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, severity: 'blocker' } }, /finding.*severity/],
    ['finding.summary 가 200자 초과', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, summary: 'x'.repeat(201) } }, /finding.*summary/],
    ['finding.expected 누락', { ...base, type: 'finding.recorded', finding: { findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', steps: [] } }, /finding.*expected/],
    ['finding.steps 가 30개 초과', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, steps: Array.from({ length: 31 }, () => 'tap') } }, /finding.*steps/],
    ['finding.steps 에 빈 문자열', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, steps: [''] } }, /finding.*steps/],
    ['finding.appCrash 가 500자 초과', { ...base, type: 'finding.recorded', finding: { findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [], appCrash: 'x'.repeat(501) } }, /finding.*appCrash/],
    ['finding 에 모르는 키', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, screenshotBase64: 'x' } }, /finding.*screenshotBase64/],
    ['finding.artifacts 의 kind 가 상수 밖', { ...base, type: 'finding.recorded', finding: { ...{ findingId: 'f1', kind: 'issue', severity: 'high', summary: 's', expected: 'e', steps: [] }, artifacts: [{ kind: 'har', key: 'x' }] } }, /finding.*artifacts/],
    ['explore.finished 의 endedBy 가 상수 밖', { ...base, type: 'explore.finished', endedBy: 'done', assessment: '' }, /endedBy/],
    ['explore.finished 의 assessment 가 1000자 초과', { ...base, type: 'explore.finished', endedBy: 'covered', assessment: 'x'.repeat(1001) }, /assessment/],
    ['explore.finished 의 assessment 누락', { ...base, type: 'explore.finished', endedBy: 'covered' }, /assessment/],
    ['explore.finished 의 actions 가 상한 초과', { ...base, type: 'explore.finished', endedBy: 'covered', assessment: '', actions: Array.from({ length: EXPLORE_ACTIONS_LIMITS.count + 1 }, () => 'tap') }, /actions/],
    ['explore.finished 의 actions 한 줄이 너무 김', { ...base, type: 'explore.finished', endedBy: 'covered', assessment: '', actions: ['x'.repeat(EXPLORE_ACTIONS_LIMITS.action + 1)] }, /actions/],
  ])('거부: %s', (_, input, pattern) => {
    const r = parseRunEvent(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(pattern);
  });

  it('오류를 모아 한 번에 돌려준다', () => {
    const r = parseRunEvent({ ...base, type: 'attempt.finished', artifacts: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(2); // attemptId, result
  });
});
