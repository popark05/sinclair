// 탐색의 발견 하나를 남기는 길: 모델의 보고, 모델 없는 화면 점검, 앱 크래시가 같은 규칙(재현 단계·상한)을 쓴다.
import { APP_CRASH_MAX, FINDING_LIMITS, type AttemptArtifact, type Finding } from '@sinclair/protocol';
import type { ExploreLoopState } from './loop.ts';

type What = Pick<Finding, 'kind' | 'severity' | 'summary' | 'expected' | 'appCrash'>;

/** 재현 단계는 루프가 실행한 액션(이미 가린 글), 근거(화면·로그)는 러너가. 돌려주는 값은 발견 id */
export async function addFinding(x: ExploreLoopState, what: What, screen?: string): Promise<string> {
  const f: Omit<Finding, 'artifacts'> = {
    findingId: `f${x.findings.length + 1}`, ...what,
    steps: x.executedSteps.slice(-FINDING_LIMITS.steps).map((st) => st.slice(0, FINDING_LIMITS.step)),
    ...(screen ? { screen: screen.slice(0, FINDING_LIMITS.screen) } : {}),
  };
  let artifacts: AttemptArtifact[] | void = undefined;
  try { artifacts = await x.onFinding?.(f); } catch { /* 근거를 못 남겨도 발견은 남긴다 */ }
  x.findings.push({ ...f, ...(artifacts && artifacts.length ? { artifacts } : {}) });
  return f.findingId;
}

/** 지난번 본 뒤 새로 생긴 크래시의 한 줄. 읽지 못하면 없음으로 본다(탐색을 막지 않는다) */
export async function newCrash(x: ExploreLoopState): Promise<string | undefined> {
  const line = await x.onCrashCheck?.().catch(() => undefined);
  return line ? line.slice(0, APP_CRASH_MAX) : undefined;
}

/** 새 크래시가 있으면 모델이 보고하지 않아도 발견으로. 목표에 이미 보고된 것으로 붙어 온 크래시는 남기지 않는다 */
export async function recordCrash(x: ExploreLoopState, goal: string, screen?: string): Promise<{ id: string; line: string } | undefined> {
  const line = await newCrash(x);
  if (!line) return undefined;
  const summary = line.slice(0, FINDING_LIMITS.summary);
  if (goal.includes(summary.trim())) return undefined;
  return { id: await addFinding(x, { kind: 'issue', severity: 'critical', summary, expected: '앱이 죽거나 멈추지 않는다', appCrash: line }, screen), line };
}
