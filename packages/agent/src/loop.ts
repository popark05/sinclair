// agent.act 툴 루프: 매 턴 화면을 관찰해 실행기(모델)에 다음 툴을 묻고, 닫힌 검사를 통과한 호출만 엔진에 실행한다.
// 잘못된 호출(검사 실패)과 엔진 오류는 실행하지 않거나 실패한 채로 다음 턴의 기록에 실어 모델이 고치게 하고, 턴 한도에 센다.
// done 이면 성공, 턴·시간 한도에 닿거나 실행기가 던지면 실패(사유).
import { CACHE_LIMITS, EngineError, EXPLORE_ASSESSMENT_MAX, FINDING_LIMITS, gapText, isInSystemAlert, type AttemptArtifact, type Engine, type EngineErrorCode, type Finding, type SemanticNode, type StepUsage, type CacheAction, type CacheGapReason, type TurnTiming } from '@sinclair/protocol';
import { ACTIONS, EXPLORE_ACTIONS, TAP_AT_ACTIONS, VISION_ACTIONS, checkToolCall, toolSchemas, type ActionContext, type ActionSpec, type ToolCall, type ToolTable } from './action-spec.ts';
import { ModelConfigError, ModelCallError, type AgentTurn, type StepExecutor, type StepReply } from './executor.ts';
import { renderObservation } from './observe.ts';
import { actionSummary, cacheTargetOf, endAnchors, goneAnchors, narrowByNear, targetLeaks, type ActRecording } from './recording.ts';
import { derivedJoinReason, derivedReason, shownTexts } from './derived.ts';
import { exactMatches } from './replay.ts';
import { addFinding, newCrash, recordCrash } from './findings.ts';
import { oppositeOf, UNCONFIRMED, wordsOf } from './direction.ts';
import { RestartDiff } from './restart-diff.ts';
import { controlLabel, unnamedControls } from './ui-audit.ts';
import { addUsage } from './usage.ts';
import { SecretBox, SECRET_NAME, secretPlaceholder } from './secrets.ts';
import { describeTarget, relocate } from './relocate.ts';
import { regionDiff, COVER_DIFF_THRESHOLD } from './pixels.ts';
import { nodeAt, sameAround } from './tap-at.ts';
import type { Point, SentImage } from './image.ts';
import { screenChange, screenMoved } from './ledger.ts';
import type { AppNotes } from './app-notes.ts';
import { DEFAULT_PII, type PiiFilter } from './pii.ts';
import { BLOCK_TEXT, LOOK_LIMIT, sentRecord, takePicture, visionFor, whyFromTree, type Picture, type PictureRecord, type PictureWhy, type VisionOptions } from './vision.ts';
import { appOf, appPackageOf, detectIncident, type IncidentKind, type IncidentPolicy, type IncidentRecovery } from './incidents.ts';

/** 기본 턴 한도: 로그인·화면 이동 같은 목표는 대개 10턴 안에 끝난다. 20 이면 헤매는 모델을 멈추면서 정상 목표는 넉넉하다 */
export const DEFAULT_MAX_TURNS = 20;
/** 기본 시간 한도: 모델 호출 한 번이 수 초라 20턴 × ~5초 ≈ 100초에 여유를 둔다 */
export const DEFAULT_ACT_TIMEOUT_MS = 120_000;

/** 모델이 고칠 수 있는 엔진 오류: 다음 턴에 알려 다른 대상·행동을 고르게 한다. 그 밖(기기 없음·기기 오류 등)은 인프라 문제라 act 를 그 코드로 끝낸다 —
 *  턴을 태우다 agent 실패로 뭉개지 않게(Verdict 에서 blocked 로 보여야 한다) */
const CORRECTABLE: ReadonlySet<EngineErrorCode> = new Set(['not-found', 'not-actionable', 'unsupported-action', 'ambiguous']);
/** Incident 종류별 결정적 복구 상한(act 하나): 권한 요청은 카메라·마이크처럼 연달아 뜰 수 있어 3, 그 밖은 두 번 해도 안 되면 다른 원인이라 2 */
const INCIDENT_LIMIT: Record<Exclude<IncidentKind, 'action-failed' | 'system-alert' | 'popup'>, number> = { permission: 3, 'app-error': 2, 'left-app': 2, keyboard: 2 };
/** 같은 호출의 연속 실패: 이만큼이면 모델에게 알리고, 한 번 더면 act 를 멈춘다. 거부된 턴(실행 안 함)은 끊지 않는다 */
const SAME_CALL_FAILS_NOTE = 2;
/** 같은 호출이 성공했지만 화면을 바꾸지 않음(진척 없음): 이만큼 연달아면 모델에게 알리고, NO_CHANGE_STOP 이면 act 를 멈춘다.
 *  실기기 지도 앱에서 13px 카드 손잡이를 17번 스크롤해 턴 한도까지 갔다(2026-11-14) — 끝까지 내린 목록처럼 정당한 반복도 있어 바로 멈추지 않는다 */
const NO_CHANGE_NOTE = 2;
/** 탭은 한 번 늦게 알린다: "두 번 누르기" 처럼 같은 탭을 두 번 하는 목표가 흔한데, 두 번째 뒤 바로 나온 안내가 모델을 흔들어 막혔다(실기 버그 배시) */
const NO_CHANGE_NOTE_TAP = 3;
/** 화면을 바꾸지 못했으면 녹화에서 빼는 동작(입력·확정·비밀값은 값이 바뀌므로 남긴다) */
const NO_EFFECT_DROPPABLE = new Set(['tap', 'long_press', 'scroll']);
const NO_CHANGE_STOP = 4;
/** 반복 고리: 묶음 길이 상한과 알림·멈춤 횟수 */
const CYCLE_MAX_LEN = 4;
const CYCLE_NOTE = 3;
const CYCLE_STOP = 4;
/** 한 답에 이어서 부른 호출: 입력·지우기 뒤에만 이어진다. 탭·확정은 화면을 바꿔 그 뒤의 선택이 근거를 잃으므로 마지막에만 */
const BATCH_CONTINUES: ReadonlySet<string> = new Set(['type', 'clear']);
const BATCH_ALLOWED: ReadonlySet<string> = new Set(['type', 'clear', 'tap', 'submit']);
/** 같은 호출인가를 보는 이름: 툴과 대상(ref, 없으면 찾는 글자) */
function callKeyOf(name: string, input: unknown): string {
  const { ref, label, x, y } = (input ?? {}) as Record<string, unknown>;
  // 좌표는 부를 때마다 몇 픽셀씩 다르다: 20px 칸으로
  if (name === 'tap_at') return `${name} (${[x, y].map((v) => Math.round(Number(v) / 20) * 20).join(',')})`;
  return `${name}${typeof ref === 'string' && ref ? ` ${ref}` : typeof label === 'string' ? ` ${JSON.stringify(label)}` : ''}`;
}
/** 탐색 하나가 자동 점검으로 남기는 warning 상한: 모델이 찾은 발견이 묻히지 않게 */
const AUDIT_MAX = 5;
/** 모델에 돌려줄 오류 문구 상한 */
const MAX_DETAIL = 300;

/** 오류 문구에서 이번 호출이 입력한 글자를 지운다: 실기기 셸 오류는 입력 명령(글자 포함)을 그대로 싣는다 — 비밀값이 모델에 되돌아가지 않게 */
function scrubDetail(detail: string, input: Record<string, string>, hide: (t: string) => string = (t) => t): string {
  let out = hide(detail); // 자르기 전에 가린다(경계에 걸친 값의 반쪽이 남지 않게)
  if (input.text) out = out.split(input.text).join('<입력값>');
  return out.length > MAX_DETAIL ? `${out.slice(0, MAX_DETAIL)}…` : out;
}

/** 노드 가운데를 차지하는, 내용 있는 노드 수(조상 포함). 늘었으면 그 위에 무언가 떴다. 이름도 글자도 없는 묶음은 세지 않는다: iOS 는 키보드가 뜨면 화면 전체 크기의 투명한 묶음이 늘어난다(실기 iPhone 17.6) */
function layersAt(root: SemanticNode, ref: string): number {
  const r = findRef(root, ref)?.rect;
  if (!r) return 0;
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  const empty = (n: SemanticNode): boolean => (n.role === 'group' || n.role === 'view') && !n.name && !n.text;
  const count = (n: SemanticNode): number => (n.rect && !empty(n) && x >= n.rect.x && x < n.rect.x + n.rect.width && y >= n.rect.y && y < n.rect.y + n.rect.height ? 1 : 0) + (n.children ?? []).reduce((s, c) => s + count(c), 0);
  return count(root);
}

/** 모델이 본 화면(from)의 ref 로 쓴 호출을 지금 화면(to)의 ref 로 옮긴다. 대상이 없거나 하나로 정해지지 않으면 undefined */
function placeCall(call: ToolCall, from: SemanticNode, to: SemanticNode): ToolCall | undefined {
  const input = call.input as Record<string, unknown> | null;
  if (typeof input?.ref !== 'string') return call; // 모양이 틀린 호출은 닫힌 검사가 거부한다
  const target = describeTarget(from, input.ref);
  if (!target) return undefined;
  // 이름·testId·placeholder·행 맥락이 없는 칸은 자리로만 찾게 되는데, 첫 입력 뒤 키보드가 화면을 밀면 그 자리에 옆 칸이 온다: 그대로일 때만
  if (!target.label && !target.testId && !target.placeholder && !target.context?.length) target.distinct = false;
  const where = relocate(target, to);
  if ((where.kind === 'same' || where.kind === 'moved') && layersAt(to, where.ref) > layersAt(from, input.ref)) return undefined; // 입력 뒤 뜬 목록(자동완성)이 덮었다
  return where.kind === 'same' || where.kind === 'moved' ? { ...call, input: { ...input, ref: where.ref } } : undefined;
}
const skippedNote = (calls: readonly ToolCall[], why: string): string => `이어서 부른 툴 ${calls.length}개(${calls.map((c) => c.name).join(', ')})는 실행하지 않음: ${why} — 지금 화면을 보고 다시 골라라`;

function findRef(node: SemanticNode, ref: string): SemanticNode | undefined {
  if (node.ref === ref) return node;
  for (const c of node.children ?? []) { const f = findRef(c, ref); if (f) return f; }
  return undefined;
}

/** promise 와 abort 의 경주. 이미 abort 됐으면 바로 거부하고, 끝나면 리스너를 뗀다(턴마다 쌓이지 않게) */
export function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => { onAbort = () => reject(signal.reason as Error); signal.addEventListener('abort', onAbort, { once: true }); });
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener('abort', onAbort));
}

type Phase = Exclude<keyof TurnTiming, 'reads'>;
/** 턴의 단계별 시간을 잰다: start 로 턴을 열고(관찰부터) enter 로 다음 단계로, read 는 지금까지의 값 */
function turnWatch(engine: Engine): { start(): void; enter(phase: Phase): void; read(): TurnTiming } {
  const zero = (): Record<Phase, number> => ({ observeMs: 0, modelMs: 0, guardMs: 0, performMs: 0 });
  let spent = zero(), phase: Phase = 'observeMs', since = Date.now(), readsAtStart: number | undefined;
  const enter = (next: Phase): void => {
    const now = Date.now();
    spent[phase] += Math.max(0, now - since); // 시계가 뒤로 가도 트레이스가 거부되지 않게
    phase = next; since = now;
  };
  return {
    start() { spent = zero(); phase = 'observeMs'; since = Date.now(); readsAtStart = engine.screenReads?.(); },
    enter,
    read() { enter(phase); return { ...spent, ...(readsAtStart !== undefined ? { reads: engine.screenReads!() - readsAtStart } : {}) }; },
  };
}

export interface ActOptions {
  executor: StepExecutor; maxTurns?: number; timeoutMs?: number;
  /** Incident 결정적 복구 정책(권한 요청에 누를 버튼 등) */
  incidents?: IncidentPolicy;
  /** 액션 전 안전망 설정. 대상 재탐색은 늘 켜져 있고, pixels 를 켜면 엔진이 픽셀을 줄 때 대상 영역의 변화(트리에 없는 덮개)도 본다(기본 꺼짐) */
  safetyNet?: { pixels?: boolean };
  /** 화면 개인정보 가림(기본 켜짐: 패턴만). false 면 끔 */
  pii?: PiiFilter | false;
  /** 이 테스트가 등록한 비밀값. type 의 text 에 온 자리표시만 실제 값으로 바뀌고, 모델에 가는 관찰·오류 문구에서 값은 가려진다. 있으면 픽셀은 보내지 않는다 */
  secrets?: SecretBox;
  /** 녹화 재생을 이어받는다(recording-cache 03): 재생이 이미 한 액션 요약·전체 수·멈춘 이유. 매 턴 요청에 안내로 실린다 */
  /** gap: 재생이 이번 실행의 값 앞에서 멈췄다(recording-cache 08) — 안내가 남은 일(값을 읽어 입력, 목표가 입력까지면 done)을 말한다 */
  replayedPrefix?: { done: string[]; total: number; reason: string; gap?: CacheGapReason };
  /** 끝 anchor 를 계산할 시작 화면(이어받은 act 는 재생 시작 화면 — 없으면 이 act 의 첫 관찰) */
  anchorsFrom?: SemanticNode;
  /** 앱 노트: act 시작 화면의 앱으로 한 번 읽어 매 턴 요청에 싣는다(비밀값 가림). 못 읽으면 없이 돈다 */
  appNotes?: AppNotes;
  /** 화면 그림(screen-vision 06): 필요한 턴에만, 허용한 앱에서만. 없거나 이 용도가 꺼져 있으면 글만 보낸다 */
  vision?: VisionOptions;
  /** 바깥 중지 신호: abort 되면 진행 중인 모델 호출·엔진 액션을 끊고 ok false, 사유 '중지됨' */
  signal?: AbortSignal;
  /** 턴이 기록될 때마다(거부·오류 턴 포함, 번호는 0 부터). 던져도 루프는 계속 */
  onTurn?: (turn: AgentTurn, index: number, observed?: SemanticNode) => void;
}
export interface ActResult {
  ok: boolean;
  turns: number;
  /** 실행기(모델)에 물은 횟수 */
  modelCalls: number;
  /** 모델 토큰 사용량 합. 사용량을 보고하지 않는 실행기(대본)면 없다 */
  usage?: StepUsage;
  /** 성공 시 모델이 done 에 쓴 근거 */
  summary?: string;
  /** 실패 사유 */
  reason?: string;
  history: AgentTurn[];
  /** 턴마다의 시간 분해. history 와 같은 순서·길이. 턴 기록에 넣지 않는 까닭: 기록은 모델에 간다 */
  timings?: TurnTiming[];
  /** 결정적으로 복구한 Incident(종류·복구 동작·횟수) */
  incidents?: Array<{ kind: IncidentKind; action: string; count: number }>;
  /** 녹화(recording-cache): 성공했고 기술자가 가림에 걸리지 않았을 때만. 실행한 툴 호출(대상 기술자·자리표시 글자)과 끝 anchor */
  recording?: ActRecording;
  /** 성공했는데 녹화를 남기지 못한 이유(recording-cache 11): 대상이 그 화면에서 하나로 정해지지 않았거나, 기술자가 가림(비밀값·개인정보)에 걸렸다 */
  notRecorded?: 'ambiguous-target' | 'leak';
  /** act 시작 화면의 foreground 앱(녹화 키·재생 전제) */
  startApp?: string;
  /** 그림이 필요했던 턴: 보냈으면 크기, 막았으면 까닭(그림 모드일 때만, 그림 자체는 남기지 않는다) */
  pictures?: PictureRecord[];
  /** 모델이 blocked 로 멈췄을 때: 사유와 필요한 비밀값 이름(있으면) */
  blocked?: { reason: string; secret?: string };
}

/** 에이전트 스텝(act·판정 동사)이 던질 때 그때까지 쓴 모델 호출 수·토큰. 오류 객체를 바꾸지 않고 옆에 둔다(러너가 실패 스텝에 싣는다) */
export interface ActProgress { modelCalls: number; usage?: StepUsage }
const progress = new WeakMap<object, ActProgress>();
export function recordProgress(err: unknown, p: ActProgress): void {
  if (typeof err === 'object' && err !== null) progress.set(err, p);
}
export function actProgressOf(err: unknown): ActProgress | undefined {
  return typeof err === 'object' && err !== null ? progress.get(err) : undefined;
}

/** 모델이 고칠 수 없는 엔진 오류(기기 없음 등)와 관찰 실패는 EngineError 로 던진다 — 결과로 돌려주지 않는다. 던진 오류의 진행은 actProgressOf 로 읽는다 */
export async function runAct(engine: Engine, goal: string, opts: ActOptions): Promise<ActResult> {
  return runLoop(engine, goal, opts);
}

/**
 * 탐색(spec 0003)이 루프에 주는 상태. 있으면 루프는 탐색 툴 표를 쓰고, blocked 를 기록만 하고 계속하며, report_finding 을 발견으로,
 * end_exploration 을 끝으로 다루고, 녹화하지 않는다. 결과는 runExplore 가 이 상태와 ActResult 로 만든다
 */
export interface ExploreLoopState {
  findings: Finding[];
  /** 건너뛴 영역(blocked 사유) — 평가에 붙는다 */
  blockedNotes: string[];
  /** 지금까지 실행한 액션 요약(발견의 재현 단계) */
  executedSteps: string[];
  maxTokens?: number;
  onFinding?: (f: Omit<Finding, 'artifacts'>) => Promise<AttemptArtifact[] | void> | AttemptArtifact[] | void;
  /** 지난번 부른 뒤 새로 생긴 앱 크래시·응답 없음의 한 줄(가림 적용). 없으면 undefined */
  onCrashCheck?: () => Promise<string | undefined>;
  /** 루프가 정한 끝: covered(end_exploration)·budget-cost(토큰). 나머지는 runExplore 가 실패 사유로 가린다 */
  endedBy?: 'covered' | 'budget-cost';
  assessment?: string;
}

export async function runLoop(engine: Engine, goal: string, opts: ActOptions, ex?: ExploreLoopState): Promise<ActResult> {
  const vision = visionFor(ex ? 'explore' : 'act', opts.executor, opts.vision);
  const hasSecrets = !!opts.secrets && opts.secrets.size > 0;
  // look 은 탐색에만: act 에서는 첫 턴마다 습관처럼 불러 턴만 버렸고, 자동으로 보내는 그림으로 충분했다(실기 Kia 48번, 아이콘 시험 9/9).
  // 턴마다 넣고 빼지 않는다(툴 목록이 바뀌면 프롬프트 캐시가 깨진다). 비밀값이 있는 테스트는 어느 화면도 보낼 수 없으니 처음부터 없다
  // 좌표 탭을 켜면 act 에도 look 을 둔다: 줄 끝의 그려진 아이콘처럼 트리가 멀쩡해 보이는 화면에서는 그림이 저절로 오지 않는다
  const tapAt = !!vision && !hasSecrets && opts.vision?.tapAt === true && !!engine.performAt;
  const table: ToolTable = { ...(ex ? EXPLORE_ACTIONS : ACTIONS), ...(vision && !hasSecrets && (ex || tapAt) ? VISION_ACTIONS : {}), ...(tapAt ? TAP_AT_ACTIONS : {}) };
  const maxTurns = opts.maxTurns ?? DEFAULT_MAX_TURNS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_ACT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const aborter = new AbortController();
  const timer = setTimeout(() => aborter.abort(new Error(`시간 한도 ${timeoutMs}ms`)), timeoutMs);
  timer.unref?.();
  // 바깥 중지 신호(Studio 의 중지 버튼): 시간 한도와 같은 길로 멈추되 사유는 '중지됨'
  const onStop = (): void => aborter.abort(new Error('중지됨'));
  if (opts.signal?.aborted) onStop(); else opts.signal?.addEventListener('abort', onStop, { once: true });
  const history: AgentTurn[] = [];
  // onTurn: 턴이 기록되는 순간 알린다(Studio 세션 타임라인). 기록 지점이 여럿이라 push 하나에 건다.
  // 그 턴에 모델이 본 화면도 함께(가리기 전 원본) — 대상 ref 를 그 화면에서 풀어 locator 를 만들 수 있게
  let turnScreen: SemanticNode | undefined;
  const timings: TurnTiming[] = [];
  const watch = turnWatch(engine);
  const push = history.push.bind(history);
  history.push = (...turns: AgentTurn[]): number => {
    const start = history.length;
    const n = push(...turns);
    const timing = watch.read();
    turns.forEach((t, i) => { timings.push(timing); try { opts.onTurn?.(t, start + i, turnScreen); } catch { /* 보는 쪽의 오류가 루프를 멈추지 않게 */ } });
    return n;
  };
  let modelCalls = 0;
  let usage: StepUsage | undefined;
  const secrets = opts.secrets;
  const pii = opts.pii === false ? undefined : opts.pii ?? DEFAULT_PII;
  // 모델에 가는 글: 비밀값(값 일치) 다음 개인정보(모양·목록)
  const hide = (t: string): string => { const a = secrets ? secrets.redact(t) : t; return pii ? pii.redact(a) : a; };
  const hideTree = (root: SemanticNode): SemanticNode => { const a = secrets ? secrets.redactTree(root) : root; return pii ? pii.redactTree(a) : a; };
  // Incident: 종류별 결정적 복구 시도 수, 복구 기록, 모델에게 알린 상황, 같은 호출의 연속 실패
  const recovered = new Map<string, { kind: IncidentKind; action: string; count: number }>();
  const attempts = new Map<IncidentKind, number>();
  const informed = new Set<string>();
  let appPackage: string | undefined;
  /** 시작 화면의 앱(결과 startApp): 러너 녹화 키와 같은 규칙(appOf — 웹은 origin). appPackage 는 Incident 복구(앱 다시 열기)용이라 따로 */
  let startApp: string | undefined;
  let note: string | undefined;
  const addNote = (n: string): void => { note = note ? `${note}\n${n}` : n; };
  /** 모델이 한 답에 이어서 부른 호출들과 그때 모델이 본 화면(ref 는 그 화면의 것) */
  let batch: { calls: ToolCall[]; root: SemanticNode; pixels?: Uint8Array } | undefined;
  let batchNote: string | undefined;
  let appNotes: string | undefined;
  let lastFailedCall: string | undefined;
  let prevShown: SemanticNode | undefined;
  let failedInRow = 0;
  // 진척 없음: 성공했지만 화면을 바꾸지 않은 같은 호출의 연속
  let noChangeInRow = 0;
  let lastNoChangeCall: string | undefined;
  // 반복 고리: 실행한 호출(툴+대상)의 열. 길이 2~4 의 같은 묶음이 끝에서 세 번이면 알리고 네 번이면 멈춘다(실기 PIN 화면에서 tap 세 개를 다섯 번 돌았다)
  const executed: string[] = [];
  const cycleNoted = new Set<string>();
  // 그림(screen-vision 06): 기록, look 횟수, look 이 찍어 다음 턴에 넘긴 것, 이 act 에서 그림을 보낸 적이 있는가, 앞 턴이 앱을 움직였는가·반복 고리였는가
  const pictures: PictureRecord[] = [];
  let looks = 0;
  let looked: Extract<Picture, { image: unknown }> | undefined;
  let sentPicture = false;
  let pictureAgain = false;
  let acted = false;
  let cycling = false;
  const cycleCheck = (): ActResult | undefined => {
    for (let k = 2; k <= CYCLE_MAX_LEN; k++) {
      const seq = executed.slice(-k);
      if (seq.length < k || new Set(seq).size === 1) continue; // 한 호출의 반복은 진척 없음·연속 실패가 다룬다
      let reps = 1;
      while (executed.length >= k * (reps + 1) && executed.slice(-k * (reps + 1), -k * reps).every((v, i) => v === seq[i])) reps++;
      const what = hide(seq.join(' → '));
      if (reps >= CYCLE_STOP) return fail(`Incident: 같은 호출 묶음(${what})이 네 번 반복 — 진척 없음`);
      if (reps >= CYCLE_NOTE && !cycleNoted.has(what)) {
        cycleNoted.add(what);
        cycling = true;
        addNote(`Incident: 같은 호출 묶음(${what})이 세 번 반복됨 — 같은 화면을 돌고 있다. 다른 방법을 고르고, 목표에 없는 값(PIN 등)이나 사람이 할 단계 때문이면 blocked 를 불러라`);
        record('action-failed', '반복 고리 알림', false);
      }
    }
    return undefined;
  };
  // 녹화: 실행에 성공한 툴 호출. 기술자가 가림에 걸리면 이 act 의 녹화는 버린다
  const recorded: CacheAction[] = [];
  let recordable = !ex; // 탐색은 녹화하지 않는다
  let notRecorded: ActResult['notRecorded'];
  /** 바로 앞 턴이 녹화에 넣은 액션(그 턴 번호와 자리) — 다음 관찰에서 화면이 안 바뀌었으면 뺀다 */
  let lastRecorded: { turn: number; index: number } | undefined;
  // 이번 실행의 값(recording-cache 08): 모델이 이 act 에서 본 글자, 처음 만난 gap, 여러 칸에 이어 친 값(탭이 사이에 끼어도 한 줄)
  const seenText = new Set<string>();
  let gap: ActRecording['gap'];
  let typedRun: { start: number; pieces: number; joined: string } | undefined;
  let startRoot: SemanticNode | undefined;
  const record = (kind: IncidentKind, rawAction: string, countAttempt = true): void => {
    const action = hide(rawAction);
    if (countAttempt) attempts.set(kind, (attempts.get(kind) ?? 0) + 1);
    const key = `${kind}|${action}`;
    const r = recovered.get(key);
    if (r) r.count++; else recovered.set(key, { kind, action, count: 1 });
  };
  const result = (r: Pick<ActResult, 'ok' | 'summary' | 'reason' | 'recording' | 'blocked' | 'notRecorded'>): ActResult => ({ ...r, turns: history.length, modelCalls, ...(usage ? { usage } : {}), history, timings, ...(recovered.size ? { incidents: [...recovered.values()] } : {}), ...(startApp ? { startApp } : {}), ...(pictures.length ? { pictures } : {}) });
  const goalSecrets = new Set(SecretBox.mentioned(goal));
  /** 한 번 되물은 것(반대 방향 버튼, 확인하지 못한 done) */
  const doubted = new Set<string>();
  const rp = opts.replayedPrefix;
  const handOff = rp ? hide(`녹화 재생이 이 목표의 액션 ${rp.done.length}/${rp.total} 을 이미 했다: ${rp.done.map((d, i) => `${i + 1}) ${d}`).join('; ')}. 멈춘 곳·이유: ${rp.reason}. 이 액션들을 다시 하지 말고 지금 화면에서 목표를 이어서 이뤄라 — 앞 액션의 결과가 화면에 반영됐는지 먼저 확인하라.${rp.gap === 'visual-target' ? ` 재생은 ${gapText(rp.gap)} 앞에서 멈췄다: 다음은 그 대상을 그림에서 찾아 누르는 일이다.` : rp.gap ? ' 재생은 이번 실행의 값을 입력하기 직전에 멈췄다: 그 값을 지금 화면에서 읽어 입력하고, 그 뒤로는 목표에 남은 단계만 한다 — 목표가 입력까지면 칸에 값이 보일 때 done.' : ''}`) : undefined;
    const fail = (reason: string): ActResult => result({ ok: false, reason: opts.signal?.aborted ? '중지됨' : hide(reason) });
  // 개인정보 가림을 꺼도 그림은 그 규칙으로 막는다: 글과 달리 고를 수 없이 화면 전체가 나간다
  const pictureHide = pii?.enabled ? hideTree : (root: SemanticNode): SemanticNode => DEFAULT_PII.redactTree(root);
  const picture = (before: SemanticNode): Promise<Picture> => takePicture((o) => raceAbort(engine.observe(o), aborter.signal), before, { mode: vision!, hasSecrets, hideTree: pictureHide }, aborter.signal);
  // 안전망의 픽셀 비교는 모델에 보내지 않고 로컬에서만 쓰므로 비밀값과 무관하다
  const guardPixels = opts.safetyNet?.pixels === true;
  const observeNow = (withPixels: boolean) => raceAbort(engine.observe(withPixels ? { pixels: true } : undefined), aborter.signal);
  /** 결정적 복구 하나. 엔진이 못 하면(session 없음) false. 고칠 수 있는 엔진 오류는 시도로 세고 넘어간다(다음 관찰이 다시 판단) */
  const recover = async (r: IncidentRecovery): Promise<string | undefined> => {
    try {
      if (r.kind === 'tap') { await raceAbort(engine.perform(r.ref, 'tap'), aborter.signal); return r.label; }
      // 다시 열기는 act 시작 때의 앱으로(대상 없이 열면 엔진의 기본 앱이나 홈으로 간다). 시작 앱을 모르면 결정적으로 하지 않는다
      if (r.kind === 'tap-then-reopen') { if (!engine.session || !appPackage) return undefined; await raceAbort(engine.perform(r.ref, 'tap'), aborter.signal); await raceAbort(engine.session.open(appPackage), aborter.signal); return `${r.label} → 다시 열기`; }
      if (r.kind === 'reopen') { if (!engine.session || !appPackage) return undefined; await raceAbort(engine.session.open(appPackage), aborter.signal); return '다시 열기'; }
      if (!engine.keyboard) return undefined;
      await raceAbort(engine.keyboard.dismiss(), aborter.signal);
      return '키보드 내림';
    } catch (err) {
      if (aborter.signal.aborted || (err instanceof EngineError && !CORRECTABLE.has(err.code))) throw err;
      return r.kind === 'tap' || r.kind === 'tap-then-reopen' ? `${r.label}(실패)` : '복구 실패';
    }
  };
  const screenOf = (root: SemanticNode): string | undefined => appPackageOf(root) ?? appPackage;
  /** 새 크래시를 발견으로 남기고 모델에 알린다(같은 것을 다시 보고하지 않게) */
  const noteCrash = async (x: ExploreLoopState): Promise<void> => {
    const c = await recordCrash(x, goal, appPackage);
    if (c) addNote(`${c.line} — 발견 ${c.id} 로 이미 기록함. 같은 문제를 다시 보고하지 말고 다른 곳을 계속 본다`);
  };
  const restartDiff = new RestartDiff();
  const audited = new Set<string>();
  /** 모델 없는 화면 점검: 같은 컨트롤은 한 번, 다른 앱의 화면은 보지 않는다 */
  const audit = async (x: ExploreLoopState, root: SemanticNode): Promise<void> => {
    if (appPackage && appPackageOf(root) !== appPackage) return;
    for (const n of unnamedControls(root)) {
      const summary = `이름 없는 ${n.role}: ${controlLabel(root, n, hide)} — 화면 읽기 사용자가 무엇인지 알 수 없다`.slice(0, FINDING_LIMITS.summary);
      if (audited.size >= AUDIT_MAX) return;
      if (audited.has(summary) || goal.includes(summary)) continue; // 목표에는 이미 보고된 발견이 붙어 온다
      audited.add(summary);
      await addFinding(x, { kind: 'warning', severity: 'low', summary, expected: '컨트롤마다 하는 일을 말하는 이름(접근성 라벨)이 있다' }, screenOf(root));
    }
  };
  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      watch.start();
      if (Date.now() >= deadline) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
      let observed;
      // look 이 방금 찍은 화면이 있으면 그것이 이 턴의 관찰이다(그림과 트리가 짝이 맞는다)
      const fromLook = looked; looked = undefined;
      const again = pictureAgain; pictureAgain = false;
      const stuckByCycle = cycling; cycling = false;
      const actedBefore = acted; acted = false;
      try { observed = fromLook?.observed ?? await observeNow(guardPixels); } catch (err) {
        if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
        throw err;
      }
      // Incident: 모델에 묻기 전에 끼어든 화면을 알아보고 결정적 복구를 먼저 한다(모델 호출·턴 없음)
      if (turn === 0) {
        appPackage = appPackageOf(observed.root); startApp = appOf(observed);
        const raw = await opts.appNotes?.(startApp).catch(() => undefined);
        if (raw) appNotes = secrets ? secrets.redact(raw) : raw;
      }
      const incidentCtx = () => ({ ...(appPackage ? { appPackage } : {}), ...(opts.incidents ? { policy: opts.incidents } : {}) });
      let lastRecovered: string | undefined;
      let sameAfterRecovery = 0;
      let recoveredThisTurn = false;
      for (;;) {
        if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
        const inc = detectIncident(observed.root, incidentCtx());
        if (!inc) break;
        // 앱이 앞에서 사라졌거나 오류 창이 떴다: 복구가 흔적을 지우기 전에 죽은 것인지 본다
        if (ex && (inc.kind === 'left-app' || inc.kind === 'app-error') && !informed.has(inc.signature)) await noteCrash(ex);
        // 다른 앱으로의 이동(결정적 복구 없음)은 목표의 일부일 수 있고, 글자만 있는 창은 처리 중일 수 있다: 한 번 알리고, 그대로여도 다시 알리거나 실패시키지 않는다
        if ((inc.kind === 'left-app' || inc.kind === 'popup') && !inc.recovery) {
          if (!informed.has(inc.signature)) { informed.add(inc.signature); addNote(`Incident: ${inc.summary}`); record(inc.kind, '모델에 알림', false); }
          break;
        }
        // 모델에게 이미 알렸는데도 그대로면 복구하지 못한 것이다
        if (informed.has(inc.signature)) return fail(`Incident 를 복구하지 못함: ${inc.summary}`);
        sameAfterRecovery = inc.signature === lastRecovered ? sameAfterRecovery + 1 : 0;
        const used = attempts.get(inc.kind) ?? 0;
        const why = !inc.recovery ? '' : used >= INCIDENT_LIMIT[inc.kind as keyof typeof INCIDENT_LIMIT] ? ` (자동 복구 ${used}번으로 상한)` : sameAfterRecovery >= 2 ? ' (자동 복구가 통하지 않음)' : undefined;
        const action = why === undefined && inc.recovery ? await recover(inc.recovery) : undefined;
        if (action === undefined) {
          // 결정적 복구가 없거나 상한·무효: 모델에게 한 번 알리고 묻는다
          informed.add(inc.signature);
          addNote(`Incident: ${inc.summary}${why ?? ''} — 이 상황을 먼저 해결하라`);
          record(inc.kind, '모델에 알림', false);
          break;
        }
        record(inc.kind, action);
        recoveredThisTurn = true;
        lastRecovered = inc.signature;
        try { observed = await observeNow(guardPixels); } catch (err) {
          if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
          throw err;
        }
      }
      if (!startRoot) startRoot = observed.root;
      turnScreen = observed.root;
      for (const t of shownTexts(observed.root)) seenText.add(t);
      if (ex) {
        await audit(ex, observed.root);
        const diffs = restartDiff.see(observed.root, hide);
        if (diffs.length) addNote(`앱을 다시 띄운 뒤 달라진 값: ${diffs.join(', ')} — 네가 바꾼 것이 아니면 재시작 때 상태를 잃은 것일 수 있다. 확인하라`);
      }
      // 트리의 문자열 잎을 가린 뒤 그린다(그린 글에 가리면 JSON 이스케이프된 값을 놓친다)
      const shown = hideTree(observed.root);
      // Ledger: 앞 턴이 실행한 뒤 화면이 바뀐 부분을 그 턴의 기록에 붙인다(이전 관찰을 통째로 싣는 대신)
      const prevTurn = history.at(-1);
      const beforeAction = prevShown;
      if (prevShown && prevTurn?.call && prevTurn.call.name !== 'look' && prevTurn.result !== 'rejected' && !prevTurn.change) {
        // 실행한 턴에는 늘 붙인다('없음' 도 — 계산하지 않은 것과 구별). 그 사이 Incident 복구가 있었으면 복구 뒤 화면이라고 밝힌다(모델이 자기 탭의 결과로 오해하지 않게)
        const change = screenChange(prevShown, shown) ?? '없음';
        const moved = change !== '없음' || screenMoved(prevShown, shown); // 숫자만 바뀐 것도 효과(요약에는 안 보임)
        const byPoint = prevTurn.call.name === 'tap_at'; // 캔버스 안의 변화는 트리에 안 보인다
        prevTurn.change = recoveredThisTurn ? `Incident 복구 뒤: ${change}` : byPoint && !moved ? '트리에는 없음 — 효과는 그림으로 확인' : change;
        // 진척 없음: 성공한 같은 호출이 연달아 화면을 바꾸지 않으면(복구가 끼지 않은 턴만) 모델에게 알리고, 계속되면 멈춘다
        const key = callKeyOf(prevTurn.call.name, prevTurn.call.input);
        // 녹화에서 헛동작 빼기: 앞 턴이 녹화에 넣은 탭·길게 누르기·스크롤이 화면을 바꾸지 못했으면 재생할 이유가 없다(재생 땐 그 대상을 못 찾아 이어받게 된다)
        if (lastRecorded && lastRecorded.turn === history.length - 1 && !moved && !recoveredThisTurn && NO_EFFECT_DROPPABLE.has(recorded[lastRecorded.index]?.tool ?? '')) recorded.splice(lastRecorded.index, 1);
        lastRecorded = undefined;
        if (prevTurn.result === 'ok' && !moved && !recoveredThisTurn) { noChangeInRow = key === lastNoChangeCall ? noChangeInRow + 1 : 1; lastNoChangeCall = key; }
        else { noChangeInRow = 0; lastNoChangeCall = undefined; }
        if (noChangeInRow >= NO_CHANGE_STOP && !byPoint) return fail(`Incident: 같은 호출(${hide(key)})이 네 번 연달아 화면을 바꾸지 않음 — 진척 없음`);
        const noteAt = prevTurn.call.name === 'tap' || byPoint ? NO_CHANGE_NOTE_TAP : NO_CHANGE_NOTE;
        if (noChangeInRow === noteAt) { addNote(`Incident: 같은 호출(${hide(key)})이 ${noteAt}번 연달아 화면을 바꾸지 않음 — 그 대상은 이 동작에 반응하지 않거나, 제목 표시줄·떠 있는 버튼에 덮여 있을 수 있다(조금 스크롤해 가운데로 옮긴 뒤 눌러 본다). 목표가 그 동작 자체(예: 몇 번 누르기)였으면 이미 했으니 done 으로 끝내고, 아니면 다른 대상이나 방법(검색창·다른 버튼·목록 자체)을 골라라`); record('action-failed', '진척 없음 알림', false); }
      }
      prevShown = shown;
      // 관찰하는 사이 한도가 지났으면 묻지 않는다(abort 가 리스너보다 먼저 와서 영영 기다리는 일이 없게 raceAbort 도 같은 검사를 한다)
      if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
      // 이어서 부른 호출이 남았으면 모델에 묻지 않고 그것을: 앞 호출이 됐고, 끼어든 일이 없고, 모델이 본 그 대상을 지금 화면에서 찾을 때만
      let call: ToolCall | undefined;
      /** 이어서 부른 호출의 대상을 모델이 본 순간의 그림과 자리(픽셀 안전망의 기준) */
      let seen: { pixels: Uint8Array | undefined; rect: SemanticNode['rect'] | undefined } | undefined;
      if (batch) {
        const why = history.at(-1)?.result !== 'ok' ? '앞 호출이 되지 않음' : note !== undefined || recoveredThisTurn ? '끼어든 상황이 있음' : undefined;
        call = why ? undefined : placeCall(batch.calls[0]!, batch.root, observed.root);
        if (call) { const r = (batch.calls[0]!.input as { ref?: unknown } | null)?.ref; seen = { pixels: batch.pixels, rect: typeof r === 'string' ? findRef(batch.root, r)?.rect : undefined }; batch.calls.shift(); if (!batch.calls.length) batch = undefined; }
        else { batchNote = skippedNote(batch.calls, why ?? '그 사이 대상이 사라졌거나 하나로 정해지지 않음'); batch = undefined; }
      }
      const queued = call !== undefined;
      /** 이번 턴에 모델이 받은 그림(tap_at 의 좌표계) */
      let sentImage: SentImage | undefined;
      let said = '';
      if (!call) {
        let image = recoveredThisTurn ? undefined : fromLook?.image;
        if (vision) {
          const why: PictureWhy[] = [
            ...(vision.always ? ['always' as const] : []), ...(fromLook || again ? ['look' as const] : []), ...whyFromTree(observed.root),
            ...(prevTurn?.guard ? ['guard' as const] : []), ...(stuckByCycle || (actedBefore && noChangeInRow > 0) ? ['stuck' as const] : []),
            ...(actedBefore && prevTurn?.call?.name === 'tap_at' ? ['tap-at' as const] : []),
          ];
          if (why.length && !image) {
            let got: Picture;
            try { got = await picture(observed.root); } catch { return fail(`시간 한도 ${timeoutMs}ms 에 닿음`); }
            // 찍는 사이 뜬 창은 다음 관찰의 복구가 다룬다
            if ('image' in got && detectIncident(got.observed.root, incidentCtx())?.signature !== detectIncident(observed.root, incidentCtx())?.signature) got = { blocked: 'moved' };
            if ('blocked' in got) pictures.push({ turn: history.length, why, blocked: got.blocked });
            else {
              // 모델이 보는 트리는 그림과 짝인 것으로 바꾼다. 그 사이 화면이 바뀌었으면 앞 턴의 효과도 다시 본다
              image = got.image; observed = got.observed; turnScreen = observed.root;
              for (const t of shownTexts(observed.root)) seenText.add(t);
              const now = hideTree(observed.root);
              if (beforeAction && prevTurn?.change !== undefined && screenMoved(prevShown, now)) {
                prevTurn.change = `${recoveredThisTurn ? 'Incident 복구 뒤: ' : ''}${screenChange(beforeAction, now) ?? '없음'}`;
                noChangeInRow = 0; lastNoChangeCall = undefined;
              }
              prevShown = now;
            }
          }
          if (image) { pictures.push(sentRecord(history.length, why, image)); sentPicture = true; sentImage = image; }
        }
        const observation = renderObservation(prevShown);
        let reply: StepReply;
        try {
          modelCalls++;
          // 실행기가 시간 한도를 넘기면 기다리지 않는다. 스키마는 매번 새로(실행기가 고쳐도 다음 턴에 영향 없게)
          const incident = [note, batchNote].filter(Boolean).join('\n') || undefined; note = undefined; batchNote = undefined;
          // 목표는 작성자의 글이라 개인정보 가림을 하지 않는다(작성자가 쓴 이메일·번호를 입력하는 목표가 있다) — 비밀값만
          const request = { goal: secrets ? secrets.redact(goal) : goal, ...(handOff ? { handOff } : {}), ...(incident ? { incident: hide(incident) } : {}), observation, history: history.map((h) => ({ ...h })), tools: toolSchemas(table), ...(appNotes ? { appNotes } : {}), ...(ex ? { mode: 'explore' as const } : {}), ...(vision && !hasSecrets ? { vision: true as const } : {}), ...(image ? { pixels: image.png } : {}) };
          watch.enter('modelMs');
          reply = await raceAbort(opts.executor.next(request, aborter.signal), aborter.signal);
        } catch (err) {
          if (err instanceof ModelConfigError) throw err; // 설정 문제는 테스트 실패가 아니다: 러너가 blocked 로 다룬다
          if (err instanceof ModelCallError) usage = addUsage(usage, err.usage);
          if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
          const msg = hide(err instanceof Error ? err.message : String(err));
          return fail(`모델 호출 실패: ${msg.length > MAX_DETAIL ? `${msg.slice(0, MAX_DETAIL)}…` : msg}`);
        }
        watch.enter('guardMs');
        usage = addUsage(usage, reply.usage);
        // 탐색의 토큰 예산: 넘으면 이번 호출을 실행하지 않고 끝낸다
        if (ex?.maxTokens !== undefined && usage && usage.inputTokens + usage.outputTokens >= ex.maxTokens) {
          ex.endedBy = 'budget-cost';
          return fail(`토큰 예산 ${ex.maxTokens} 에 닿음`);
        }
        call = reply.call;
        said = reply.text?.trim() ?? '';
        if (call && reply.more?.length) {
          let n = 0;
          while (n < reply.more.length && BATCH_CONTINUES.has(n === 0 ? call.name : reply.more[n - 1]!.name) && BATCH_ALLOWED.has(reply.more[n]!.name)) n++;
          if (n > 0) batch = { calls: reply.more.slice(0, n), root: observed.root, ...(guardPixels && observed.pixels ? { pixels: observed.pixels } : {}) };
          if (n < reply.more.length) batchNote = skippedNote(reply.more.slice(n), '이어서 부를 수 있는 것은 type·clear 뒤의 type·clear·tap·submit 뿐');
        }
      }
      if (queued) watch.enter('guardMs');
      if (!call) {
        history.push({ result: 'rejected', detail: `툴을 부르지 않음 — 한 턴에 툴 하나를 불러야 함${said ? `: ${said.slice(0, MAX_DETAIL)}` : ''}` });
        continue;
      }
      const checked = checkToolCall(call, table);
      if (!checked.ok) { history.push({ call, result: 'rejected', detail: checked.error }); continue; }
      const spec: ActionSpec = table[checked.call.name]!;
      // blocked: 진행할 수 없다고 모델이 판단(목표에 없는 비밀값·사람만 할 단계) — 지어내지 않고 곧바로 멈춘다
      if (spec.blocks) {
        const reason = hide((checked.call.input.reason ?? '').trim() || '사유 없음').slice(0, MAX_DETAIL);
        // 탐색: 그 영역만 건너뛰고 계속한다(평가에 남는다)
        if (ex) { ex.blockedNotes.push(reason); history.push({ call, result: 'ok', detail: '건너뜀으로 기록함 — 다른 영역을 계속 탐색하라' }); continue; }
        history.push({ call, result: 'ok' });
        const name = checked.call.input.secret?.trim();
        return result({ ok: false, reason: `막힘: ${reason}`, blocked: { reason, ...(name && SECRET_NAME.test(name) ? { secret: name } : {}) } });
      }
      // look: 지금 찍어 보고, 보낼 수 있으면 다음 턴에 싣는다. 기기를 움직이지 않으므로 녹화·반복 검사에 들어가지 않는다
      if (checked.call.name === 'look') {
        if (looks >= LOOK_LIMIT) { history.push({ call, result: 'rejected', detail: `look 은 한 목표에 ${LOOK_LIMIT}번까지 — 트리로 골라라` }); continue; }
        looks++;
        // 이미 그림을 본 턴: 새로 찍을 것이 없다. 거부만 하면 다음 요청에 그림이 없으니 한 번 더 싣는다
        if (pictures.at(-1)?.turn === history.length && pictures.at(-1)?.sent) { pictureAgain = true; history.push({ call, result: 'rejected', detail: '이 화면의 그림은 이미 함께 받았다 — 그림과 트리를 보고 바로 행동하라' }); continue; }
        let got: Picture;
        watch.enter('observeMs');
        try { got = await picture(observed.root); } catch { return fail(`시간 한도 ${timeoutMs}ms 에 닿음`); }
        if ('blocked' in got) {
          pictures.push({ turn: history.length, why: ['look'], blocked: got.blocked });
          history.push({ call, result: 'rejected', detail: `그림을 보낼 수 없는 화면: ${BLOCK_TEXT[got.blocked]} — 트리로 골라라` });
          continue;
        }
        looked = got;
        history.push({ call, result: 'ok' });
        continue;
      }
      // 자리표시는 type 의 text 에서만 실제 값으로 바뀐다. 다른 툴·필드(ref, summary…)에 쓰면 값이 엉뚱한 곳(탭 대상·기록)으로 새므로 거부
      const input = { ...checked.call.input };
      const misplaced = Object.entries(input).find(([k, v]) => !(checked.call.name === 'type' && k === 'text') && /\{\{secret:/.test(v));
      if (misplaced) { history.push({ call, result: 'rejected', detail: `비밀값 자리표시는 type 의 text 에만 쓸 수 있음(${checked.call.name}.${misplaced[0]})` }); continue; }
      // tap_at: 이번 턴의 그림에서 고른 점만. 누르기 직전에 다시 찍어 막는 규칙·끼어든 창·점 주변을 보고, 하나라도 어긋나거나 알 수 없으면 누르지 않는다
      let point: Point | undefined;
      let pointed: ReturnType<typeof nodeAt>;
      if (checked.call.name === 'tap_at') {
        // 다음 턴에는 그림을 싣는다(거부된 까닭을 보고 다시 고르게)
        const refuse = (detail: string, guard?: AgentTurn['guard']): void => { pictureAgain = true; history.push({ call: call!, result: 'rejected', ...(guard ? { guard } : {}), detail }); };
        if (!sentImage) { refuse('이번 턴에는 그림이 오지 않았다 — 다음 턴에 오는 그림을 보고 다시 고르라'); continue; }
        const p = { x: Number(input.x), y: Number(input.y) };
        if (p.x >= sentImage.width || p.y >= sentImage.height) { refuse(`그림 밖의 좌표(그림은 ${sentImage.width}×${sentImage.height})`); continue; }
        const at = sentImage.toDevice(p);
        let got: Picture;
        try { got = await picture(observed.root); } catch { return fail(`시간 한도 ${timeoutMs}ms 에 닿음`); }
        if ('blocked' in got) { refuse(`안전망: 누르기 직전의 화면을 확인할 수 없음(${BLOCK_TEXT[got.blocked]}). 실행하지 않았다`, 'covered'); continue; }
        const now = got.observed;
        if (detectIncident(now.root, incidentCtx())?.signature !== detectIncident(observed.root, incidentCtx())?.signature) { refuse('안전망: 실행 직전에 끼어든 창이 있음. 실행하지 않았다 — 다음 화면에서 다시 골라라', 'covered'); continue; }
        pointed = nodeAt(observed.root, at);
        point = at;
        if (pointed) {
          // 노드 안의 점: 노드가 옮겨 갔으면 점도 같이 옮긴다. 누르는 곳은 노드 가운데가 아니라 모델이 고른 점이다(목록 행 끝의 트리에 없는 아이콘)
          const where = relocate(describeTarget(observed.root, pointed.node.ref)!, now.root);
          const to = where.kind === 'same' || where.kind === 'moved' ? findRef(now.root, where.ref)?.rect : undefined;
          if (!to) { refuse('안전망: 그 자리의 노드가 사라졌거나 하나로 정해지지 않음. 실행하지 않았다', where.kind === 'ambiguous' ? 'ambiguous' : 'gone'); continue; }
          point = { x: at.x + to.x - pointed.node.rect!.x, y: at.y + to.y - pointed.node.rect!.y };
        }
        if (!sameAround(observed, at, now, point)) { refuse('안전망: 고른 자리의 화면이 그 사이 바뀌었거나 비교할 수 없음. 실행하지 않았다', 'covered'); continue; }
      }
      // 탐색의 발견: 모델이 쓴 요약·기대(가림 적용, 상한에서 자름) + 루프가 실행한 액션 요약(재현 단계) + 그 순간의 화면
      if (ex && checked.call.name === 'report_finding') {
        const summary = hide((input.summary ?? '').trim()).slice(0, FINDING_LIMITS.summary);
        const expected = hide((input.expected ?? '').trim()).slice(0, FINDING_LIMITS.expected);
        if (!summary || !expected) { history.push({ call, result: 'rejected', detail: 'report_finding: summary·expected 는 비어 있으면 안 됨' }); continue; }
        // 그 사이 앱이 죽었으면 이 발견의 근거로 붙인다(따로 남기면 같은 결함이 둘이 된다)
        const appCrash = input.kind === 'issue' ? await newCrash(ex) : undefined;
        const id = await addFinding(ex, { kind: input.kind as Finding['kind'], severity: input.severity as Finding['severity'], summary, expected, ...(appCrash ? { appCrash } : {}) }, screenOf(observed.root));
        history.push({ call, result: 'ok', detail: `발견 ${id} 기록함` });
        continue;
      }
      // enter_secret: 목표에 자리표시가 주어진 이름만 실제 값으로(type 의 자리표시와 같은 규칙). 값은 실행 문맥으로만 건넨다
      let ctx: ActionContext | undefined;
      if (checked.call.name === 'enter_secret') {
        const name = input.name ?? '';
        const revealed = secrets ? secrets.reveal(secretPlaceholder(name), goalSecrets) : { ok: false as const, error: `쓸 수 없는 비밀값: ${name} — 이 테스트에는 비밀값이 없음` };
        if (!revealed.ok) { history.push({ call, result: 'error', detail: hide(revealed.error) }); continue; }
        ctx = { secret: (n) => (n === name ? revealed.text : undefined) };
      }
      if (ex && checked.call.name === 'restart_app') await noteCrash(ex); // 다시 띄우면 무엇이 죽었는지 화면에서는 알 수 없다
      if (checked.call.name === 'restart_app') ctx = appPackage ? { app: appPackage } : {};
      let typed: string | undefined; // 비밀값을 치환했으면 그 글자(대상 재확인용)
      if (checked.call.name === 'type' && input.text !== undefined && /\{\{secret:/.test(input.text)) {
        // 목표에 주어진 이름만(같은 run 의 다른 테스트가 등록한 값, 화면에 심긴 자리표시로 값을 꺼내지 못하게), 입력 칸에만
        const revealed = secrets ? secrets.reveal(input.text, goalSecrets) : { ok: false as const, error: '이 테스트에는 비밀값이 없음' };
        if (!revealed.ok) { history.push({ call, result: 'rejected', detail: revealed.error }); continue; }
        const target = findRef(observed.root, input.ref ?? '');
        if (target && !(target.role === 'textbox' || target.states?.secure)) { history.push({ call, result: 'rejected', detail: `비밀값은 입력 칸(textbox)에만 넣을 수 있음: ${input.ref} 는 ${target.role}` }); continue; }
        input.text = revealed.text;
        typed = revealed.text;
      }
      // 액션 전 안전망: 모델이 본 화면에서 대상의 설명을 만들고, 실행 직전 화면에서 같은 대상을 다시 찾는다
      let retargeted: string | undefined;
      const target = input.ref !== undefined ? describeTarget(observed.root, input.ref) : undefined;
      // 모델이 본 화면에 없는 ref(지어냈거나 옛 화면의 것)는 실행하지 않는다: 엔진이 옛 관찰의 기억으로 엉뚱한 노드를 고를 수 있다
      if (input.ref !== undefined && !target) { history.push({ call, result: 'rejected', detail: `${hide(input.ref)} 는 지금 화면에 없는 ref — 지금 화면의 @ref 로 다시 골라라` }); continue; }
      // 방향이 반대인 버튼·확인하지 못한 done: 글자로 하는 짐작이라 같은 것을 다시 고르면 통과시킨다
      const doubt = ex ? undefined : checked.call.name === 'tap' && target ? (() => {
        const said = wordsOf(findRef(observed.root, target.ref)), wrong = oppositeOf(goal, said);
        return wrong && { key: `tap ${said}`, detail: `이 버튼은 '${wrong.button}' 이고 목표는 '${wrong.want}' 라 반대다. 실행하지 않았다 — 이미 목표 상태인지 화면에서 확인하고, 알 수 없으면 blocked 를 불러라` };
      })() : checked.call.name === 'done' && UNCONFIRMED.test(input.summary ?? '') ? { key: 'done', detail: '결과를 확인하지 못했으면 done 이 아니다 — 화면에서 확인할 방법을 찾고, 없으면 blocked 를 불러라' }
        // 목표가 누르는 것 자체일 수 있어 한 번만. 다시 누르면 되돌릴 수 없는 일이 두 번 일어날 수 있다
        : checked.call.name === 'done' && history.at(-1)?.call?.name === 'tap' && history.at(-1)!.result === 'ok' && noChangeInRow > 0 ? { key: 'done', detail: '방금 누른 것이 화면을 바꾸지 않았다. 탭의 ok 는 눌렀다는 뜻일 뿐 앱이 받았다는 뜻이 아니다 — 다시 누르지 말고, 화면에 결과의 근거가 있으면 그것을 summary 에 적어 done 을, 없으면 blocked 를 불러라(목표가 누르는 것 자체였으면 done)' } : undefined;
      if (doubt && !doubted.has(doubt.key)) { doubted.add(doubt.key); history.push({ call, result: 'rejected', detail: hide(doubt.detail) }); continue; }
      if (target) {
        // 이어서 부른 호출은 방금 관찰한 화면에서 대상을 찾았다: 모델이 생각하는 틈이 없어 다시 볼 것이 없다
        let fresh = observed;
        if (!queued) {
          try { fresh = await raceAbort(engine.observe(guardPixels ? { pixels: true } : undefined), aborter.signal); } catch (err) {
            if (aborter.signal.aborted) return fail(`시간 한도 ${timeoutMs}ms 에 닿음`);
            throw err;
          }
        }
        // 모델이 고른 뒤 실행 전에 끼어든 창(권한 요청·앱 오류): 그 창을 누르지 않게 실행하지 않고, 다음 턴의 관찰이 복구한다
        // 모델이 본 화면에 이미 있던 창(모델에게 알려 직접 다루게 한 것)은 끼어든 것이 아니다
        const intruder = detectIncident(fresh.root, incidentCtx());
        if (intruder && (intruder.recovery || intruder.kind === 'system-alert') && intruder.signature !== detectIncident(observed.root, incidentCtx())?.signature) { history.push({ call, result: 'rejected', detail: `실행 직전에 끼어든 창: ${hide(intruder.summary)}. 실행하지 않았다 — 다음 화면에서 다시 골라라` }); continue; }
        const where = relocate(target, fresh.root);
        const what = hide(`${target.ref} (${target.role}${target.label ? ` "${target.label}"` : ''})`);
        if (where.kind === 'gone' || where.kind === 'ambiguous') {
          const why = where.kind === 'gone' ? '사라짐' : `애매함 — 후보 ${where.candidates.slice(0, 5).join(', ')}`;
          history.push({ call, result: 'rejected', guard: where.kind, detail: `안전망: 실행 직전 화면에서 대상 ${what} 이 ${why}. 실행하지 않았다 — 지금 화면에서 다시 골라라` });
          continue;
        }
        const old = seen ?? { pixels: observed.pixels, rect: target.rect };
        if (guardPixels && old.pixels && fresh.pixels) {
          // 옛 자리의 옛 그림과 새 자리의 새 그림을 비교한다(옮겨 간 대상을 덮였다고 보지 않게)
          const area = findRef(fresh.root, where.ref)?.rect;
          const diff = area && old.rect ? regionDiff(old.pixels, fresh.pixels, old.rect, area) : undefined;
          if (diff !== undefined && diff > COVER_DIFF_THRESHOLD) {
            history.push({ call, result: 'rejected', guard: 'covered', detail: `안전망: 대상 ${what} 영역의 화면이 바뀜(트리에 없는 덮개·팝업일 수 있음). 실행하지 않았다 — 지금 화면에서 다시 골라라` });
            continue;
          }
        }
        // 비밀값을 넣는 대상은 실행 직전 화면에서도 입력 칸이어야 한다(옮겨 간 대상의 상태를 다시 본다)
        const now = findRef(fresh.root, where.ref);
        if (typed !== undefined && now && !(now.role === 'textbox' || now.states?.secure)) { history.push({ call, result: 'rejected', detail: `비밀값은 입력 칸(textbox)에만 넣을 수 있음: ${where.ref} 는 ${now.role}` }); continue; }
        if (where.kind === 'moved') { input.ref = where.ref; retargeted = where.ref; }
      }
      const callKey = callKeyOf(checked.call.name, input);
      ctx = { ...ctx, signal: aborter.signal, ...(point ? { point } : {}) };
      let outcome: void | string;
      watch.enter('performMs');
      try {
        try {
          outcome = await spec.run(engine, input, ctx);
        } catch (err) {
          // keyboard Incident: 입력 바로 뒤의 탭·스크롤이 실패하면 키보드가 가렸을 수 있다 — 내리고 같은 호출을 한 번 다시 한다
          // 근거가 있어야 한다: 엔진이 키보드가 떠 있다고 말하고(shown — 모르면 하지 않는다. 모바일의 dismiss 는 뒤로 버튼이라 키보드가 없으면 화면을 떠난다),
          // 대상이 비활성이 아니어야 한다(비활성 버튼은 키보드 탓이 아니다)
          const prev = history.at(-1);
          const keyboardSuspect = err instanceof EngineError && (err.code === 'not-found' || err.code === 'not-actionable') && (checked.call.name === 'tap' || checked.call.name === 'scroll')
            && prev?.result === 'ok' && prev.call?.name === 'type' && !findRef(observed.root, input.ref ?? '')?.states?.disabled
            && (attempts.get('keyboard') ?? 0) < INCIDENT_LIMIT.keyboard && engine.keyboard?.shown !== undefined && await engine.keyboard.shown();
          if (!keyboardSuspect) throw err;
          const action = await recover({ kind: 'dismiss-keyboard' });
          if (action === undefined) throw err;
          record('keyboard', action);
          // 키보드가 내려가면 화면이 다시 배치된다(adjustResize): 같은 대상을 다시 찾아 그 ref 로
          if (target) {
            const after = await raceAbort(engine.observe(), aborter.signal);
            const again = relocate(target, after.root);
            if (again.kind !== 'same' && again.kind !== 'moved') throw err;
            if (again.kind === 'moved') { input.ref = again.ref; retargeted = again.ref; }
          }
          outcome = await spec.run(engine, input, ctx);
        }
      } catch (err) {
        // 인프라 오류는 모델이 고칠 수 없다: 그 코드 그대로 던져 러너가 blocked 등으로 다루게 한다
        if (err instanceof EngineError && !CORRECTABLE.has(err.code)) throw err;
        const raw = err instanceof EngineError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
        history.push({ call, result: 'error', detail: scrubDetail(raw, input, hide), ...(retargeted ? { retargeted } : {}) });
        // action-failed Incident: 같은 호출이 연달아 실패하면 두 번째에 모델에게 알리고, 세 번째면 멈춘다(같은 실패를 되풀이하는 루프)
        executed.push(callKey);
        { const c = cycleCheck(); if (c) return c; }
        failedInRow = callKey === lastFailedCall ? failedInRow + 1 : 1;
        lastFailedCall = callKey;
        if (failedInRow > SAME_CALL_FAILS_NOTE) return fail(`Incident: 같은 호출(${hide(callKey)})이 세 번 연달아 실패 — 복구하지 못함`);
        if (failedInRow === SAME_CALL_FAILS_NOTE) { addNote(`Incident: 같은 호출(${hide(callKey)})이 두 번 연달아 실패 — 다른 대상이나 방법을 골라라`); record('action-failed', '모델에 알림', false); }
        continue;
      }
      lastFailedCall = undefined; failedInRow = 0;
      if (checked.call.name === 'restart_app') restartDiff.restarted();
      history.push({ call, result: 'ok', ...(outcome ? { detail: hide(outcome).slice(0, MAX_DETAIL) } : {}), ...(retargeted ? { retargeted } : {}) });
      executed.push(callKey);
      acted = true;
      { const c = cycleCheck(); if (c) return c; }
      if (ex && spec.terminal) {
        ex.endedBy = 'covered';
        ex.assessment = hide((checked.call.input.assessment ?? '').trim()).slice(0, EXPLORE_ASSESSMENT_MAX);
        return result({ ok: true });
      }
      // 탐색의 재현 단계: 실행한 액션의 요약(녹화 캐시와 같은 형식 — 입력 글자는 넣지 않는다)
      if (ex) {
        const node = checked.call.input.ref !== undefined ? findRef(observed.root, checked.call.input.ref) : undefined;
        const direction = checked.call.input.direction as 'up' | 'down' | undefined;
        // 스크롤 대상은 역할만: 이름 없는 목록의 라벨은 첫 자식 글자(맨 위에 우연히 있던 계정 이름 등)라 식별에 쓸모없고 발견을 따라 Console 까지 새어 나간다(실기기 설정 앱)
        const target = node ? (checked.call.name === 'scroll' ? { role: node.role } : cacheTargetOf(node)) : undefined;
        ex.executedSteps.push(hide(actionSummary({ tool: checked.call.name as CacheAction['tool'], ...(target ? { target } : {}), ...(checked.call.input.label !== undefined ? { text: checked.call.input.label } : {}), ...(direction ? { direction } : {}) }) + (point ? ` "${checked.call.input.what}"` : ''))); // 가림은 여기서 한 번: 재현 단계와 감사 기록(actions) 둘 다 쓴다
      }
      if (spec.terminal) {
        const from = opts.anchorsFrom ?? startRoot;
        const gone = recordable ? goneAnchors(from, observed.root, hide) : [];
        const recording: ActRecording | undefined = recordable ? { actions: recorded, end: { anchors: endAnchors(from, observed.root, hide), ...(gone.length ? { gone } : {}) }, ...(gap ? { gap } : {}) } : undefined;
        return result({ ok: true, ...(checked.call.input.summary ? { summary: checked.call.input.summary } : {}), ...(recording ? { recording } : {}), ...(!recording && notRecorded ? { notRecorded } : {}) });
      }
      // 좌표 탭: 노드 가운데를 눌렀으면 그 노드의 탭과 같다. 아니면 좌표를 저장하지 않고 여기서 녹화를 끊는다 — 재생은 앞까지 하고 이어받는다.
      // 트리에 효과가 안 보이는 것이 정상이라 헛동작으로 빼지 않는다(lastRecorded 를 두지 않는다)
      if (recordable && point) {
        const t = pointed?.centered && !targetLeaks(pointed.target, hide) ? pointed.target : undefined;
        recorded.push({ tool: 'tap', ...(t ? { target: t } : {}), summary: t ? actionSummary({ tool: 'tap', target: t }) : hide(`tap_at "${checked.call.input.what ?? ''}"`).slice(0, CACHE_LIMITS.summary) });
        if (!t && !gap) gap = { at: recorded.length - 1, reason: 'visual-target' };
        continue;
      }
      // 시스템 알림창을 치운 탭은 녹화하지 않는다: 재생 때는 그 창이 없다(떠 있으면 엔진이 거부해 에이전트가 이어받는다)
      if (recordable && !(checked.call.input.ref !== undefined && isInSystemAlert(observed.root, checked.call.input.ref))) {
        const name = checked.call.name as CacheAction['tool'];
        // 기술자는 모델이 본 화면의 그 노드에서(이름 없으면 자식 글자). 그 화면에서 정확히 하나로 정해지지 않으면 재생할 수 없으니 이 act 는 녹화하지 않는다
        const node = checked.call.input.ref !== undefined ? findRef(observed.root, checked.call.input.ref) : undefined;
        let t = node ? cacheTargetOf(node) : undefined;
        const matches = t && !targetLeaks(t, hide) ? exactMatches(t, observed.root) : [];
        if (t && node && matches.length > 1) t = narrowByNear(t, observed.root, node.ref, matches, goal, hide) ?? t; // 같은 모양이 여럿: 같은 행의 글자로
        const sought = name === 'scroll_to' ? (checked.call.input.label ?? '').trim() : undefined;
        if (sought !== undefined && hide(sought) !== sought) { recordable = false; notRecorded = 'leak'; }
        else if (t && (targetLeaks(t, hide) || exactMatches(t, observed.root).length !== 1)) { recordable = false; notRecorded = targetLeaks(t, hide) ? 'leak' : 'ambiguous-target'; }
        else {
          // 글자는 모델이 쓴 그대로(비밀값은 자리표시) — 값 일치로 다시 가려 혹시 값이 그대로 온 경우도 남기지 않는다
          // enter_secret 은 자리표시만 남긴다(값은 실행 문맥으로만 쓰였다)
          const text = name === 'type' ? (secrets ? secrets.redact(checked.call.input.text ?? '') : checked.call.input.text ?? '') : name === 'enter_secret' ? secretPlaceholder(checked.call.input.name ?? '') : sought;
          const direction = checked.call.input.direction as 'up' | 'down' | undefined;
          const a = { tool: name, ...(t ? { target: t } : {}), ...(text !== undefined ? { text } : {}), ...(direction ? { direction } : {}) };
          recorded.push({ ...a, summary: actionSummary(a) });
          lastRecorded = { turn: history.length - 1, index: recorded.length - 1 };
          // 이번 실행의 값이면 그 액션부터 gap(첫 gap 만). 이어 친 여러 칸은 조각마다 본 뒤 이어 붙여 다시 본다 — 한 자리씩 나눠 친 코드
          if (name === 'type') {
            const at = recorded.length - 1;
            const typed = text ?? '';
            if (typed.includes('{{secret:')) typedRun = undefined; // 자리표시: 재생 때 그 실행의 값으로 채운다
            else {
              typedRun = { start: typedRun?.start ?? at, pieces: (typedRun?.pieces ?? 0) + 1, joined: (typedRun?.joined ?? '') + typed };
              if (!gap) {
                const own = derivedReason(typed, goal, { shown: seenText, pixels: sentPicture });
                const joined = typedRun.pieces >= 2 ? derivedJoinReason(typedRun.joined, goal, seenText) : undefined;
                if (own) gap = { at, reason: own };
                else if (joined) gap = { at: typedRun.start, reason: joined };
              }
            }
          } else if (name !== 'tap') typedRun = undefined;
          // 찾는 글자도 그림에서 읽었을 수 있다(글만 본 act 의 녹화는 그대로)
          if (sought !== undefined && sentPicture && !gap) { const own = derivedReason(sought, goal, { pixels: true }); if (own) gap = { at: recorded.length - 1, reason: own }; }
        }
      }
    }
    return fail(`턴 한도 ${maxTurns} 안에 목표를 이루지 못함`);
  } catch (err) {
    recordProgress(err, { modelCalls, ...(usage ? { usage } : {}) });
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onStop);
  }
}
