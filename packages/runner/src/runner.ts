// 최소 실행기: 파일을 불러 등록된 테스트를 엔진 하나로 순서대로 돌리고, 스텝·이벤트·아티팩트가 있는 리포트를 낸다.
// 워커당 엔진 1개. 테스트마다 session.open, 실패한 테스트 직후 restart. CLI 는 범위 밖(프로그램 방식 호출).
// test() 레지스트리가 모듈 전역이라 한 프로세스에서 runTests 를 동시에 두 번 돌리면 등록이 섞인다. 그래서 runTests 는 프로세스 안에서 직렬화된다(아래 chain).
import { randomUUID } from 'node:crypto';
import { attemptEngine, withinDeadline } from './attempt-engine.ts';
import { monotonicClock } from './clock.ts';
import { crashLine, formatDeviceLog, readDeviceLog } from './device-log.ts';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runAct, actProgressOf, replayRecording, cacheableRecording, appOf, judgeAssert, judgeWaitFor, judgeExtract, ModelConfigError, SecretBox, SECRET_NAME, secretPlaceholder, DEFAULT_PII, type AgentTurn, type AppNotes, type JudgeResult, type PiiFilter, type StepExecutor, type VisionOptions, pictureSummary } from '@sinclair/agent';
import { APP_CRASH_MAX, hasAnyTag, EngineError, parseRunEvent, CACHE_SCHEMA, CACHE_LIMITS, type AttemptFinished, type AttemptResult, type CacheEntry, type CacheGapReason, type CacheStore, type Engine, type RunEvent, type SemanticNode, type StepRecorded } from '@sinclair/protocol';
import { cacheKey, normalizeInstruction, type CacheMode } from './recording-cache.ts';
import { createScreen, type StepEvent } from './screen.ts';
import { TRACE_SCHEMA, TRACE_LIMITS, traceArtifactKey, type Trace, type TraceStep, type TraceTurn, type TurnTiming } from '@sinclair/protocol';
import { expect as makeExpect, AssertionError } from './expect.ts';
import type { Locator, Screen } from './screen.ts';
import type { ScreenshotContext } from './screenshot.ts';
import { createScreenshotStore, type ScreenshotWrite } from './screenshot-store.ts';
import { drainRegistry, type Fixtures, type TestCase } from './test.ts';

/** 러너가 내는 RunEvent 를 발생 즉시 받는 쪽(제어 평면 Ingest 전송 등). 던지거나 느려도 테스트 실행은 멈추지 않는다 */
export interface Reporter {
  onEvent(event: RunEvent): void | Promise<void>;
  /** run 이 끝날 때 한 번. 보류 중인 전송을 마친다 */
  flush?(): Promise<void>;
  /** flush 뒤(기한을 넘겨 버린 뒤에도) 한 번. 재시도·타이머를 멈춘다 */
  close?(): Promise<void>;
  /** Reporter 가 삼키지 않고 알리고 싶은 문제(거부된 이벤트 등). flush 뒤 RunReport.warnings 에 합쳐진다 */
  readonly warnings?: readonly string[];
}

/** 비밀값 저장소. 기본은 환경변수 SINCLAIR_SECRET_<이름>(envSecretStore). 사내 비밀 저장소는 이 모양의 어댑터로 */
export interface SecretStore { get(name: string): string | undefined }
export const SECRET_ENV_PREFIX = 'SINCLAIR_SECRET_';
/** 접두사를 붙여 읽는다: secret('PATH') 가 아무 환경변수나 읽게 두지 않는다 */
export const envSecretStore = (env: Record<string, string | undefined> = process.env): SecretStore => ({ get: (name) => env[`${SECRET_ENV_PREFIX}${name}`] });

/** 디버그 게이트가 받는 스텝(studio-2 01) */
export interface DebugStepInfo { testId: string; attemptNo: number; stepIndex: number; kind: StepEvent['kind']; instruction: string }
/** 실패 훅: 실패한 스텝(스텝 밖의 오류면 없음)과 오류 메시지(가림 적용) */
export type DebugFailureInfo = { testId: string; attemptNo: number; error: string; /** 테스트 파일의 몇 번째 줄 */ line?: number } & Partial<Pick<DebugStepInfo, 'stepIndex' | 'kind' | 'instruction'>>;
/** 디버그 훅이 던지면 그 자리에서 run 을 끝낸다(Studio 의 [중지]): 스텝 앞이면 그 시도는 skipped(stopped), 실패 훅이면 failed 그대로. 남은 재시도·테스트는 skipped, run 은 cancelled */
export class DebugStop extends Error {
  override name = 'DebugStop';
  constructor(message = '디버그 중지') { super(message); }
}
export const STOPPED_CODE = 'stopped';

export interface RunOptions {
  engine: Engine;
  /** secret(이름) 의 값을 찾는 곳(기본 envSecretStore()) */
  secrets?: SecretStore;
  /** 화면 개인정보 가림(기본 켜짐: 이메일·전화번호 등 패턴). 모델 요청과 러너의 기록(이벤트·테스트 오류·screen-tree) 모두. false 면 끔 */
  pii?: PiiFilter | false;
  /** 이벤트 수신자. 없으면 리포트의 events[] 에만 쌓인다 */
  reporter?: Reporter;
  /** 돌지도 보고하지도 않을 테스트 이름(testId). 대체 Run 이 원래 Run 에서 이미 결과가 확정된 케이스를 건너뛸 때 — skipped 로 보고하면 확정된 결과를 덮는다 */
  skipTests?: readonly string[];
  /** 이 이름(testId)의 테스트만 돌리고 보고한다 — Studio '이 테스트만 실행'. 없으면 모두 */
  only?: readonly string[];
  /** 이 태그(테스트 이름의 @태그, describe 경로 포함)가 있는 테스트는 돌지도 보고하지도 않는다 — 버그 배시 재현 테스트(@bugbash)를 기본 Cycle 에서 뺄 때(spec 0003) */
  excludeTags?: readonly string[];
  /** reporter.flush 와 보류 중인 onEvent 를 기다리는 기한(ms, 기본 10초). 넘기면 경고를 남기고 리포트를 돌려준다 */
  reporterFlushTimeoutMs?: number;
  /** 실패 시 스냅샷(PNG + 트리 JSON)을 쓰는 디렉터리. 없으면 아티팩트를 남기지 않는다 */
  artifactsDir?: string;
  /** toHaveScreenshot 의 기준 그림을 쓸지(spec 0006). 기본 none — 자동 실행이 기준을 만들거나 바꾸지 않게 */
  screenshots?: ScreenshotWrite;
  /** 트레이스(Studio): 시도마다 스텝 뒤 화면·스텝 정보·act 턴을 dir/<runId>/<attemptId>/ 에. on-failure 는 실패한 시도만 남긴다(캡처 비용은 같다 — 스텝마다 화면 한 장) */
  trace?: { dir: string; mode: 'on' | 'on-failure' };
  /** 디버그 게이트(Studio): 스텝마다 시작 전에 beforeStep, 스텝이 실패하면 시도를 끝내기 전(아티팩트·restart 전, 기기가 그 화면일 때) onFailure 를 기다린다. DebugStop 을 던지면 중지 */
  debug?: { beforeStep?(s: DebugStepInfo): Promise<void>; onFailure?(s: DebugFailureInfo): Promise<void> };
  /** 취소 신호. abort 되면 진행 중 테스트는 끝까지 가고(러너는 테스트 중간 중단을 지원하지 않는다), 그 테스트의 남은 재시도와 다음 테스트들은 skipped 로 기록되며 run 은 cancelled 로 끝난다 */
  signal?: AbortSignal;
  /** agent.act 의 실행기(모델)와 한도. 없으면 agent.act 는 설정 오류로 실패한다 */
  agent?: { executor: StepExecutor; maxTurns?: number; timeoutMs?: number; safetyNet?: { pixels?: boolean }; incidents?: { permission?: 'allow' | 'deny' }; pii?: PiiFilter | false; /** 화면 그림(screen-vision 06): 켤 곳과 허용 앱 */ vision?: VisionOptions; /** 앱 노트(사람이 쓴 앱별 지식): act 요청에만 참고로 싣는다. 판정(assert·waitFor·extract)에는 싣지 않는다 */ appNotes?: AppNotes };
  /** 녹화 캐시(recording-cache): agent.act 가 한 액션을 기록해 두고 다음 실행에 재생한다. 없거나 mode off 면 끔. 기본 mode read-write */
  cache?: { store: CacheStore; mode?: CacheMode; /** 재생: 대상이 없을 때 기다리는 상한(기본 3초) */ findTimeoutMs?: number; /** 재생: 끝 anchor 를 기다리는 상한(기본 5초) */ endTimeoutMs?: number; /** 재생: 끝난 뒤 화면이 잠잠해지기를 기다리는 상한(기본 4초, 자동재생 화면은 여기까지 간다) */ settleCapMs?: number };
  /** failed 테스트를 다시 돌리는 횟수(기본 0, 최대 5). 시도마다 새 Attempt(attemptNo 2, 3…)로 보고하고 재시도 전에 앱을 다시 띄운다. blocked·skipped 는 재시도하지 않는다 */
  retries?: number;
  /** locator 액션 기한(ms, 기본 10초). 판정(expect) 기한은 그 절반: 판정은 화면이 이미 그 상태여야 하므로 액션보다 짧게 잡아 실패를 빨리 드러낸다 */
  timeoutMs?: number;
  /** 테스트 시도 하나의 전체 기한(ms, 기본 10분, 0 이면 끔). 넘기면 failed(test-timeout)로 끝내고 앱을 다시 띄워 다음으로 간다 — 멈춘 테스트가 기기를 계속 붙잡지 않게.
   *  debug 가 있으면 사람이 멈춰 둔 시간이 섞이므로 재지 않는다 */
  testTimeoutMs?: number;
  /** 실패한 시도의 정리(화면·로그 저장, 앱 다시 띄우기) 전체 기한(ms, 기본 3분). 기기가 응답하지 않으면 남은 정리를 건너뛰고 다음으로 간다. 트레이스 화면 한 장은 1분과 이 값 중 짧은 쪽까지 기다린다 */
  cleanupTimeoutMs?: number;
  /** 테스트 파일 하나를 불러오는 기한 ms(기본 60초). 최상위 await 가 끝나지 않는 파일이 Run 을 멈추지 않게 */
  loadTimeoutMs?: number;
  /** 식별자(제어 평면의 Run/Cycle 과 맞출 때). runId 는 없으면 생성, cycleId/deviceId 는 모르면 이벤트에서 생략 */
  runId?: string;
  cycleId?: string;
  targetId?: string;
  deviceId?: string;
  agentId?: string;
}

export interface TestResult {
  name: string;
  file: string;
  /** 마지막 시도의 결과 */
  result: AttemptResult;
  /** 실제로 돈 시도 수(1 이상). 재시도 끝에 통과했는지는 Verdict(passed-flaky)가 attemptNo 로 판단한다 */
  attempts: number;
  /** 마지막 시도의 소요 시간. 앞선 시도는 이벤트(attempt.started/finished 의 at)로 본다 */
  durationMs: number;
  steps: StepRecorded[];
  artifacts: AttemptFinished['artifacts'];
  /** 실패 시 오류 메시지 */
  error?: string;
  /** 실패 시 EngineError 코드 또는 'assertion' */
  errorCode?: string;
  /** 실패한 자리: 테스트 파일의 몇 번째 줄(1부터). 알 수 없으면 없다 */
  line?: number;
  /** 실패한 시도 동안 앱이 죽었거나 응답이 없던 사유(error 에도 덧붙는다) */
  appCrash?: string;
  /** 결과에 영향 없는 경고(아티팩트 저장 실패 등) */
  warnings?: string[];
  /** 녹화 캐시 기록(쓰기 모드일 때만): 커밋한 act 수, 뒤에 검증이 없어 버린 act 수, 실패와 함께라 지운 녹화 수 */
  /** gapped: 저장한 것 가운데 이번 실행의 값 앞까지만인 항목 수. notRecorded: 성공한 act 인데 녹화를 남기지 못한 것과 이유(키는 있을 때만) */
  cache?: { saved: number; unconfirmed: number; evicted: number; gapped?: number; notRecorded?: Array<{ stepIndex: number; reason: NotRecordedReason }> };
}

/** 녹화를 남기지 못한 이유(recording-cache 11) */
export type NotRecordedReason = 'ambiguous-target' | 'leak' | 'first-gap' | 'too-many-actions' | 'no-action';
export const NOT_RECORDED_TEXT: Record<NotRecordedReason, string> = {
  'ambiguous-target': '대상이 화면에서 하나로 정해지지 않음',
  'leak': '대상 글자가 비밀값·개인정보로 가려짐',
  'first-gap': '첫 입력부터 이번 실행의 값',
  'too-many-actions': `액션이 ${CACHE_LIMITS.actions}개를 넘음`,
  'no-action': '녹화할 액션이 없음',
};

export interface RunReport {
  runId: string;
  tests: TestResult[];
  summary: { passed: number; failed: number; blocked: number; skipped: number };
  /** protocol RunEvent 순서대로(run.started → attempt.* → run.finished). Ingest 로 보내는 모양 */
  events: RunEvent[];
  /** 결과에 영향 없는 run 수준 경고(Reporter 실패, 검증기에 걸린 이벤트 등) */
  warnings?: string[];
  /** signal 로 중단됐을 때. reason 은 signal.reason 을 문자열로 */
  cancelled?: { reason: string };
  /** skipTests 로 건너뛴 테스트(발견 순서) */
  skippedSettled?: string[];
  /** excludeTags 로 건너뛴 테스트(발견 순서) */
  excludedByTag?: string[];
}

const DEFAULT_TIMEOUT_MS = 10_000;
/** 에이전트 목표 하나의 기본 한도가 2분이라 목표 몇 개와 결정적 스텝이 넉넉히 들어간다 */
export const DEFAULT_TEST_TIMEOUT_MS = 600_000;
/** 가장 긴 기기 호출(앱 실행 130초) 하나는 끝까지 기다릴 만큼 */
const DEFAULT_CLEANUP_TIMEOUT_MS = 180_000;
/** 트레이스 화면 한 장: 스냅샷 RPC 한 번(30초)보다 넉넉하게 */
const TRACE_SHOT_TIMEOUT_MS = 60_000;
/** 기한 뒤 진행 중이던 agent.act 가 멈추며 모델 비용을 스텝으로 남길 여유 */
const TIMEOUT_GRACE_MS = 1_000;
/** 기한 순간 이미 기기로 간 호출을 기다리는 상한: 디바이스 RPC 한 번의 기한과 같다 */
const TIMEOUT_IDLE_MS = 135_000; // 앱 실행 RPC 의 HTTP 기한(130초)보다 길게: 늦은 실행이 다음 테스트와 겹치지 않게
/** setTimeout 이 잴 수 있는 최대 ms. 넘으면 Node 가 1ms 로 바꿔 모든 테스트가 곧바로 기한 초과가 된다 */
export const MAX_TIMER_MS = 2 ** 31 - 1;
/** 테스트 파일 하나를 불러오는 기한 */
const DEFAULT_LOAD_TIMEOUT_MS = 60_000;
/** 테스트 파일을 불러오지 못함(문법 오류·없는 import·없는 파일) */
export const LOAD_ERROR_CODE = 'load-error';
class LoadError extends Error { override name = 'LoadError'; }
/** 시도가 testTimeoutMs 를 넘김 */
export const TEST_TIMEOUT_CODE = 'test-timeout';
class TestTimeoutError extends Error { override name = 'TestTimeoutError'; }
export const MAX_RETRIES = 5;

/** 오류가 난 테스트 파일의 줄. 던진 곳은 러너 안이라, 스택에서 그 파일이 처음 나오는 자리(테스트가 부른 줄)를 쓴다 */
export function failedLine(error: Error, file: string): number | undefined {
  const at = error.stack?.split('\n').find((l) => l.includes(`${pathToFileURL(path.resolve(file)).href}?`) || l.includes(`${path.resolve(file)}:`));
  const n = at && /:(\d+):\d+\)?$/.exec(at.trim())?.[1];
  return n ? Number(n) : undefined;
}

/** 모델 실행기 설정 오류(키 없음·잘못된 키·실행기 없음)의 errorCode. 결과는 blocked */
export const AGENT_CONFIG_CODE = 'agent-config';

/** secret(이름) 의 값이 저장소에 없거나 이름이 잘못됨. 테스트 탓이 아니라 실행 환경 설정이라 blocked */
export class SecretMissingError extends Error {
  override name = 'SecretMissingError';
}
export const SECRET_MISSING_CODE = 'secret-missing';

/** agent.act 가 목표를 이루지 못함(턴·시간 한도, 모델 오류). errorCode 'agent' 로 판정 실패와 구분된다 */
/** strict 녹화 캐시가 재생할 수 없음: 녹화 없음(cache-miss) 또는 녹화와 어긋남(cache-stale). 테스트가 녹화와 맞지 않는다는 판정이라 failed 다(blocked 아님) */
export class CacheReplayError extends Error {
  override name = 'CacheReplayError';
  constructor(readonly code: 'cache-miss' | 'cache-stale', message: string) { super(message); }
}

export class AgentActError extends Error {}
/** 에이전트가 blocked 로 멈춤: 사람만 할 단계(본인인증 등) — 테스트 판정이 아니라 돌지 못한 것(blocked) */
export class AgentBlockedError extends Error { override name = 'AgentBlockedError'; }
export const AGENT_BLOCKED_CODE = 'agent-blocked';
/** 취소로 시작하지 못한 테스트의 skipped attempt 에 붙는 errorCode. control-plane Verdict 가 이것만 blocked 로 본다(같은 문자열을 따로 둔다) */
export const CANCELLED_CODE = 'cancelled';
/** Reporter 가 원격 전송일 때 마지막 이벤트들의 왕복을 기다릴 여유. 로컬 Reporter 는 즉시 끝난다 */
const DEFAULT_FLUSH_TIMEOUT_MS = 10_000;

/** 한 프로세스 안의 runTests 호출을 순서대로 세운다(레지스트리 공유). 앞 호출이 실패해도 다음은 돈다 */
let chain: Promise<unknown> = Promise.resolve();

/** 파일들이 등록하는 테스트 목록(이름·skip) — 돌리지 않는다. Studio 가 '이 테스트만 실행' 을 고르게 한다. 파일은 runTests 와 같이 매번 새로 평가한다 */
export async function collectTests(files: string[]): Promise<Array<{ file: string; name: string; skip: boolean }>> {
  const out: Array<{ file: string; name: string; skip: boolean }> = [];
  for (const file of files) {
    drainRegistry();
    await import(`${pathToFileURL(path.resolve(file)).href}?sinclair-load=${randomUUID()}`);
    for (const tc of drainRegistry()) out.push({ file, name: tc.name, skip: tc.skip });
  }
  return out;
}

export function runTests(files: string[], options: RunOptions): Promise<RunReport> {
  const next = chain.then(() => runTestsExclusive(files, options));
  chain = next.catch(() => undefined);
  return next;
}

async function runTestsExclusive(files: string[], options: RunOptions): Promise<RunReport> {
  const { engine } = options;
  const runId = options.runId ?? randomUUID();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? 0;
  /** 취소 때문에 시작하지 못한 테스트나 재시도가 있었는지 */
  let cutShort = false;
  /** 디버그 훅이 DebugStop 을 던졌다(Studio [중지]) — 취소 신호와 같이 남은 것을 돌지 않는다 */
  let stopped = false;
  const halted = (): boolean => stopped || options.signal?.aborted === true;
  /** 디버그 중지: 남은 재시도·테스트를 돌지 않는다(취소 경로) */
  const halt = (): void => { stopped = true; cutShort = true; };
  if (!Number.isInteger(retries) || retries < 0 || retries > MAX_RETRIES) throw new RangeError(`retries 는 0~${MAX_RETRIES} 의 정수여야 함: ${retries}`);
  const testTimeoutMs = options.debug ? 0 : options.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
  const cleanupTimeoutMs = options.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;
  if (!(cleanupTimeoutMs > 0 && cleanupTimeoutMs <= MAX_TIMER_MS)) throw new RangeError(`cleanupTimeoutMs 는 0 보다 크고 ${MAX_TIMER_MS} 이하여야 함: ${cleanupTimeoutMs}`);
  if (!(testTimeoutMs >= 0 && testTimeoutMs <= MAX_TIMER_MS)) throw new RangeError(`testTimeoutMs 는 0 이상 ${MAX_TIMER_MS} 이하여야 함: ${testTimeoutMs}`);
  const loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
  const screenshotStore = createScreenshotStore(options.screenshots);
  const events: RunEvent[] = [];
  const warnings: string[] = [];
  const pending: Promise<void>[] = [];
  const clock = monotonicClock(); // run 안에서 늘 증가하는 시각(같은 밀리초 이벤트의 순서를 잃지 않게)
  const base = () => ({ schema: 1 as const, eventId: randomUUID(), runId, at: clock() });
  // 이 run 에서 secret() 으로 쓴 값들. 러너의 모든 출구(이벤트·테스트 오류·경고·screen-tree)에서 값 일치로 자리표시로 가린다 — 앞 테스트가 입력한 값이 뒤 테스트 화면에 남아도
  const secretBox = new SecretBox();
  const secretStore = options.secrets ?? envSecretStore();
  const piiOption = options.pii ?? options.agent?.pii;
  const pii = piiOption === false ? undefined : piiOption ?? DEFAULT_PII;
  const hide = (t: string): string => { const a = secretBox.size ? secretBox.redact(t) : t; return pii ? pii.redact(a) : a; };
  // 문자열 잎만 가린다: 직렬화한 글을 가리면 숫자처럼 보이는 값(PIN)이 키·숫자를 바꿔 JSON 을 깬다
  const hideDeep = <T>(v: T): T => { const a = secretBox.redactDeep(v); return pii ? pii.redactDeep(a) : a; };
  /** 트레이스의 act 턴: 툴·대상 ref·결과·사유·화면 변화(가림). 입력한 글자(type 의 text)는 남기지 않는다 */
  const traceTurns = (history: readonly AgentTurn[], timings: readonly TurnTiming[] = []): TraceTurn[] => history.slice(0, TRACE_LIMITS.turns).map((h, i) => {
    const ref = (h.call?.input as { ref?: unknown } | undefined)?.ref;
    const cut = (t: string) => hide(t).slice(0, TRACE_LIMITS.text);
    return { ...(h.call ? { tool: h.call.name } : {}), ...(typeof ref === 'string' && /^@[\w:.-]{1,40}$/.test(ref) ? { ref } : {}), result: h.result,
      ...(h.detail ? { detail: cut(h.detail) } : {}), ...(h.change ? { change: cut(h.change) } : {}), ...(h.guard ? { guard: h.guard } : {}), ...(h.retargeted ? { retargeted: h.retargeted } : {}), ...(timings[i] ? { timing: timings[i] } : {}) };
  });
  // 화면 이미지는 가릴 수 없다: 이미지를 모델에 보내는 실행기면 한 번 알린다
  if (options.agent && (options.agent.executor.pixels || options.agent.vision?.act || options.agent.vision?.judge)) {
    if (!options.agent.vision?.apps.length) warnings.push('화면 이미지를 켰지만 허용한 앱이 없어 보내지 않는다(SINCLAIR_AGENT_VISION_APPS)');
    else if (pii) warnings.push('화면 이미지를 모델에 보낸다: 글에서 개인정보가 보이는 화면은 막지만, 사진·캔버스 속 개인정보는 가리지 못한다(SINCLAIR_AGENT_VISION)');
  }
  // 발생 즉시 Reporter 로 넘긴다. Reporter 의 실패·지연이 테스트 실행을 막지 않도록 기다리지 않고 run 끝에 모아서 기다린다
  // 식별 필드는 가리지 않는다: testId(테스트 이름)의 번호가 가려지면 서로 다른 테스트가 control-plane 에서 하나로 합쳐진다
  const IDENTITY = ['eventId', 'runId', 'attemptId', 'testId', 'cycleId', 'targetId', 'deviceId', 'agentId'] as const;
  const hideEvent = <E extends RunEvent>(ev: E): E => {
    const out = hideDeep(ev) as Record<string, unknown>;
    for (const k of IDENTITY) if (k in ev) out[k] = (ev as unknown as Record<string, unknown>)[k];
    return out as E;
  };
  const emit = (raw: RunEvent): void => {
    const event = hideEvent(raw);
    events.push(event);
    const parsed = parseRunEvent(event);
    if (!parsed.ok) warnings.push(`이벤트 ${event.type} 검증 실패: ${parsed.errors.join(', ')}`);
    if (!options.reporter) return;
    const failed = (err: unknown) => { warnings.push(`Reporter onEvent(${event.type}) 실패: ${errorMessage(err)}`); };
    try {
      const r = options.reporter.onEvent(event);
      if (r) pending.push(r.catch(failed));
    } catch (err) {
      failed(err);
    }
  };
  emit({
    ...base(), type: 'run.started', targetId: options.targetId ?? engine.name,
    ...(options.cycleId ? { cycleId: options.cycleId } : {}), ...(options.deviceId ? { deviceId: options.deviceId } : {}), ...(options.agentId ? { agentId: options.agentId } : {}),
  });

  const tests: TestResult[] = [];
  const settled = new Set(options.skipTests ?? []);
  const skippedSettled: string[] = [];
  const excludedByTag: string[] = [];

  for (const file of files) {
    drainRegistry();
    // ESM 모듈 캐시 때문에 같은 파일을 두 번째 run 에서 다시 평가하지 않으므로, 불러들일 때마다 다른 질의 문자열을 쓴다.
    // runId 는 키가 될 수 없다: 같은 runId 로 다시 돌리면(재보고·테스트) 캐시된 모듈이 돌아와 테스트가 하나도 등록되지 않는다
    let loadTimer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<never>((_, reject) => { loadTimer = setTimeout(() => reject(new Error(`${loadTimeoutMs}ms 안에 끝나지 않음(최상위 await 확인)`)), loadTimeoutMs); });
      await Promise.race([import(`${pathToFileURL(path.resolve(file)).href}?sinclair-load=${randomUUID()}`), late]).finally(() => clearTimeout(loadTimer));
    } catch (err) {
      // 파일 하나의 오류로 Run 전체를 끊지 않는다: 그 파일을 이름으로 한 실패 하나로 보고한다. 앞서 등록된 테스트는 버린다(파일이 온전하지 않다)
      drainRegistry();
      const name = loadName(file);
      if (settled.has(name)) { skippedSettled.push(name); continue; }
      const why = new LoadError(`테스트 파일을 불러오지 못함: ${errorMessage(err)}`);
      tests.push(await runOne({ name, skip: false, fn: () => { throw why; } }, file, why));
      continue;
    }
    for (const tc of drainRegistry()) {
      if (settled.has(tc.name)) { skippedSettled.push(tc.name); continue; }
      if (options.only && !options.only.includes(tc.name)) continue;
      if (hasAnyTag(tc.name, options.excludeTags ?? [])) { excludedByTag.push(tc.name); continue; }
      tests.push(await runOne(tc, file));
    }
  }

  const summary = { passed: 0, failed: 0, blocked: 0, skipped: 0 };
  for (const t of tests) summary[t.result]++;
  // 실제로 무언가를 못 돌렸을 때만 cancelled: 마지막 테스트 도중 신호가 와서 전부 끝까지 돌았다면 완료된 run 이다(Cycle 을 blocked 로 만들지 않는다)
  const cancelled = cutShort && (stopped || options.signal) ? { reason: stopped ? '디버그 중지(Studio)' : abortReason(options.signal!) } : undefined;
  // blocked(기기·헬퍼 불가)는 테스트 판정이 아니라 인프라 문제라 Run 은 infra-failed. 취소는 그보다 우선한다: 돌지 않은 케이스가 있다는 뜻이 같고, 사유가 더 구체적이다
  emit({ ...base(), type: 'run.finished', state: cancelled ? 'cancelled' : summary.blocked > 0 ? 'infra-failed' : 'finished' });
  await flushReporter();
  // flush 기한을 넘긴 Reporter 가 나중에 경고를 더해도 리포트는 바뀌지 않도록 복사한다
  return { runId, tests, summary, events, ...(warnings.length ? { warnings: warnings.map(hide) } : {}), ...(cancelled ? { cancelled } : {}), ...(skippedSettled.length ? { skippedSettled } : {}), ...(excludedByTag.length ? { excludedByTag } : {}) };

  /** 불러오지 못한 파일의 테스트 이름: 돌린 파일들의 공통 폴더 기준 경로(노드마다 폴더 위치가 달라도 같은 이름이 되게) */
  function loadName(file: string): string {
    const dirs = files.map((f) => path.dirname(path.resolve(f)).split(path.sep));
    let n = 0;
    while (dirs.every((d) => n < d.length && d[n] === dirs[0]![n])) n++;
    return path.relative(dirs[0]!.slice(0, n).join(path.sep) || path.sep, path.resolve(file)).split(path.sep).join('/');
  }

  async function flushReporter(): Promise<void> {
    if (!options.reporter) return;
    const limit = options.reporterFlushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), limit); });
    const work = (async () => {
      await Promise.all(pending);
      await options.reporter!.flush?.();
    })().then(() => 'done' as const, (err: unknown) => { warnings.push(`Reporter flush 실패: ${errorMessage(err)}`); return 'done' as const; });
    const outcome = await Promise.race([work, timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') warnings.push(`Reporter flush 가 ${limit}ms 안에 끝나지 않아 기다리지 않음`);
    // close 가 기한을 넘긴 flush 를 멈추지 못할 수도 있으니 같은 기한으로 한 번 더 경주한다
    const closing = options.reporter.close?.().catch((err: unknown) => { warnings.push(`Reporter close 실패: ${errorMessage(err)}`); });
    if (closing) await Promise.race([closing, new Promise<void>((resolve) => setTimeout(resolve, limit).unref?.())]);
    warnings.push(...(options.reporter.warnings ?? []));
  }

  async function runOne(tc: TestCase, file: string, loadError?: LoadError): Promise<TestResult> {
    // 취소된 뒤에는 시작하지 않는다: skipped(errorCode cancelled) attempt 하나로 기록해, 작성자가 건너뛴 test.skip 과 Verdict 가 구분할 수 있게 한다
    if (halted() && !tc.skip) { cutShort = true; return runAttempt(tc, file, 1, true); }
    if (loadError) return runAttempt(tc, file, 1, false, loadError); // 다시 불러도 같다: 재시도하지 않는다
    let last = await runAttempt(tc, file, 1);
    // failed 만 다시 돈다: blocked 는 기기 문제라 반복해도 같고, skipped 는 attempt 하나(attemptNo 1)로 보고하고 끝난다.
    // strict 녹화 캐시 실패(cache-miss·cache-stale)도 다시 돌지 않는다: 녹화와 테스트가 맞지 않는다는 결정적 판정이다
    const earlierWarnings: string[] = [];
    for (let no = 2; last.result === 'failed' && last.errorCode !== 'cache-miss' && last.errorCode !== 'cache-stale' && no <= retries + 1; no++) {
      // 취소되면 남은 재시도를 시작하지 않는다. 결과는 마지막 시도의 failed 그대로 두고, 못 돈 재시도가 있으니 run 은 cancelled
      if (halted()) { cutShort = true; break; }
      // 앞선 시도의 경고(아티팩트·restart 실패)는 재시도가 통과해도 버리지 않는다
      earlierWarnings.push(...(last.warnings ?? []).map((w) => `시도 ${last.attempts}: ${w}`));
      last = await runAttempt(tc, file, no);
    }
    const warnings = [...earlierWarnings, ...(last.warnings ?? [])];
    return warnings.length ? { ...last, warnings } : last;
  }

  async function runAttempt(tc: TestCase, file: string, attemptNo: number, cancelledSkip = false, loadError?: LoadError): Promise<TestResult> {
    // 테스트 코드는 이 시도에만 유효한 엔진을 쓴다(기한이 지나면 닫힌다). 러너의 정리(캡처·restart)는 원래 엔진으로
    const guard = testTimeoutMs > 0 ? attemptEngine(options.engine) : undefined;
    const engine = guard?.engine ?? options.engine;
    /** 기한이 지나 시도를 끝냈다: 멈추지 못한 테스트 코드가 뒤늦게 내는 스텝을 버린다 */
    let over = false;
    /** 정리가 기한을 넘겨 버려졌다 */
    let abandoned = false;
    /** 기한에 닿으면 진행 중인 agent.act 를 멈춘다 */
    const expiry = new AbortController();
    let acting = 0;
    const attemptId = randomUUID();
    const steps: StepRecorded[] = [];
    const artifacts: AttemptFinished['artifacts'] = [];
    const attemptWarnings: string[] = [];
    let appCrash: string | undefined;
    const started = Date.now();
    emit({ ...base(), type: 'attempt.started', attemptId, testId: tc.name, attemptNo });
    // 트레이스(studio-2 02): 이 시도의 폴더·스텝. 시도 끝(finish)이 남길지 정해 아티팩트로 신고한다
    const traceDir = options.trace ? path.join(options.trace.dir, runId, attemptId) : undefined;
    const traceSteps: TraceStep[] = [];
    const keepTrace = (result: AttemptResult): boolean => options.trace?.mode === 'on' || result === 'failed' || result === 'blocked';

    const finish = (result: AttemptResult, error?: Error, cache?: TestResult['cache']): TestResult => {
      const errorCode = cancelledSkip ? CANCELLED_CODE : error instanceof DebugStop ? STOPPED_CODE : error instanceof EngineError ? error.code : error instanceof AssertionError ? 'assertion' : error instanceof CacheReplayError ? error.code : error instanceof AgentBlockedError ? AGENT_BLOCKED_CODE : error instanceof AgentActError ? 'agent' : error instanceof ModelConfigError ? AGENT_CONFIG_CODE : error instanceof SecretMissingError ? SECRET_MISSING_CODE : error instanceof LoadError ? LOAD_ERROR_CODE : error instanceof TestTimeoutError ? TEST_TIMEOUT_CODE : error ? 'error' : undefined;
      // 남길 트레이스(on, on-failure 의 실패)는 그 파일들을 kind trace 아티팩트로 신고한다(console-trace 01) — 파일은 end() 가 쓴다(trace.json)·이미 썼다(스텝 화면)
      if (traceDir && keepTrace(result)) {
        for (const t of traceSteps) for (const f of [t.screenshot, t.tree]) if (f) artifacts.push({ kind: 'trace', key: traceArtifactKey(attemptId, f) });
        artifacts.push({ kind: 'trace', key: traceArtifactKey(attemptId, 'trace.json') });
      }
      emit({ ...base(), type: 'attempt.finished', attemptId, result, ...(errorCode ? { errorCode } : {}), ...(appCrash ? { appCrash } : {}), artifacts });
      const line = error && (result === 'failed' || result === 'blocked') ? failedLine(error, file) : undefined;
      return {
        name: tc.name, file, result, attempts: attemptNo, durationMs: Date.now() - started, steps, artifacts,
        ...(error ? { error: hide(error.message) + (appCrash ? `\n${appCrash}` : '') } : {}), ...(errorCode ? { errorCode } : {}), ...(line !== undefined ? { line } : {}), ...(appCrash ? { appCrash } : {}), ...(attemptWarnings.length ? { warnings: attemptWarnings.map(hide) } : {}), ...(cache ? { cache } : {}),
      };
    };

    if (tc.skip || cancelledSkip) return finish('skipped');

    // 녹화 캐시: act 녹화를 스테이징했다가, 그 뒤 검증 스텝(expect 통과·assert 참·waitFor 충족)이 있으면 Attempt 끝에 커밋한다
    const cacheMode: CacheMode = options.cache ? options.cache.mode ?? 'read-write' : 'off';
    const cacheOn = cacheMode !== 'off';
    const staged: Array<{ stepIndex: number; key: string; entry: CacheEntry }> = [];
    /** 성공한 act 인데 녹화를 남기지 못한 것과 이유(recording-cache 11) */
    const notRecorded: Array<{ stepIndex: number; reason: NotRecordedReason }> = [];
    /** 이 시도가 재생에 쓴 녹화(완전히 재생했거나 이어받음): 시도가 실패했는데 뒤 검증으로 확인되지 않았으면 지운다 */
    const consumed: Array<{ stepIndex: number; key: string }> = [];
    let lastVerified = -1;
    const callIndexes = new Map<string, number>();
    /** 마지막 스텝이 실패했으면 그 스텝(디버그 실패 훅이 '어디서' 로 쓴다 — 기록 문구의 실패 접미사를 다시 파싱하지 않게) */
    let lastFailed: Pick<DebugStepInfo, 'stepIndex' | 'kind' | 'instruction'> | undefined;
    const onStep = (step: StepEvent): void => {
      if (over) return;
      // 결과(TestResult.steps)와 이벤트가 같은 가린 객체를 쓴다
      const ev: StepRecorded = hideEvent({
        ...base(), type: 'step.recorded' as const, attemptId, stepIndex: steps.length, kind: step.kind,
        instruction: step.error ? `${step.instruction} → 실패: ${step.error}` : step.instruction, modelCalls: step.modelCalls ?? 0, durationMs: step.durationMs,
        ...(step.usage ? { usage: step.usage } : {}), ...(cacheOn && step.cache ? { cache: step.cache } : {}),
      });
      if ((step.kind === 'assert' || step.kind === 'waitFor') && !step.error) lastVerified = steps.length;
      steps.push(ev);
      emit(ev);
      traceStep(ev, step);
      lastFailed = step.error ? { stepIndex: ev.stepIndex, kind: ev.kind, instruction: hide(step.instruction) } : undefined;
    };
    // 트레이스: 스텝마다 그 뒤 화면을 잡는다. 캡처는 다음 스텝의 게이트·시도 끝이 기다린다(다음 액션과 엔진 호출이 섞이지 않게)
    let traceChain: Promise<void> = Promise.resolve();
    const traceIdle = (): Promise<void> => traceChain;
    const traceStep = (ev: StepRecorded, step: StepEvent): void => {
      if (!traceDir) return;
      const t: TraceStep = { index: ev.stepIndex, kind: ev.kind, instruction: hide(step.instruction), durationMs: ev.durationMs, modelCalls: ev.modelCalls,
        ...(step.error ? { error: hide(step.error).slice(0, TRACE_LIMITS.error) } : {}), ...(ev.cache ? { cache: ev.cache } : {}), ...(step.target ? { target: step.target } : {}), ...(step.turns ? { turns: step.turns } : {}) };
      traceSteps.push(t);
      const name = String(ev.stepIndex).padStart(3, '0');
      traceChain = traceChain.then(async () => {
        const obs = await withinDeadline(options.engine, Math.min(TRACE_SHOT_TIMEOUT_MS, cleanupTimeoutMs), (e) => e.observe({ pixels: true, ...(step.error ? { foreground: true } : {}) })); // 실패한 자리에서만 앞의 앱을 묻는다: 앱을 나가서 실패한 것인지 가린다
        await fs.mkdir(traceDir, { recursive: true });
        await fs.writeFile(path.join(traceDir, `${name}.tree.json`), JSON.stringify({ root: hideDeep(obs.root), atomic: obs.atomic ?? null, ...(obs.foreground?.app ? { app: obs.foreground.app } : {}) }));
        t.tree = `${name}.tree.json`;
        if (obs.pixels) { await fs.writeFile(path.join(traceDir, `${name}.png`), obs.pixels); t.screenshot = `${name}.png`; }
      }).catch((err: unknown) => { attemptWarnings.push(`트레이스 화면 저장 실패(스텝 ${ev.stepIndex}): ${errorMessage(err)}`); });
    };
    /** 시도 끝: 트레이스를 쓰거나(on, on-failure 의 실패) 지운다(on-failure 의 통과·건너뜀) */
    const end = async (r: TestResult): Promise<TestResult> => {
      if (!traceDir) return r;
      await traceChain;
      const keep = keepTrace(r.result);
      try {
        if (!keep) { await fs.rm(traceDir, { recursive: true, force: true }); return r; }
        await fs.mkdir(traceDir, { recursive: true });
        const trace: Trace = { schema: TRACE_SCHEMA, runId, attemptId, testId: tc.name, attemptNo, startedAt: new Date(started).toISOString(), result: r.result, ...(r.errorCode ? { errorCode: r.errorCode } : {}), steps: traceSteps };
        await fs.writeFile(path.join(traceDir, 'trace.json'), JSON.stringify(trace, null, 2));
      } catch (err) { attemptWarnings.push(`트레이스 저장 실패: ${errorMessage(err)}`); }
      return r;
    };
    /** Attempt 끝: 검증된 녹화만 쓰고 나머지는 버린다. 실패한 시도가 재생에 쓴 확인되지 않은 녹화는 지운다(모델·비밀값·기기 같은 인프라 실패는 녹화 탓이 아니라 지우지 않는다). 저장소 실패는 결과를 바꾸지 않는다(경고) */
    const settleCache = async (error?: Error): Promise<TestResult['cache']> => {
      if (cacheMode !== 'read-write') return undefined;
      let saved = 0, evicted = 0, gapped = 0;
      const savedKeys = new Set<string>();
      for (const s of staged) {
        if (s.stepIndex >= lastVerified) continue;
        try { await options.cache!.store.write(s.key, s.entry); saved++; if (s.entry.gap) gapped++; savedKeys.add(s.key); } catch (err) { attemptWarnings.push(`녹화 캐시 저장 실패: ${errorMessage(err)}`); }
      }
      const infra = error instanceof ModelConfigError || error instanceof SecretMissingError || error instanceof AgentBlockedError || (error instanceof EngineError && (error.code === 'device-unavailable' || error.code === 'engine-closed'));
      if (error && !infra) {
        for (const c of consumed) {
          if (c.stepIndex < lastVerified || savedKeys.has(c.key)) continue;
          try { await options.cache!.store.delete(c.key); evicted++; savedKeys.add(c.key); } catch (err) { attemptWarnings.push(`녹화 캐시 지우기 실패: ${errorMessage(err)}`); }
        }
      }
      return { saved, unconfirmed: staged.filter((s) => s.stepIndex >= lastVerified).length, evicted, ...(gapped ? { gapped } : {}), ...(notRecorded.length ? { notRecorded: [...notRecorded] } : {}) };
    };
    /** screen 의 type 에 온 자리표시를 실제 값으로(에이전트와 같은 규칙: 등록된 이름만) */
    // 이 시도가 secret() 으로 등록한 이름만 치환한다(앞 테스트가 등록한 값을 자리표시만으로 꺼내지 못하게)
    const attemptSecrets = new Set<string>();
    const reveal = (text: string): string => {
      if (!text.includes('{{secret:')) return text;
      const r = secretBox.reveal(text, attemptSecrets);
      // 테스트 코드의 실수(secret() 을 부르지 않고 자리표시를 씀)라 설정 문제(blocked)가 아니라 실패다
      if (!r.ok) throw new Error(`screen.type: ${r.error.replace('목표에 주어진 자리표시만', "이 테스트에서 secret() 으로 받은 자리표시만")}`);
      return r.text;
    };
    /** 디버그 게이트: 스텝 시작 전에 Studio 가 멈출 수 있게 기다린다(없으면 바로) */
    const gate = async (kind: StepEvent['kind'], instruction: string): Promise<void> => {
      await traceIdle();
      if (options.debug?.beforeStep) await options.debug.beforeStep({ testId: tc.name, attemptNo, stepIndex: steps.length, kind, instruction: hide(instruction) });
    };
    const screen = createScreen(engine, { timeoutMs, onStep, reveal, beforeStep: gate });
    /** 판정 동사 하나 = 스텝 하나. 거짓·기한 초과·못 찾음은 판정 실패(assertion), 모델이 계약을 어긴 답은 agent, secure 는 엔진 오류(secure-read) 그대로.
     *  스텝에는 질문과 판정·근거만 남기고 추출한 값은 남기지 않는다(화면의 개인정보일 수 있다) */
    const judgeVision = options.agent?.vision ? { vision: options.agent.vision } : {};
    async function judgeStep<V>(kind: 'assert' | 'waitFor' | 'extract', verb: string, question: string, run: (executor: StepExecutor) => Promise<JudgeResult<V>>): Promise<JudgeResult<V>> {
      if (!options.agent) throw new ModelConfigError(`${verb} 를 쓰려면 runTests 에 agent.executor(모델 실행기)가 필요함`);
      const head = `${verb} ${JSON.stringify(question)}`;
      await gate(kind, head);
      const started = Date.now();
      const short = (t: string) => (t.length > 200 ? `${t.slice(0, 200)}…` : t);
      let r: JudgeResult<V>;
      try {
        r = await run(options.agent.executor);
      } catch (err) {
        const p = actProgressOf(err); // secure 거부 등으로 던져도 그때까지의 모델 비용은 남긴다
        onStep({ kind, instruction: head, durationMs: Date.now() - started, ...(p ? { modelCalls: p.modelCalls, ...(p.usage ? { usage: p.usage } : {}) } : {}), error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
      const picked = pictureSummary(r.pictures);
      const pictures = picked ? ` [${picked}]` : '';
      const stats = { modelCalls: r.modelCalls, ...(r.usage ? { usage: r.usage } : {}) };
      if (r.ok) {
        // extract 는 근거 문구에도 값이 들어가므로(모델이 "합계 12,300원 에서 읽음" 처럼 쓴다) 근거 노드 ref 만 남긴다
        const done = kind === 'extract' ? `추출함 (${(r.sourceRefs ?? []).filter((x) => /^@[\w:.-]{1,40}$/.test(x)).slice(0, 5).join(', ')})` : `참: ${short(r.reason)}`;
        onStep({ kind, instruction: `${head} → ${done}${pictures}`, durationMs: Date.now() - started, ...stats });
        return r;
      }
      onStep({ kind, instruction: `${head}${pictures}`, durationMs: Date.now() - started, ...stats, error: `${r.failure}: ${short(r.reason)}` });
      if (r.failure === 'invalid') throw new AgentActError(`${head} 실패: ${r.reason}`);
      throw new AssertionError(verb, question, r.failure, `${head} ${r.failure === 'false' ? '거짓' : r.failure === 'timeout' ? '기한 초과' : '찾지 못함'}: ${r.reason}`);
    }
    let shots = 0;
    const screenshot: ScreenshotContext = {
      engine, testFile: file, store: screenshotStore,
      nextShot: () => ++shots,
      holdsSecret: (n) => [n.name, n.text, n.value].some((t) => t !== undefined && secretBox.redact(t) !== t),
      async artifact(shot, role, png) {
        if (!options.artifactsDir || over) return;
        const key = `${attemptId}.shot${shot}-${role}.png`;
        await fs.mkdir(options.artifactsDir, { recursive: true });
        await fs.writeFile(path.join(options.artifactsDir, key), png);
        artifacts.push({ kind: 'screenshot', key });
      },
    };
    const fixtures: Fixtures = {
      app: {
        open: (target) => session('open', target),
        back: () => session('back'),
        home: () => session('home'),
        restart: (target?: string) => session('restart', target),
        openUrl: (url) => session('openUrl', url),
        reset: async (target, o) => { await traceIdle(); await sessionOf(engine).reset(target, o); },
        setPermissions: async (permissions, target) => {
          await traceIdle();
          const s = sessionOf(engine);
          if (!s.setPermissions) throw new EngineError('unsupported-action', `엔진 ${engine.name} 은 권한을 맞출 수 없다`);
          await s.setPermissions(permissions, target);
        },
      },
      screen,
      expect: ((target: Locator & Screen, o) => makeExpect(target, { timeoutMs: timeoutMs / 2, ...o, onStep, beforeStep: gate, screenshot })) as Fixtures['expect'],
      agent: {
        async act(goal) {
          if (!options.agent) throw new ModelConfigError('agent.act 를 쓰려면 runTests 에 agent.executor(모델 실행기)가 필요함');
          await gate('act', `act ${JSON.stringify(goal)}`);
          const started = Date.now();
          const norm = normalizeInstruction(goal);
          const callIndex = callIndexes.get(norm) ?? 0;
          callIndexes.set(norm, callIndex + 1);
          // 녹화 캐시: 키는 act 시작 화면의 앱으로. 첫 시도만 재생한다(재시도는 녹화를 의심할 이유가 있다 — 라이브로 돌고 기록만)
          let key: string | undefined;
          /** 키를 만든 값 — 항목의 찾기 정보(recording-edit 01)로도 싣는다 */
          let about: CacheEntry['about'];
          let handOff: string | undefined;
          let prefix: { entry: CacheEntry; done: string[]; total: number; reason: string; startRoot?: SemanticNode; gap?: CacheGapReason } | undefined;
          const brief = (t: string) => (t.length > 200 ? `${t.slice(0, 200)}…` : t);
          if (cacheOn) {
            about = { testId: tc.name, engine: engine.name, app: appOf(await engine.observe()) ?? '', instruction: goal, callIndex }; // 앱: 웹은 origin, 모바일은 트리의 패키지(appOf)
            key = cacheKey(about);
            let entry: CacheEntry | undefined;
            // strict 는 모든 시도에서 재생한다(녹화와 맞는지가 곧 판정)
            if (attemptNo === 1 || cacheMode === 'strict') {
              try { entry = await options.cache!.store.read(key); } catch (err) { attemptWarnings.push(`녹화 캐시 읽기 실패(미스로 봄): ${errorMessage(err)}`); }
            }
            if (!entry && cacheMode === 'strict') {
              const msg = `act ${JSON.stringify(goal)}: strict 녹화 캐시에 녹화가 없음`;
              onStep({ kind: 'act', instruction: `act ${JSON.stringify(goal)}`, durationMs: Date.now() - started, error: '녹화 없음(strict)' });
              throw new CacheReplayError('cache-miss', msg);
            }
            if (entry) {
              const rp = await replayRecording(engine, entry, { goal, secrets: secretBox, ...(options.cache!.findTimeoutMs !== undefined ? { findTimeoutMs: options.cache!.findTimeoutMs } : {}), ...(options.cache!.endTimeoutMs !== undefined ? { endTimeoutMs: options.cache!.endTimeoutMs } : {}), ...(options.cache!.settleCapMs !== undefined ? { settleCapMs: options.cache!.settleCapMs } : {}) });
              if (rp.outcome === 'replayed') {
                onStep({ kind: 'act', instruction: `act ${JSON.stringify(goal)} → 재생 ${rp.executed}/${rp.total}`, durationMs: Date.now() - started, modelCalls: 0, cache: 'replayed' });
                consumed.push({ stepIndex: steps.length - 1, key });
                return;
              }
              // gap 항목(recording-cache 08)은 어긋남이 아니다: 앞 액션까지 재생했고 값은 이번 화면에서 live 로 얻는다 — strict 도 막지 않는다
              if (cacheMode === 'strict' && !(rp.outcome === 'diverged' && rp.gap)) {
                const why = `재생 ${rp.executed}/${rp.total} 에서 어긋남(${brief(rp.reason)})`;
                onStep({ kind: 'act', instruction: `act ${JSON.stringify(goal)}`, durationMs: Date.now() - started, error: `${why} — strict 라 이어받지 않음` });
                throw new CacheReplayError('cache-stale', `act ${JSON.stringify(goal)}: ${why}`);
              }
              if (rp.outcome === 'diverged') {
                handOff = `재생 ${rp.executed}/${rp.total} 뒤 이어받음(${brief(rp.reason)})`;
                prefix = { entry, done: rp.done, total: rp.total, reason: rp.reason, ...(rp.startRoot ? { startRoot: rp.startRoot } : {}), ...(rp.gap ? { gap: rp.gap } : {}) };
              }
              else attemptWarnings.push(`녹화 캐시 재생 안 함: ${brief(rp.reason)}`);
            }
          }
          let r;
          acting++;
          try {
            r = await runAct(engine, goal, { executor: options.agent.executor, signal: expiry.signal, ...(options.agent.appNotes ? { appNotes: options.agent.appNotes } : {}), secrets: secretBox, pii: pii ?? false, ...(prefix ? { replayedPrefix: { done: prefix.done, total: prefix.total, reason: prefix.reason, ...(prefix.gap ? { gap: prefix.gap } : {}) }, ...(prefix.startRoot ? { anchorsFrom: prefix.startRoot } : {}) } : {}), ...(options.agent.vision ? { vision: options.agent.vision } : {}), ...(options.agent.safetyNet ? { safetyNet: options.agent.safetyNet } : {}), ...(options.agent.incidents ? { incidents: options.agent.incidents } : {}), ...(options.agent.maxTurns !== undefined ? { maxTurns: options.agent.maxTurns } : {}), ...(options.agent.timeoutMs !== undefined ? { timeoutMs: options.agent.timeoutMs } : {}) });
          } catch (err) {
            // 관찰 실패·인프라 오류(기기 없음 등)로 루프가 던져도 act 스텝은 남긴다(act 하나 = 스텝 하나). 오류는 그대로 올려 엔진 코드가 errorCode 가 된다
            const p = actProgressOf(err); // 던지기 전까지 쓴 모델 호출·토큰도 비용으로 남긴다
            onStep({ kind: 'act', instruction: `act ${JSON.stringify(goal)}`, durationMs: Date.now() - started, ...(p ? { modelCalls: p.modelCalls, ...(p.usage ? { usage: p.usage } : {}) } : {}), error: err instanceof Error ? err.message : String(err), cache: 'live' });
            throw err;
          } finally { acting--; }
          // 툴 요약: 이름과 대상 ref 만(입력한 글자는 남기지 않는다 — 비밀값일 수 있다). ref 는 모델이 쓴 값이라 ref 모양일 때만 싣는다
          const refOf = (input: unknown): string => { const v = (input as { ref?: unknown } | null)?.ref; return typeof v === 'string' && /^@[\w:.-]{1,40}$/.test(v) ? ` ${v}` : ''; };
          // 안전망 개입도 남긴다: 다시 찾은 대상(→ 새 ref), 실행하지 않은 이유(사라짐·애매함·덮임)
          const GUARD = { gone: '사라짐', ambiguous: '애매함', covered: '덮임' } as const;
          const safeRef = (ref?: string) => (ref && /^@[\w:.-]{1,40}$/.test(ref) ? ref : '');
          const tools = r.history.map((h) => {
            const head = h.call ? `${h.call.name}${refOf(h.call.input)}` : '(툴 없음)';
            if (h.guard) return `${head}(안전망: ${GUARD[h.guard]})`;
            if (h.retargeted) return `${head}→${safeRef(h.retargeted) || '?'}(다시 찾음)`;
            return `${head}${h.result === 'ok' ? '' : `(${h.result})`}`;
          }).join(', ');
          // 자동 복구한 Incident: 종류→복구 동작 ×횟수(버튼 문구는 시스템 창의 것이라 비밀값이 아니지만 길이를 묶는다)
          const incidents = r.incidents?.length ? ` [Incident: ${r.incidents.map((i) => `${i.kind}→${i.action.slice(0, 40)} ×${i.count}`).join(', ')}]` : '';
          const picked = pictureSummary(r.pictures);
          const pictures = picked ? ` [${picked}]` : '';
          // 녹화 계획: 저장할 항목, 못 하면 그 이유(recording-cache 11). 스텝 줄에 이유를 싣기 위해 스텝을 내기 전에 정한다
          // 이번 실행의 값(gap)을 입력한 act 는 그 앞까지만 항목이 된다(cacheableRecording). 이어받았으면 재생이 한 앞 액션이 앞에 붙는다.
          // 이어받은 부분이 첫 액션부터 gap 이면 에이전트 쪽은 비고, 항목은 재생한 앞 액션 + gap 표시다(재생이 그 자리에서 다시 이어받는다)
          let plannedEntry: CacheEntry | undefined;
          let notRecordedReason: NotRecordedReason | undefined;
          if (r.ok && cacheMode === 'read-write' && key) {
            if (!r.recording) notRecordedReason = r.notRecorded ?? 'no-action';
            else {
              const own = cacheableRecording(r.recording);
              const head = prefix ? prefix.entry.actions.slice(0, prefix.done.length) : [];
              const actions = own ? [...head, ...own.actions] : head;
              const gap = own ? own.gap : r.recording.gap ? { reason: r.recording.gap.reason } : undefined;
              const end = own ? own.end : { anchors: [] };
              const start = prefix ? prefix.entry.start : { ...(r.startApp ? { app: r.startApp } : {}) };
              if (actions.length === 0) notRecordedReason = r.recording.gap ? 'first-gap' : 'no-action';
              else if (actions.length > CACHE_LIMITS.actions) notRecordedReason = 'too-many-actions';
              else plannedEntry = { schema: CACHE_SCHEMA, createdAt: new Date().toISOString(), recordedBy: { ...(options.agentId ? { agentId: options.agentId } : {}) }, start, actions, end, ...(gap ? { gap } : {}), ...(about ? { about } : {}) };
            }
          }
          const instruction = `act ${JSON.stringify(goal)} → ${handOff ? `${handOff} → ` : ''}${tools || '(툴 없음)'} (${r.turns}턴)${incidents}${pictures}${notRecordedReason ? ` [녹화 안 함: ${NOT_RECORDED_TEXT[notRecordedReason]}]` : ''}`;
          onStep({ kind: 'act', instruction, durationMs: Date.now() - started, modelCalls: r.modelCalls, ...(r.usage ? { usage: r.usage } : {}), ...(r.ok ? {} : { error: r.reason ?? '실패' }), cache: handOff ? 'handed-off' : 'live', ...(options.trace ? { turns: traceTurns(r.history, r.timings) } : {}) });
          if (prefix && key) consumed.push({ stepIndex: steps.length - 1, key });
          // 이어받은 act 의 녹화 = 재생이 한 앞 액션 + 에이전트가 이어서 한 액션(시작 전제는 원래 녹화의 것). 검증 뒤 커밋되면 옛 녹화를 덮어 고친다
          if (plannedEntry && key) staged.push({ stepIndex: steps.length - 1, key, entry: plannedEntry });
          else if (notRecordedReason) notRecorded.push({ stepIndex: steps.length - 1, reason: notRecordedReason });
          if (!r.ok && r.blocked) {
            // 목표에 없는 비밀값이 필요하다: 값을 넣는 방법을 알려 준다(지어낸 값으로 진행하지 않았다)
            if (r.blocked.secret) throw new SecretMissingError(`agent.act ${JSON.stringify(goal)}: 비밀값 ${r.blocked.secret} 이 필요함(${r.blocked.reason}) — 목표에 \${secret('${r.blocked.secret}')} 로 주고 ${SECRET_ENV_PREFIX}${r.blocked.secret} 에 값을 넣는다`);
            throw new AgentBlockedError(`agent.act ${JSON.stringify(goal)} ${r.reason}`);
          }
          if (!r.ok) throw new AgentActError(`agent.act ${JSON.stringify(goal)} 실패: ${r.reason}`);
        },
        assert: (statement) => judgeStep('assert', 'agent.assert', statement, (executor) => judgeAssert(engine, statement, { executor, secrets: secretBox, pii: pii ?? false, ...judgeVision })).then(() => undefined),
        waitFor: (condition, o) => judgeStep('waitFor', 'agent.waitFor', condition, (executor) => judgeWaitFor(engine, condition, { executor, secrets: secretBox, pii: pii ?? false, ...o })).then(() => undefined),
        extract: (what, type) => judgeStep('extract', 'agent.extract', what, (executor) => judgeExtract(engine, what, type, { executor, secrets: secretBox, pii: pii ?? false, ...judgeVision })).then((r) => r.value!),
      },
      attemptNo,
      secret(name) {
        if (!SECRET_NAME.test(name)) throw new SecretMissingError(`비밀값 이름 ${JSON.stringify(name)}: 대문자로 시작하는 대문자·숫자·_ 여야 함`);
        const value = secretStore.get(name);
        if (value === undefined || value === '') throw new SecretMissingError(`비밀값 ${name} 이 없음: 환경변수 ${SECRET_ENV_PREFIX}${name} 또는 runTests 의 secrets 저장소에 넣는다`);
        try { secretBox.add(name, value); } catch (err) { throw new SecretMissingError(err instanceof Error ? err.message : String(err)); }
        attemptSecrets.add(name);
        return secretPlaceholder(name);
      },
    };

    if (loadError) {
      onStep({ kind: 'locator', instruction: `테스트 파일 ${tc.name}`, durationMs: 0, error: loadError.message });
      return end(finish('failed', loadError));
    }
    /** 테스트 본문을 기한 안에서 돌린다 */
    const body = async (): Promise<void> => {
      // 시도마다 처음 화면에서 시작한다(실패 직후 restart 로 앱 상태는 이미 버렸다)
      await session('open');
      await tc.fn(fixtures);
    };
    const withinLimit = async (): Promise<void> => {
      if (!guard) return body();
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), testTimeoutMs); });
      const work = body();
      try { if ((await Promise.race([work, limit])) !== 'timeout') return; } finally { clearTimeout(timer); }
      guard.close();
      expiry.abort(new Error('테스트 기한'));
      // 기기로 간 조작이 끝나야 act 가 중지를 보고 그때까지의 모델 호출을 기록한다: 먼저 그것을, 그 뒤 기록할 틈을
      const idle = await guard.idle(TIMEOUT_IDLE_MS);
      if (acting > 0) {
        const grace = new Promise<void>((r) => { timer = setTimeout(r, TIMEOUT_GRACE_MS); });
        await Promise.race([work.catch(() => undefined), grace]);
        clearTimeout(timer);
      }
      over = true;
      void work.catch(() => undefined); // 뒤늦은 거부는 이미 끝난 시도의 것
      if (!idle) attemptWarnings.push(`기한 뒤 ${TIMEOUT_IDLE_MS}ms 안에 진행 중이던 기기 호출이 끝나지 않음`);
      throw new TestTimeoutError(`테스트가 기한 ${testTimeoutMs}ms 안에 끝나지 않음`);
    };

    try {
      await withinLimit();
      await traceIdle();
      return end(finish('passed', undefined, await settleCache()));
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      // 스텝 앞에서 중지(Studio): 그 시도는 돌지 않은 것 — skipped(stopped). 앱 상태는 사람이 보던 그대로 둔다
      await traceIdle(); // 실패한 스텝의 화면 캡처가 끝난 뒤에 멈추고·아티팩트를 남긴다(엔진 호출이 섞이지 않게)
      if (error instanceof DebugStop) { halt(); return end(finish('skipped', error, await settleCache())); }
      // 실패에서 멈춤(Studio): 기기가 실패한 그 화면일 때(아티팩트·restart 전). 여기서 중지하면 결과는 failed 그대로, 남은 것은 돌지 않는다
      const line = failedLine(error, file);
      if (options.debug?.onFailure) {
        try { await options.debug.onFailure({ testId: tc.name, attemptNo, error: hide(error.message), ...(line !== undefined ? { line } : {}), ...(lastFailed ?? {}) }); } catch (stop) { if (stop instanceof DebugStop) halt(); else attemptWarnings.push(`디버그 실패 훅 오류: ${errorMessage(stop)}`); }
      }
      // 기기가 없거나 모델 실행기 설정이 틀렸으면 테스트 판정이 아니다(재시도해도 같다)
      const deviceGone = error instanceof EngineError && error.code === 'device-unavailable';
      const blocked = deviceGone || error instanceof ModelConfigError || error instanceof SecretMissingError || error instanceof AgentBlockedError;
      const cleaning = attemptEngine(options.engine);
      const cleanup = async (): Promise<void> => {
        await capture(attemptId, cleaning.engine).catch((err: unknown) => attemptWarnings.push(`아티팩트 저장 실패: ${errorMessage(err)}`));
        // restart 가 앱을 다시 띄우기 전에. 기기·설정 문제로 막힌 시도는 앱 탓이 아니니 읽지 않는다
        if (!blocked) await captureLog(attemptId, cleaning.engine).catch((err: unknown) => attemptWarnings.push(`앱 로그를 읽지 못함: ${errorMessage(err)}`));
        // 실패한 시도가 남긴 앱 상태를 바로 버린다(재시도·다음 테스트·마지막 테스트 모두). 기기가 없으면 restart 도 안 되므로 건너뛴다
        if (!deviceGone) await session('restart', undefined, cleaning.engine).catch((err: unknown) => attemptWarnings.push(`restart 실패: ${errorMessage(err)}`));
      };
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), cleanupTimeoutMs); });
      try {
        // 문을 닫으면 늦게 풀린 정리의 다음 호출은 기기로 가지 않는다(다음 테스트의 앱을 다시 띄우지 않게)
        if ((await Promise.race([cleanup(), late])) === 'late') { cleaning.close(); abandoned = true; attemptWarnings.push(`정리가 기한 ${cleanupTimeoutMs}ms 안에 끝나지 않아 건너뜀 — 기기가 응답하지 않을 수 있고, 앱이 실패한 화면에 남아 있을 수 있음`); }
      } finally { clearTimeout(timer); }
      const cache = await settleCache(error);
      return end(finish(blocked ? 'blocked' : 'failed', error, cache));
    }

    async function session(kind: 'open' | 'back' | 'home' | 'restart' | 'openUrl', target?: string, on: Engine = engine): Promise<void> {
      // app.* 는 스텝이 아니라 게이트를 거치지 않는다 — 앞 스텝의 트레이스 화면 캡처가 이 동작과 섞이지 않게 여기서 기다린다
      await traceIdle();
      const s = sessionOf(on);
      if (kind === 'open') await s.open(target);
      else if (kind === 'back') await s.back();
      else if (kind === 'home') {
        if (!s.home) throw new EngineError('unsupported-action', `엔진 ${on.name} 에는 홈 화면이 없다`);
        await s.home();
      }
      else if (kind === 'openUrl') {
        if (!s.openUrl) throw new EngineError('unsupported-action', `엔진 ${on.name} 은 URL 을 열 수 없다`);
        await s.openUrl(target!);
      }
      else await s.restart(target).catch((err: unknown) => {
        // appId 없는 엔진은 restart 가 unsupported-action: 처음 화면을 다시 여는 것으로 대신한다
        if (err instanceof EngineError && err.code === 'unsupported-action') return s.open(target);
        throw err;
      });
    }

    // abandoned: 기한 뒤에 늦게 온 화면·로그는 이미 끝난 시도의 것이라 버린다
    async function captureLog(id: string, on: Engine): Promise<void> {
      if (on.name === 'web') return; // 웹의 콘솔 로그는 탐색 지도에만 쓴다: 시도의 아티팩트는 서버로 올라간다
      const log = await readDeviceLog(on, Date.now() - started);
      if (!log || abandoned) return;
      appCrash = crashLine(log);
      if (appCrash) appCrash = hide(appCrash).slice(0, APP_CRASH_MAX);
      const text = options.artifactsDir ? formatDeviceLog(log) : undefined;
      if (!text) return;
      const key = `${id}.device-log.txt`;
      await fs.mkdir(options.artifactsDir!, { recursive: true });
      // 앱이 로그에 찍은 비밀값·개인정보도 다른 기록과 같은 규칙으로 가린다
      await fs.writeFile(path.join(options.artifactsDir!, key), hide(text));
      artifacts.push({ kind: 'device-log', key });
    }

    async function capture(id: string, on: Engine): Promise<void> {
      if (!options.artifactsDir) return;
      const obs = await on.observe({ pixels: true });
      if (abandoned) return;
      await fs.mkdir(options.artifactsDir, { recursive: true });
      const treeKey = `${id}.screen-tree.json`;
      // 트리는 값 일치로 가린다(secure 가 아닌 칸에 입력한 비밀값). 스크린샷 픽셀은 가릴 수 없다 — 아티팩트 디렉터리는 비밀로 다룬다
      await fs.writeFile(path.join(options.artifactsDir, treeKey), JSON.stringify({ root: hideDeep(obs.root), atomic: obs.atomic ?? null }, null, 2));
      artifacts.push({ kind: 'screen-tree', key: treeKey });
      if (obs.pixels) {
        const shotKey = `${id}.screenshot.png`;
        await fs.writeFile(path.join(options.artifactsDir, shotKey), obs.pixels);
        artifacts.push({ kind: 'screenshot', key: shotKey });
      }
    }
  }
}

function sessionOf(on: Engine): NonNullable<Engine['session']> {
  if (!on.session) throw new EngineError('unsupported-action', `엔진 ${on.name} 은 session capability 가 없다`);
  return on.session;
}

function abortReason(signal: AbortSignal): string {
  const r: unknown = signal.reason;
  return r instanceof Error ? r.message : typeof r === 'string' ? r : String(r ?? '중단');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
