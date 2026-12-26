// 탐색(spec 0003 티켓 02): act 루프의 변형. 목표 하나와 예산으로 앱을 조작하며 발견을 기록하고 끝 평가를 남긴다.
// 루프는 runLoop 를 탐색 상태와 함께 돌린다 — 안전망·Incident 복구·Ledger·비밀값·PII 가림을 act 와 그대로 공유한다.
import { EXPLORE_ACTIONS_LIMITS, EXPLORE_ASSESSMENT_MAX, type AttemptArtifact, type Engine, type ExploreFinished, type Finding, type StepUsage } from '@sinclair/protocol';
import { recordCrash } from './findings.ts';
import type { PictureRecord } from './vision.ts';
import { runLoop, type ActOptions, type ExploreLoopState } from './loop.ts';

export interface ExploreBudget {
  maxTurns: number;
  timeoutMs: number;
  /** 입력+출력 토큰 상한(넘으면 endedBy budget-cost). 단가 표가 없어 비용 대신 토큰으로 잰다 */
  maxTokens?: number;
}

export interface ExploreOptions extends Omit<ActOptions, 'replayedPrefix' | 'anchorsFrom' | 'maxTurns' | 'timeoutMs'> {
  budget: ExploreBudget;
  /** 발견마다(기록 직전): 러너가 그 순간의 스크린샷·화면 트리를 남기고 아티팩트를 돌려준다 */
  onFinding?: (f: Omit<Finding, 'artifacts'>) => Promise<AttemptArtifact[] | void> | AttemptArtifact[] | void;
  /** 지난번 부른 뒤 새로 생긴 앱 크래시의 한 줄. 앱이 앞에서 사라졌을 때, 다시 띄우기 전, 결함을 보고할 때, 끝날 때 부른다 */
  onCrashCheck?: () => Promise<string | undefined>;
}

export interface ExploreResult {
  findings: Finding[];
  endedBy: ExploreFinished['endedBy'];
  /** 모델이 쓴 평가(끝까지 덮었을 때) 또는 끝난 사유, 뒤에 건너뛴 영역 */
  assessment: string;
  turns: number;
  modelCalls: number;
  usage?: StepUsage;
  /** 그림이 필요했던 턴(그림 모드일 때만) */
  pictures?: PictureRecord[];
  /** 실행한 액션 요약 전부(성공한 것만, 가림 적용, 상한) — 무엇을 건드렸는지 감사 */
  actions: string[];
}

export async function runExplore(engine: Engine, goal: string, opts: ExploreOptions): Promise<ExploreResult> {
  const { budget, onFinding, onCrashCheck, ...act } = opts;
  const ex: ExploreLoopState = { findings: [], blockedNotes: [], executedSteps: [], ...(budget.maxTokens !== undefined ? { maxTokens: budget.maxTokens } : {}), ...(onFinding ? { onFinding } : {}), ...(onCrashCheck ? { onCrashCheck } : {}) };
  const r = await runLoop(engine, goal, { ...act, maxTurns: budget.maxTurns, timeoutMs: budget.timeoutMs }, ex);
  // 죽은 뒤 시스템이 곧바로 다시 띄운 앱은 화면에 흔적이 없다(iOS 는 홈 화면인지도 트리로 알 수 없다): 끝에서 한 번 더 본다
  if (!opts.signal?.aborted) await recordCrash(ex, goal);
  // 끝난 사유: 루프가 정한 것(covered·budget-cost)이 먼저, 아니면 실패 사유로 가린다
  const endedBy: ExploreFinished['endedBy'] = ex.endedBy
    ?? (opts.signal?.aborted ? 'cancelled'
      : r.reason?.startsWith('시간 한도') ? 'budget-time'
        : r.reason?.startsWith('턴 한도') ? 'budget-turns'
          : 'blocked');
  const why: Record<ExploreFinished['endedBy'], string> = {
    covered: '', cancelled: '중지됨', 'budget-turns': `턴 예산 ${budget.maxTurns} 을 다 씀`, 'budget-time': `시간 예산 ${Math.round(budget.timeoutMs / 1000)}초를 다 씀`,
    'budget-cost': `토큰 예산 ${budget.maxTokens ?? ''} 을 다 씀`, blocked: `더 진행할 수 없음 — ${r.reason ?? ''}`,
  };
  // 예산으로 끝났으면 act 의 실패 문구("목표를 이루지 못함")가 아니라 무엇을 다 썼는지. 덮고 끝냈으면 모델의 평가
  const head = endedBy === 'covered' ? ex.assessment ?? '' : `끝남(${endedBy}): ${why[endedBy]}`;
  const skipped = ex.blockedNotes.length ? `\n건너뛴 영역: ${ex.blockedNotes.join(' / ')}` : '';
  return {
    findings: ex.findings, endedBy, assessment: `${head}${skipped}`.trim().slice(0, EXPLORE_ASSESSMENT_MAX),
    turns: r.turns, modelCalls: r.modelCalls, ...(r.usage ? { usage: r.usage } : {}), ...(r.pictures ? { pictures: r.pictures } : {}),
    actions: ex.executedSteps.slice(0, EXPLORE_ACTIONS_LIMITS.count).map((a) => a.slice(0, EXPLORE_ACTIONS_LIMITS.action)),
  };
}
