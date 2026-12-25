// Runner Agent → Control Plane Ingest 이벤트. 멱등 처리를 위해 모든 이벤트는 eventId를 가진다.
import type { AttemptResult, CacheDecision } from './status.ts';

export const EVENT_SCHEMA_VERSION = 1 as const;

interface Base {
  schema: typeof EVENT_SCHEMA_VERSION;
  eventId: string;
  runId: string;
  /** ISO 8601 */
  at: string;
}

export interface RunStarted extends Base {
  type: 'run.started';
  /** 제어 평면의 Cycle. 로컬(Studio) 실행에는 없다 */
  cycleId?: string;
  targetId: string;
  /** 기기 식별자(시리얼 등). 모르면 생략한다('' 로 채우지 않는다) */
  deviceId?: string;
  /** 러너를 돌린 노드(runner-agent) 식별자. 로컬 실행에는 없다 */
  agentId?: string;
  /** Run 종류(spec 0003). 없으면 tests. explore 는 attempt 대신 finding.recorded·explore.finished 를 낸다 */
  kind?: RunKind;
}

export interface AttemptStarted extends Base {
  type: 'attempt.started';
  attemptId: string;
  testId: string;
  attemptNo: number;
}

export interface StepRecorded extends Base {
  type: 'step.recorded';
  attemptId: string;
  stepIndex: number;
  kind: StepKind;
  instruction?: string;
  cache?: CacheDecision;
  modelCalls: number;
  durationMs: number;
  /** 이 스텝의 모델 토큰 사용량 합(Console 비용). 모델을 부르지 않은 스텝에는 없다 */
  usage?: StepUsage;
}

/** 모델 토큰 사용량. 캐시 필드는 API 가 돌려줄 때만(프롬프트 캐시 읽기·쓰기) */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}
/** 스텝의 사용량: 합계 + 모델별 내역(한 스텝에 본 모델과 요약 모델·fallback 모델이 섞일 수 있어 단가가 다르다). 내역이 없으면 모델을 모르는 것 */
export interface StepUsage extends TokenUsage {
  byModel?: Record<string, TokenUsage>;
}

export const ARTIFACT_KINDS = ['screenshot', 'video', 'trace', 'ai-trace', 'device-log', 'screen-tree'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const STEP_KINDS = ['locator', 'act', 'assert', 'waitFor', 'extract'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export const RUN_FINISHED_STATES = ['finished', 'cancelled', 'infra-failed'] as const;

export const RUN_KINDS = ['tests', 'explore'] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/** 탐색의 발견(spec 0003). issue = 결함으로 보임, warning = 개선·의심 */
export const FINDING_KINDS = ['issue', 'warning'] as const;
export const FINDING_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const FINDING_LIMITS = { summary: 200, expected: 300, steps: 30, step: 300, screen: 300 } as const;
/** 탐색이 끝난 까닭. covered = 목표를 덮음, budget-* = 예산 소진, blocked = 더 진행할 수 없음 */
export const EXPLORE_END_REASONS = ['covered', 'budget-turns', 'budget-time', 'budget-cost', 'blocked', 'cancelled'] as const;
export const EXPLORE_ASSESSMENT_MAX = 1000;
/** 탐색이 실행한 액션 요약(감사용): 개수·한 줄 상한. 턴 한도(200)를 덮고, 한 줄은 재현 단계와 같다 */
export const EXPLORE_ACTIONS_LIMITS = { count: 200, action: 300 } as const;

export interface AttemptArtifact { kind: ArtifactKind; key: string }

/** 발견 하나. 요약·기대·단계에는 비밀값·PII 가 들어가지 않는다(가림 규칙 그대로) */
export interface Finding {
  /** runId 안에서 유일 */
  findingId: string;
  kind: (typeof FINDING_KINDS)[number];
  severity: (typeof FINDING_SEVERITIES)[number];
  /** 한 줄 */
  summary: string;
  /** 기대 동작 */
  expected: string;
  /** 재현 단계: 그때까지 실행한 액션의 요약(녹화 캐시 actionSummary 형식). 모델이 쓴 것이 아니라 루프가 실행한 것 */
  steps: string[];
  /** 그 순간의 화면 식별(앱 패키지·제목) */
  screen?: string;
  /** 이 발견까지 탐색하는 사이 앱이 죽었거나 응답이 없었다: 한 줄 사유(APP_CRASH_MAX 자 이하). 전체 기록은 device-log 아티팩트 */
  appCrash?: string;
  /** 그 순간의 스크린샷·화면 트리 */
  artifacts?: AttemptArtifact[];
}

export interface AttemptFinished extends Base {
  type: 'attempt.finished';
  attemptId: string;
  result: AttemptResult;
  errorCode?: string;
  /** 실패한 시도 동안 앱이 죽었거나 응답이 없었다: 한 줄 사유(APP_CRASH_MAX 자 이하). 전체 기록은 device-log 아티팩트 */
  appCrash?: string;
  artifacts: AttemptArtifact[];
}
export const APP_CRASH_MAX = 500;

export interface RunFinished extends Base {
  type: 'run.finished';
  state: (typeof RUN_FINISHED_STATES)[number];
}

export interface FindingRecorded extends Base {
  type: 'finding.recorded';
  finding: Finding;
}

export interface ExploreFinished extends Base {
  type: 'explore.finished';
  endedBy: (typeof EXPLORE_END_REASONS)[number];
  /** 끝 평가: 무엇을 덮었고 무엇을 못 봤는지(빈 문자열 허용 — 모델 없이 예산으로 끝남) */
  assessment: string;
  /** 탐색 전체의 모델 사용량 */
  usage?: StepUsage;
  /** 실행한 액션 요약 전부(재현 단계와 같은 형식, 입력 글자 없음). 무엇을 건드렸는지 감사 — 읽기 전용 지시를 지켰는지 */
  actions?: string[];
}

export type RunEvent = RunStarted | AttemptStarted | StepRecorded | AttemptFinished | RunFinished | FindingRecorded | ExploreFinished;
export type RunEventType = RunEvent['type'];

export const RUN_EVENT_TYPES = [
  'run.started',
  'attempt.started',
  'step.recorded',
  'attempt.finished',
  'run.finished',
  'finding.recorded',
  'explore.finished',
] as const satisfies readonly RunEventType[];
