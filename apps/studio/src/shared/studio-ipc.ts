// Studio IPC 계약(studio 01, ADR 0005): 렌더러 ↔ 메인(preload 채널)과 메인 ↔ 작업 프로세스(Node IPC) 메시지의 단일 정의.
// 모두 구조화 복제 가능한 평범한 데이터만. 작업 프로세스에서 온 메시지는 parseFromWorker 를 지나야 쓴다.
import type { AttemptResult, CacheAbout, CacheEntry, ChangeImpact, DevicePlatform, GraphPlatform, ImpactLevel, RecheckScenes, RunEvent, ScreenGraph, ScreenRecheck, SemanticNode } from '@sinclair/protocol';
import type { ActRecording } from '@sinclair/agent';
import type { RepoSummary } from '@sinclair/change-impact';
import type { Trace } from '@sinclair/runner';
import type { StudioSettings } from './settings.ts';
import type { UpdateStatus } from './update.ts';
import type { StudioCommand } from './commands.ts';

/** Console 이 남긴 열기 요청(control-plane /studio/open-requests) */
export interface OpenRequestView { id: string; deviceId: string; goal?: string; app?: string; from?: { cycleId?: string; testId?: string; targetId?: string }; createdAt: string }
import { EXPECT_MATCHERS, isExpectMatcher, parseLocatorQuery, type ExpectMatcher, type JudgeQuery } from './expect-judge.ts';

/** 렌더러 ↔ 메인 채널(ipcMain.handle / webContents.send) */
export const STUDIO_CHANNELS = {
  ping: 'studio:ping',
  workerStatus: 'studio:worker-status',
  workerStatusChanged: 'studio:worker-status-changed',
  request: 'studio:request',
  /** 작업 프로세스가 밀어 보내는 이벤트(세션 턴·끝) */
  event: 'studio:event',
  /** 앱 메뉴·단축키의 명령(메인 → 렌더러) */
  command: 'studio:command',
  /** 내보낸 테스트를 파일로(메인의 저장 대화상자 — 작업 프로세스를 거치지 않는다) */
  saveTestFile: 'studio:save-test-file',
  /** Studio 설정 읽기·쓰기(메인 프로세스, studio-console 03) */
  getSettings: 'studio:get-settings',
  setSettings: 'studio:set-settings',
  /** 기본 브라우저로 Console 열기(설정의 control-plane 아래 /console/ 만) */
  openConsole: 'studio:open-console',
  /** 메인 → 렌더러: sinclair://open?request=<id> 가 열렸다(studio-packaging 03) */
  openLink: 'studio:open-link',
  /** 자동 업데이트(studio-update 03): 상태 읽기·바뀜 푸시·확인·설치(사람이 누른다) */
  updateStatus: 'studio:update-status',
  updateStatusChanged: 'studio:update-status-changed',
  updateCheck: 'studio:update-check',
  updateInstall: 'studio:update-install',
  /** 테스트 탭(studio-2 03): 설정의 테스트 폴더 안 *.sinclair.ts 만(메인 프로세스, 경로 탈출 거부) */
  testsList: 'studio:tests-list',
  testsRead: 'studio:tests-read',
  testsWrite: 'studio:tests-write',
  testsCreate: 'studio:tests-create',
  testsRename: 'studio:tests-rename',
  /** Trace Viewer(studio-2 06): 트레이스 폴더 고르기(메인 대화상자 → 작업 프로세스가 읽는다) */
  traceOpenDir: 'studio:trace-open-dir',
  /** 지도 탭(studio-graph 02): 탐색 결과 폴더 고르기(메인 대화상자 → 작업 프로세스가 읽는다) */
  graphOpenDir: 'studio:graph-open-dir',
  /** 변경 영향 탭: 앱의 git 저장소 폴더 고르기(메인 대화상자 → 작업 프로세스가 읽어 본 뒤 메인이 기억한다) */
  impactOpenRepo: 'studio:impact-open-repo',
} as const;

/** 내보낸 코드 상한(파일 저장 요청 검사) */
export const MAX_EXPORT_BYTES = 1024 * 1024;

/** 렌더러가 작업 프로세스에 묻는 것(메인이 parseStudioRequest 로 거른 뒤 그대로 넘긴다). 닫힌 집합 */
export type StudioRequest =
  | { kind: 'connection' } | { kind: 'devices' } | { kind: 'foreground-app'; deviceId: string }
  // 기기 화면·조작(studio 03)
  | { kind: 'snapshot'; deviceId: string }
  | { kind: 'tap'; deviceId: string; x: number; y: number }
  | { kind: 'swipe'; deviceId: string; fromX: number; fromY: number; toX: number; toY: number; durationMs: number }
  | { kind: 'text'; deviceId: string; text: string }
  | { kind: 'key'; deviceId: string; key: StudioKey }
  | { kind: 'button'; deviceId: string; button: 'back' | 'home' }
  /** 웹 기기의 주소 칸(studio-web 01). http(s) 만 */
  | { kind: 'navigate'; deviceId: string; url: string }
  /** 실시간 화면(live-stream 03): 작업 프로세스 로컬 스트림 서버의 주소(토큰 포함) */
  | { kind: 'stream-open'; deviceId: string }
  // 에이전트 세션(studio 05)
  | { kind: 'agent-status' }
  | { kind: 'session-start'; deviceId: string; goal: string; /** 이 앱을 처음 상태로 다시 띄운 뒤 시작(studio 08) */ restartApp?: string; /** 비밀값 이름 → 값(agent-secrets 03). 작업 프로세스 메모리에만 */ secrets?: Record<string, string>; /** 화면 그래프의 한 화면까지 간 뒤 시작(studio-graph 06). restartApp 과 함께 주지 않는다 */ from?: SessionFromGraph; /** 앱 노트를 찾을 테스트 폴더 — 메인이 설정에서 넣는다 */ testsDir?: string; /** 지나간 화면을 이을 지도들의 폴더 — 메인이 넣는다 */ graphsDir?: string }
  | { kind: 'session-stop'; sessionId: string }
  | { kind: 'session-assert'; deviceId: string; statement: string }
  /** 요소 판정(studio 09): 고른 노드의 질의로 러너 expect 를 지금 화면에서(모델 없음) */
  | { kind: 'expect-check'; deviceId: string; query: JudgeQuery; matcher: ExpectMatcher; expected?: string }
  // 녹화를 control-plane 녹화 캐시에(studio 06)
  /** Cycle 로 실행(studio-console 04): 렌더러는 이름·코드·기기만. controlPlane·testsDir 는 메인이 설정에서 넣는다 */
  | { kind: 'run-cycle'; deviceId: string; deviceLabel: string; testName: string; code: string; controlPlane?: string; testsDir?: string }
  | { kind: 'cycle-status'; cycleId: string; controlPlane?: string }
  /** Console → Studio 열기 요청(studio-console 06): 연결된 기기들의 요청, 처리 표시 */
  | { kind: 'open-requests'; devices: string[]; controlPlane?: string }
  | { kind: 'open-ack'; id: string; controlPlane?: string }
  | { kind: 'save-recording'; controlPlane: string; testId: string; goal: string; app: string; recording: ActRecording }
  // Studio 실행(studio-2 04): 렌더러는 파일(테스트 폴더 기준 상대 경로)·테스트 이름·기기만. testsDir·controlPlane·traceDir 는 메인이 설정에서 넣는다
  | { kind: 'test-list'; file: string; testsDir?: string }
  | { kind: 'test-run-start'; deviceId: string; file: string; only?: string[]; stepMode?: boolean; pauseOnFailure?: boolean; testsDir?: string; controlPlane?: string; traceDir?: string }
  | { kind: 'test-run-resume'; runId: string; mode: 'continue' | 'step' }
  // Trace Viewer(studio-2 06): 렌더러는 실행 id 만. traceRoot 는 메인이, 임의 폴더(dir)는 메인의 폴더 선택 대화상자로만 넣는다
  | { kind: 'trace-load'; runId?: string; traceRoot?: string; dir?: string }
  | { kind: 'trace-file'; handle: string; attemptId: string; file: string }
  /** 스텝 하나의 그림만. 도는 중인 실행의 것도 읽는다 */
  | { kind: 'trace-shot'; runId: string; attemptId: string; step: number; traceRoot?: string }
  | { kind: 'test-run-stop'; runId: string }
  // 탐색·화면 그래프(studio-graph): graphsDir 는 메인이 userData 에서, 임의 폴더(dir)는 메인의 폴더 선택 대화상자로만 넣는다
  | { kind: 'explore-start'; deviceId: string; app: string; steps: number; avoid: string[]; /** 이 그래프(목록의 id)에 이어서 */ resume?: string; /** 그 그래프의 이 화면에서 안 눌러 본 것만 */ only?: string; graphsDir?: string }
  | { kind: 'explore-stop'; exploreId: string }
  | { kind: 'graph-list'; graphsDir?: string }
  | { kind: 'graph-load'; id?: string; graphsDir?: string; dir?: string }
  /** 고른 값만 다른 화면을 묶은 사본을 새로 만든다. 받은 것은 그대로 둔다 */
  | { kind: 'graph-group'; id: string; graphsDir?: string }
  | { kind: 'graph-shot'; handle: string; screen: string }
  /** 오류 하나(그래프의 problems 번째)의 기록 */
  | { kind: 'graph-log'; handle: string; problem: number }
  // 변경 영향(spec 0010): app 은 저장소를 기억하는 이름, graph 는 그래프 목록의 id. repoDir·graphsDir·testsDir·traceDir·controlPlane 은 메인이 넣는다
  | { kind: 'impact-repo'; app: string; /** 이때까지의 마지막 커밋도 찾는다(ISO 8601) */ since?: string; repoDir?: string }
  | { kind: 'impact-analyze'; app: string; graph: string; base: string; avoid: string[]; repoDir?: string; graphsDir?: string }
  | { kind: 'impact-run'; deviceId: string; graph: string; screens: string[]; avoid: string[]; graphsDir?: string; testsDir?: string; traceDir?: string; controlPlane?: string }
  // 녹화 편집(recording-edit 03): control-plane 주소는 메인이 설정에서 넣는다
  | { kind: 'recording-list'; app?: string; q?: string; controlPlane?: string }
  | { kind: 'recording-get'; key: string; controlPlane?: string }
  | { kind: 'recording-save'; key: string; entry: CacheEntry; by: string; reason: string; controlPlane?: string }
  | { kind: 'recording-delete'; key: string; controlPlane?: string }
  | { kind: 'recording-restore'; key: string; controlPlane?: string }
  | { kind: 'recording-replay'; deviceId: string; key: string; restartApp?: string; secrets?: Record<string, string>; controlPlane?: string };

/** 녹화 목록 한 줄(control-plane GET /cache 의 요약) */
export interface RecordingSummaryView { key: string; about?: CacheAbout; createdAt: string; updatedAt: string; recordedBy: CacheEntry['recordedBy']; actions: number; gap: boolean; edits: number; deleted: boolean; hasPrevious: boolean }
/** 이 기기에서 재생한 결과 */
export interface RecordingReplayView { outcome: 'replayed' | 'missed' | 'diverged'; executed: number; total: number; done: string[]; reason?: string }

/** 에이전트를 쓸 수 있는가(자격 증명·API 연결 — 과금 없는 점검). 못 쓰면 사유 */
export interface AgentStatus { ready: boolean; model?: string; reason?: string }
/** 세션 턴 하나(타임라인 한 줄). 모델이 쓴 입력 글자는 싣지 않는다 */
export interface TurnView { tool?: string; target?: string; /** 대상의 역할과 보이는 이름(사람 말로 쓴 단계). 입력칸은 이름·안내 글자만, 든 값은 싣지 않는다 */ role?: string; label?: string; result: 'ok' | 'rejected' | 'error'; detail?: string; guard?: 'gone' | 'ambiguous' | 'covered'; retargeted?: string;
  /** 그 턴에 모델이 본 화면에서 대상이 정확히 하나로 정해지는 locator 코드(결정적 내보내기) */
  locator?: string }
/** 세션이 끝났을 때 */
export interface SessionResult { ok: boolean; summary?: string; reason?: string; turns: number; modelCalls: number; inputTokens?: number; outputTokens?: number; recording?: ActRecording;
  /** act 시작 화면의 앱(녹화 캐시 키·전제) */
  startApp?: string;
  /** 앱을 처음 상태로 다시 띄운 뒤 시작했다(내보낸 테스트의 app.restart 와 같은 시작 화면) */
  freshStart?: boolean;
  /** 폰의 홈 화면에서 시작했다(내보낸 테스트는 app.home() 으로 시작한다) */
  startHome?: boolean;
  /** 화면 그래프의 화면까지 간 뒤 시작했다 */
  from?: SessionFrom;
  /** 지나간 화면을 이은 지도. 잇지 못했으면 까닭 */
  map?: SessionMapView | { failed: string };
  /** 에이전트가 blocked 로 멈춤(agent-secrets): 사유와 필요한 비밀값 이름 */
  blocked?: { reason: string; secret?: string } }
/** 화면 그래프의 화면에서 시작: 연 그래프의 손잡이와 화면 id, 가는 길에 누르지 않을 버튼 */
export interface SessionFromGraph { handle: string; screen: string; avoid?: string[] }
/** 그 화면까지 간 길. code 는 내보낸 테스트에 그대로 넣는 줄(await 없이) */
export interface SessionFrom { app: string; screen: string; title: string; code: string[] }
/** 세션이 지나간 화면을 이은 지도(그래프 목록의 id)와 더한 수. passed 는 지나간 화면 수, path 는 기록(history)에 더한 토막의 처음과 끝(세션이 간 순서) */
export interface SessionMapView { graph: string; isNew: boolean; passed: number; path: [from: number, to: number]; screens: number; moves: number; problems: number }
export type SessionEvent = { type: 'walk'; /** 가는 길의 몇 번째 조작(1부터) */ step: number; total: number; label: string } | { type: 'turn'; index: number; turn: TurnView } | { type: 'done'; result: SessionResult };
/** 작업 프로세스 → 메인 → 렌더러 푸시 */
/** 연 트레이스: 손잡이(파일을 하나씩 받을 때)·시도(시작 순)·건너뛴 깨진 시도 */
export interface TraceLoad { handle: string; attempts: Array<{ attemptId: string; trace: Trace }>; problems: string[] }
export type TraceFileView = { kind: 'png'; data: string } | { kind: 'tree'; root: SemanticNode };
/** Studio 실행의 테스트 하나 결과 */
export interface TestRunResultView { name: string; result: AttemptResult; attempts: number; durationMs: number; errorCode?: string; error?: string; /** 실패한 자리: 테스트 파일의 줄 */ line?: number; /** 변경 영향에서 돌린 것이면 그 화면의 판정. 화면 탓이 아닌 실패(기기, 기한)에는 없다 */ recheck?: ScreenRecheck; /** 그것을 화면으로 보일 것과 그림을 남긴 시도. 기기를 못 썼거나 돌지 않았으면 없다 */ scenes?: RecheckScenes & { attemptId: string } }
/** Studio 실행 이벤트: 러너 이벤트 그대로, 끝(결과·트레이스 폴더), 시작 뒤 오류 */
export type TestRunEvent =
  | { type: 'event'; event: RunEvent }
  /** 변경 영향에서 돌린 테스트의 시도 하나가 끝나고 판정했다(실행은 아직 돈다). 시도마다 꼭 한 번 온다: 판정할 것이 없으면 비어 있다 */
  | ({ type: 'judged'; name: string; attemptId: string } & Pick<TestRunResultView, 'recheck' | 'scenes'>)
  | { type: 'done'; tests: TestRunResultView[]; summary: Record<AttemptResult, number>; cancelled: boolean; /** 이 실행의 트레이스 폴더(<traceDir>/<runId>) */ traceDir?: string; warnings?: string[] }
  | { type: 'error'; message: string }
  /** 멈춤(studio-2 05): 한 스텝씩(step — 그 스텝 앞) 또는 실패에서(failure — 실패 직후, 시도를 끝내기 전). 기기는 그 순간 그대로 */
  | { type: 'paused'; reason: 'step' | 'failure'; at: { testId: string; attemptNo: number; stepIndex?: number; kind?: string; instruction?: string; error?: string; /** 실패한 자리: 테스트 파일의 줄 */ line?: number } }
  | { type: 'resumed' };
/** steps 는 이번에 누른 수, 나머지는 지도 전체. untried(안 해 본 조작)와 problems(만난 오류)는 0 이면 싣지 않는다 */
export interface ExploreCounts { steps: number; screens: number; moves: number; untried?: number; problems?: number }
/** 탐색(studio-graph 01): 로그 한 줄, 조작마다의 수, 고른 화면으로 가는 중(누를 것)·도착, 끝(다 돎·조작 수를 다 씀·중지·iOS 알림창에 막힘·고른 화면에 가지 못함), 오류(그때까지의 그래프가 남았는지) */
export type ExploreEvent =
  | { type: 'log'; line: string }
  | ({ type: 'progress' } & ExploreCounts)
  | { type: 'going'; at?: { step: number; total: number; label: string } }
  | { type: 'arrived' }
  | ({ type: 'done'; endedBy: 'done' | 'budget' | 'stopped' | 'system-alert' | 'unreached'; detail?: string } & ExploreCounts)
  | { type: 'error'; message: string; saved: boolean };
/** 탐색 한 번의 조작 수 상한(CLI graph-explore 와 같다) */
export const MAX_EXPLORE_STEPS = 2000;
/** 저장된 그래프 한 줄. id 는 폴더 이름 */
export interface GraphSummaryView { id: string; /** 내용에서 정해진 id: 화면별 테스트의 이름(@graph-…)이 이 지도로 만든 것인지 */ graphId: string; app: string; platform: GraphPlatform; screens: number; moves: number; steps: number; at: string;
  /** 이어서 할 수 있는 그래프면: 그 앱의 id, 안 해 본 조작 수와 그 가운데 지금 할 수 없던 수 */
  resume?: { appId: string; untried: number; outOfReach: number };
  /** 고른 값만 다른 화면을 묶으면 남는 화면 수. 묶을 것이 없으면 없다 */
  grouped?: number }
export interface GraphLoad { handle: string; graphId: string; graph: ScreenGraph }
/** 고른 앱 저장소의 모습 */
export interface ImpactRepoView extends RepoSummary { dir: string }
/** 확인할 화면, 많이 걸린 것부터. level 이 없으면 빌드 설정이 바뀌어 함께 보는 화면. noTest 는 테스트를 만들 수 없는 까닭 */
export interface ImpactView { graphId: string; graph: ScreenGraph; impact: ChangeImpact; check: Array<{ id: string; level?: ImpactLevel; noTest?: string }> }
export interface GraphShotView { type: 'image/png' | 'image/jpeg'; data: string }
export type StudioEvent = { kind: 'session'; sessionId: string; payload: SessionEvent } | { kind: 'test-run'; runId: string; payload: TestRunEvent } | { kind: 'explore'; exploreId: string; payload: ExploreEvent };
export interface JudgeView { pass: boolean; reason: string }
/** 세션의 판정 하나: 문장(agent.assert, 모델) 또는 요소(expect, 결정적) */
export type Judgment = (JudgeView & { kind?: 'assert'; statement: string }) | (JudgeView & { kind: 'expect'; query: JudgeQuery; matcher: ExpectMatcher; expected?: string });

/** 비밀값 이름(에이전트 SECRET_NAME 과 같은 규칙)·한 세션의 개수 상한 */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_SECRETS = 10;

/** 앱 id(Android 패키지 이름 형식) — 기기 셸로 가는 값이라 형식만 받는다 */
/** 웹 주소(웹 기기의 주소 칸·시작 URL): http(s) 만 — file:·javascript:·data: 는 렌더러가 보내도 받지 않는다 */
export const MAX_URL = 2000;
export function isWebUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_URL) return false;
  try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}
/** 세션 '처음부터' 의 앱: 앱 id(패키지·번들 id) 또는 웹 기기의 시작 URL */
export const isStartApp = (v: unknown): v is string => typeof v === 'string' && (APP_ID.test(v) || isWebUrl(v));
export const APP_ID = /^(?=.{3,255}$)[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

/** 화면 키보드 대신 보내는 키(작업 프로세스가 KEYCODE 로 바꾼다). 닫힌 집합 — 전원 등 기기 상태를 바꾸는 키는 없다 */
export const STUDIO_KEYS = ['enter', 'backspace', 'tab', 'escape', 'up', 'down', 'left', 'right'] as const;
export type StudioKey = (typeof STUDIO_KEYS)[number];

/** 기기 화면 한 장: 스크린샷(PNG base64)과 같은 순간의 트리(Inspector 가 쓴다) */
export interface StudioSnapshot { png: string; root: SemanticNode; capturedAt: string; /** 웹 기기: 지금 페이지 URL(주소 칸) */ location?: string }

/** Studio 의 웹 기기 id(studio-web): 작업 프로세스가 띄운 이 머신의 Chromium 하나. Fleet 의 브라우저 슬롯과는 다르다 */
export const WEB_DEVICE_ID = 'web';

/** 기기 연결 방식: 데몬의 디바이스 RPC 에 붙음 / 작업 프로세스가 직접 엶 / 없음(사유) */
export interface ConnectionInfo { mode: 'daemon' | 'own' | 'none'; detail: string }

/** 툴바에 보이는 기기(protocol DeviceInfo 에서 화면에 필요한 것만) */
export interface StudioDevice { id: string; /** 앱 id 는 플랫폼마다 다르다(번들 id·패키지) — 툴바가 플랫폼이 바뀌면 비운다 */ platform?: DevicePlatform; model: string; osVersion: string; state: string; stateDetail?: string; helper?: string; /** 데몬에서 Run 이 이 기기를 쓰는 중 */ inUse?: boolean }

/** 요청별 응답 타입 */
export interface StudioResponses { connection: ConnectionInfo; devices: StudioDevice[]; 'foreground-app': string | null; snapshot: StudioSnapshot; tap: null; swipe: null; text: null; key: null; button: null; navigate: null; 'stream-open': { url: string };
  'agent-status': AgentStatus; 'session-start': { sessionId: string }; 'session-stop': null; 'session-assert': JudgeView; 'expect-check': JudgeView; 'save-recording': { key: string }; 'run-cycle': { cycleId: string; consoleUrl: string; file: string }; 'cycle-status': { state: string; verdict: string; runState?: string }; 'open-requests': OpenRequestView[]; 'open-ack': null; 'test-list': Array<{ name: string; skip: boolean }>; 'test-run-start': { runId: string }; 'test-run-stop': null; 'test-run-resume': null; 'trace-load': TraceLoad; 'trace-file': TraceFileView; 'trace-shot': GraphShotView | null; 'explore-start': { exploreId: string }; 'explore-stop': null; 'graph-list': GraphSummaryView[]; 'graph-load': GraphLoad; 'graph-group': { id: string }; 'graph-shot': GraphShotView | null; 'graph-log': string | null; 'impact-repo': ImpactRepoView | null; 'impact-analyze': ImpactView; 'impact-run': { runId: string; /** 사람이 고쳐 써서 그대로 돌리는 화면들 */ kept: string[] };
  'recording-list': RecordingSummaryView[]; 'recording-get': { entry: CacheEntry; previous: CacheEntry | undefined; deleted?: true }; 'recording-save': CacheEntry; 'recording-delete': null; 'recording-restore': 'restored' | 'no-previous'; 'recording-replay': RecordingReplayView }

/** 작업 프로세스 상태: 띄우는 중 → 준비됨 → (죽으면) 종료됨 */
export interface WorkerStatus {
  state: 'starting' | 'ready' | 'exited';
  /** 작업 프로세스의 Node 버전(process.version) */
  node?: string;
  pid?: number;
  /** 종료 사유(띄우지 못함·비정상 종료) */
  error?: string;
}

/** 메인 → 작업 프로세스 */
export type ToWorker = { type: 'ping'; id: string; delayMs?: number } | { type: 'request'; id: string; request: StudioRequest };
/** 작업 프로세스 → 메인 */
export type FromWorker =
  | { type: 'ready'; node: string; pid: number }
  | { type: 'pong'; id: string; node: string; pid: number }
  | { type: 'response'; id: string; ok: true; value: unknown }
  | { type: 'response'; id: string; ok: false; error: string }
  | { type: 'event'; event: StudioEvent };

/** 실행 id(러너 runId — UUID) */
const isRunId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 화면 좌표: 0~20000 의 유한한 수 → 정수 */
const coord = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 20_000 ? Math.round(v) : undefined);
/** 누르지 않을 버튼 목록 */
const isAvoid = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 100 && v.every((a) => typeof a === 'string' && a.trim() !== '' && a.length <= 200);
/** 화면 그래프의 화면 수 상한(protocol SCREEN_GRAPH_LIMITS 와 같다) */
const MAX_SCREENS = 2000;
/** 저장소를 기억하는 앱의 이름 */
const isAppName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 400;
/** 커밋·브랜치·태그 이름. '-' 로 시작하는 것은 git 의 옵션이 된다 */
const isRevision = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200 && !v.startsWith('-') && !/\s/.test(v);
const MAX_TEXT = 500;
/** 목표·판정 문장 상한 */
const MAX_GOAL = 2_000;

export function parseFromWorker(v: unknown): FromWorker | undefined {
  if (!isRecord(v)) return undefined;
  if (v.type === 'ready' && typeof v.node === 'string' && typeof v.pid === 'number') return { type: 'ready', node: v.node, pid: v.pid };
  if (v.type === 'pong' && typeof v.id === 'string' && typeof v.node === 'string' && typeof v.pid === 'number') return { type: 'pong', id: v.id, node: v.node, pid: v.pid };
  if (v.type === 'response' && typeof v.id === 'string') {
    if (v.ok === true) return { type: 'response', id: v.id, ok: true, value: v.value };
    if (v.ok === false && typeof v.error === 'string') return { type: 'response', id: v.id, ok: false, error: v.error };
  }
  if (v.type === 'event' && isRecord(v.event) && v.event.kind === 'session' && typeof v.event.sessionId === 'string' && isRecord(v.event.payload)) return { type: 'event', event: v.event as unknown as StudioEvent };
  if (v.type === 'event' && isRecord(v.event) && v.event.kind === 'test-run' && typeof v.event.runId === 'string' && isRecord(v.event.payload) && typeof v.event.payload.type === 'string') return { type: 'event', event: v.event as unknown as StudioEvent };
  if (v.type === 'event' && isRecord(v.event) && v.event.kind === 'explore' && typeof v.event.exploreId === 'string' && isRecord(v.event.payload) && typeof v.event.payload.type === 'string') return { type: 'event', event: v.event as unknown as StudioEvent };
  return undefined;
}

/** 렌더러에서 온 요청 검사(렌더러는 믿지 않는다): 알려진 kind 와 맞는 필드만 */
export function parseStudioRequest(v: unknown): StudioRequest | undefined {
  if (!isRecord(v)) return undefined;
  if (v.kind === 'connection') return { kind: 'connection' };
  if (v.kind === 'devices') return { kind: 'devices' };
  if (v.kind === 'agent-status') return { kind: 'agent-status' };
  if (v.kind === 'open-requests') return Array.isArray(v.devices) && v.devices.length <= 20 && v.devices.every((d) => typeof d === 'string' && d.length > 0 && d.length <= 128) ? { kind: 'open-requests', devices: v.devices as string[] } : undefined;
  if (v.kind === 'open-ack') return typeof v.id === 'string' && /^[0-9a-f-]{8,64}$/.test(v.id) ? { kind: 'open-ack', id: v.id } : undefined;
  if (v.kind === 'cycle-status') return typeof v.cycleId === 'string' && /^[A-Za-z0-9._-]{1,120}$/.test(v.cycleId) ? { kind: 'cycle-status', cycleId: v.cycleId } : undefined;
  if (v.kind === 'run-cycle') {
    const ok = typeof v.deviceId === 'string' && v.deviceId && typeof v.deviceLabel === 'string' && v.deviceLabel.length <= 120
      && typeof v.testName === 'string' && v.testName.trim() && v.testName.length <= 120 && typeof v.code === 'string' && v.code.length > 0 && Buffer.byteLength(v.code) <= MAX_EXPORT_BYTES;
    return ok ? { kind: 'run-cycle', deviceId: v.deviceId as string, deviceLabel: v.deviceLabel as string, testName: v.testName as string, code: v.code as string } : undefined;
  }
  if (v.kind === 'save-recording') {
    // 녹화 항목은 작업 프로세스가 parseCacheEntry 로 다시 검사한다(여기선 모양만)
    if (typeof v.controlPlane !== 'string' || typeof v.testId !== 'string' || !v.testId || typeof v.goal !== 'string' || !v.goal || typeof v.app !== 'string' || !isRecord(v.recording) || !Array.isArray(v.recording.actions) || !isRecord(v.recording.end)) return undefined;
    return { kind: 'save-recording', controlPlane: v.controlPlane, testId: v.testId, goal: v.goal, app: v.app, recording: v.recording as never };
  }
  if (v.kind === 'session-stop') return typeof v.sessionId === 'string' && v.sessionId ? { kind: 'session-stop', sessionId: v.sessionId } : undefined;
  // 파일 경로 자체는 작업 프로세스가 테스트 폴더 안인지 다시 본다(resolveInside). 여기선 모양만
  const testFile = (f: unknown): f is string => typeof f === 'string' && f.length > 0 && f.length <= 300 && f.endsWith('.sinclair.ts');
  if (v.kind === 'test-list') return testFile(v.file) ? { kind: 'test-list', file: v.file } : undefined;
  if (v.kind === 'trace-load') return isRunId(v.runId) ? { kind: 'trace-load', runId: v.runId } : undefined;
  if (v.kind === 'trace-file') {
    const id = (x: unknown): x is string => typeof x === 'string' && /^[\w.-]{1,128}$/.test(x) && !x.startsWith('.');
    return id(v.handle) && id(v.attemptId) && id(v.file) ? { kind: 'trace-file', handle: v.handle, attemptId: v.attemptId, file: v.file } : undefined;
  }
  if (v.kind === 'trace-shot') return isRunId(v.runId) && isRunId(v.attemptId) && Number.isInteger(v.step) && (v.step as number) >= 0 && (v.step as number) < 1000 ? { kind: 'trace-shot', runId: v.runId, attemptId: v.attemptId, step: v.step as number } : undefined;
  if (v.kind === 'graph-list') return { kind: 'graph-list' };
  if (v.kind === 'graph-load') return isRunId(v.id) ? { kind: 'graph-load', id: v.id } : undefined;
  if (v.kind === 'graph-group') return isRunId(v.id) ? { kind: 'graph-group', id: v.id } : undefined;
  if (v.kind === 'graph-shot') return isRunId(v.handle) && isRunId(v.screen) ? { kind: 'graph-shot', handle: v.handle, screen: v.screen } : undefined;
  if (v.kind === 'graph-log') return isRunId(v.handle) && Number.isInteger(v.problem) && (v.problem as number) >= 0 ? { kind: 'graph-log', handle: v.handle, problem: v.problem as number } : undefined;
  if (v.kind === 'impact-repo') return isAppName(v.app) && (v.since === undefined || (typeof v.since === 'string' && v.since.length <= 40 && !Number.isNaN(Date.parse(v.since)))) ? { kind: 'impact-repo', app: v.app, ...(v.since ? { since: v.since as string } : {}) } : undefined;
  if (v.kind === 'impact-analyze') return isAppName(v.app) && isRunId(v.graph) && isRevision(v.base) && isAvoid(v.avoid) ? { kind: 'impact-analyze', app: v.app, graph: v.graph, base: v.base, avoid: v.avoid } : undefined;
  if (v.kind === 'impact-run') {
    const ok = typeof v.deviceId === 'string' && v.deviceId && isRunId(v.graph) && isAvoid(v.avoid) && Array.isArray(v.screens) && v.screens.length > 0 && v.screens.length <= MAX_SCREENS && v.screens.every(isRunId);
    return ok ? { kind: 'impact-run', deviceId: v.deviceId as string, graph: v.graph as string, screens: [...new Set(v.screens as string[])], avoid: v.avoid as string[] } : undefined;
  }
  if (v.kind === 'explore-stop') return isRunId(v.exploreId) ? { kind: 'explore-stop', exploreId: v.exploreId } : undefined;
  if (v.kind === 'explore-start') {
    // 앱은 꼭 있어야 한다: 없으면 지금 앞에 있는 아무 앱이나 누르고 다닌다
    const ok = typeof v.deviceId === 'string' && v.deviceId && isStartApp(v.app) && Number.isInteger(v.steps) && (v.steps as number) >= 1 && (v.steps as number) <= MAX_EXPLORE_STEPS
      && isAvoid(v.avoid) && (v.resume === undefined || isRunId(v.resume)) && (v.only === undefined || (isRunId(v.only) && v.resume !== undefined));
    return ok ? { kind: 'explore-start', deviceId: v.deviceId as string, app: v.app as string, steps: v.steps as number, avoid: v.avoid as string[], ...(v.resume ? { resume: v.resume as string } : {}), ...(v.only ? { only: v.only as string } : {}) } : undefined;
  }
  // 녹화 편집(recording-edit 03): 키는 64자 16진수, 항목 본문은 작업 프로세스가 parseCacheEntry 로 다시 검사한다
  const cacheKeyOk = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k);
  const shortText = (t: unknown, max: number): t is string => typeof t === 'string' && t.length <= max;
  if (v.kind === 'recording-list') return (v.app === undefined || shortText(v.app, 300)) && (v.q === undefined || shortText(v.q, 300)) ? { kind: 'recording-list', ...(v.app ? { app: v.app as string } : {}), ...(v.q ? { q: v.q as string } : {}) } : undefined;
  if (v.kind === 'recording-get' || v.kind === 'recording-delete' || v.kind === 'recording-restore') return cacheKeyOk(v.key) ? { kind: v.kind, key: v.key } : undefined;
  if (v.kind === 'recording-save') return cacheKeyOk(v.key) && isRecord(v.entry) && shortText(v.by, 100) && shortText(v.reason, 300) ? { kind: 'recording-save', key: v.key, entry: v.entry as unknown as CacheEntry, by: v.by, reason: v.reason } : undefined;
  if (v.kind === 'recording-replay') {
    if (typeof v.deviceId !== 'string' || !v.deviceId || !cacheKeyOk(v.key) || (v.restartApp !== undefined && !isStartApp(v.restartApp))) return undefined;
    let secrets: Record<string, string> | undefined;
    if (v.secrets !== undefined) {
      if (!isRecord(v.secrets)) return undefined;
      const entries = Object.entries(v.secrets);
      if (entries.length > MAX_SECRETS || entries.some(([k, val]) => !SECRET_NAME_RE.test(k) || typeof val !== 'string' || val.length < 4 || val.length > 200)) return undefined;
      secrets = Object.fromEntries(entries) as Record<string, string>;
    }
    return { kind: 'recording-replay', deviceId: v.deviceId, key: v.key, ...(v.restartApp !== undefined ? { restartApp: v.restartApp as string } : {}), ...(secrets ? { secrets } : {}) };
  }
  if (v.kind === 'test-run-resume') return isRunId(v.runId) && (v.mode === 'continue' || v.mode === 'step') ? { kind: 'test-run-resume', runId: v.runId, mode: v.mode } : undefined;
  if (v.kind === 'test-run-stop') return isRunId(v.runId) ? { kind: 'test-run-stop', runId: v.runId } : undefined;
  if (v.kind === 'test-run-start') {
    if (typeof v.deviceId !== 'string' || !v.deviceId || !testFile(v.file)) return undefined;
    if (v.only !== undefined && !(Array.isArray(v.only) && v.only.length <= 50 && v.only.every((n) => typeof n === 'string' && n.length > 0 && n.length <= 500))) return undefined;
    if ((v.stepMode !== undefined && typeof v.stepMode !== 'boolean') || (v.pauseOnFailure !== undefined && typeof v.pauseOnFailure !== 'boolean')) return undefined;
    return { kind: 'test-run-start', deviceId: v.deviceId, file: v.file, ...(v.only !== undefined ? { only: v.only as string[] } : {}), ...(v.stepMode ? { stepMode: true } : {}), ...(v.pauseOnFailure ? { pauseOnFailure: true } : {}) };
  }
  if (typeof v.deviceId !== 'string' || !v.deviceId) return undefined;
  const deviceId = v.deviceId;
  if (v.kind === 'foreground-app') return { kind: 'foreground-app', deviceId };
  if (v.kind === 'snapshot') return { kind: 'snapshot', deviceId };
  if (v.kind === 'tap') { const x = coord(v.x), y = coord(v.y); return x !== undefined && y !== undefined ? { kind: 'tap', deviceId, x, y } : undefined; }
  if (v.kind === 'swipe') {
    const [fromX, fromY, toX, toY] = [coord(v.fromX), coord(v.fromY), coord(v.toX), coord(v.toY)];
    const d = typeof v.durationMs === 'number' && v.durationMs >= 50 && v.durationMs <= 5_000 ? Math.round(v.durationMs) : undefined;
    return fromX !== undefined && fromY !== undefined && toX !== undefined && toY !== undefined && d !== undefined ? { kind: 'swipe', deviceId, fromX, fromY, toX, toY, durationMs: d } : undefined;
  }
  if (v.kind === 'text') return typeof v.text === 'string' && v.text.length > 0 && v.text.length <= MAX_TEXT ? { kind: 'text', deviceId, text: v.text } : undefined;
  if (v.kind === 'key') return (STUDIO_KEYS as readonly unknown[]).includes(v.key) ? { kind: 'key', deviceId, key: v.key as StudioKey } : undefined;
  if (v.kind === 'button') return v.button === 'back' || v.button === 'home' ? { kind: 'button', deviceId, button: v.button } : undefined;
  if (v.kind === 'navigate') return isWebUrl(v.url) ? { kind: 'navigate', deviceId, url: v.url } : undefined;
  if (v.kind === 'stream-open') return { kind: 'stream-open', deviceId };
  if (v.kind === 'session-start') {
    if (typeof v.goal !== 'string' || !v.goal.trim() || v.goal.length > MAX_GOAL) return undefined;
    if (v.restartApp !== undefined && !isStartApp(v.restartApp)) return undefined;
    let secrets: Record<string, string> | undefined;
    if (v.secrets !== undefined) {
      if (typeof v.secrets !== 'object' || v.secrets === null || Array.isArray(v.secrets)) return undefined;
      const entries = Object.entries(v.secrets as Record<string, unknown>);
      if (entries.length > MAX_SECRETS || entries.some(([k, val]) => !SECRET_NAME_RE.test(k) || typeof val !== 'string' || val.length < 4 || val.length > 200)) return undefined;
      secrets = Object.fromEntries(entries) as Record<string, string>;
    }
    let from: SessionFromGraph | undefined;
    if (v.from !== undefined) {
      if (!isRecord(v.from) || !isRunId(v.from.handle) || !isRunId(v.from.screen) || (v.from.avoid !== undefined && !isAvoid(v.from.avoid)) || v.restartApp !== undefined) return undefined;
      from = { handle: v.from.handle, screen: v.from.screen, ...(v.from.avoid ? { avoid: v.from.avoid } : {}) };
    }
    return { kind: 'session-start', deviceId, goal: v.goal, ...(from ? { from } : {}), ...(v.restartApp !== undefined ? { restartApp: v.restartApp as string } : {}), ...(secrets ? { secrets } : {}) };
  }
  if (v.kind === 'expect-check') {
    const query = parseLocatorQuery(v.query);
    if (!query || !isExpectMatcher(v.matcher)) return undefined;
    const needs = EXPECT_MATCHERS[v.matcher].needsValue;
    if (needs !== (v.expected !== undefined)) return undefined;
    if (needs && (typeof v.expected !== 'string' || v.expected.length > MAX_TEXT)) return undefined;
    return { kind: 'expect-check', deviceId, query, matcher: v.matcher, ...(needs ? { expected: v.expected as string } : {}) };
  }
  if (v.kind === 'session-assert') return typeof v.statement === 'string' && v.statement.trim() && v.statement.length <= MAX_GOAL ? { kind: 'session-assert', deviceId, statement: v.statement } : undefined;
  return undefined;
}

/** preload 가 렌더러에 window.sinclair 로 노출하는 API */
export interface StudioApi {
  /** Studio 설정(control-plane 주소·테스트 폴더) */
  /** Cycle 로 실행(studio-console 04)·상태·Console 열기(설정의 control-plane 아래 /console/ 만) */
  runAsCycle(input: { deviceId: string; deviceLabel: string; testName: string; code: string }): Promise<{ cycleId: string; consoleUrl: string; file: string }>;
  cycleStatus(cycleId: string): Promise<{ state: string; verdict: string; runState?: string }>;
  openConsole(url: string): Promise<void>;
  /** Console → Studio 열기 요청(studio-console 06) */
  openRequests(devices: string[]): Promise<OpenRequestView[]>;
  openAck(id: string): Promise<void>;
  /** sinclair://open 링크가 열릴 때마다(요청 id). 선택 — 없으면 폴링만. 돌려준 함수로 구독 해제(studio-packaging 03) */
  onOpenLink?(cb: (requestId: string) => void): () => void;
  /** 앱 메뉴·단축키의 명령. 선택 — 없으면 버튼으로만 */
  onCommand?(cb: (c: StudioCommand) => void): () => void;
  getSettings(): Promise<StudioSettings>;
  /** Studio 실행(studio-2 04): 지금 기기에서 테스트 파일(또는 그 안의 테스트들)을 돌린다. 진행·끝은 onEvent 의 test-run. 선택 — 없으면 실행 버튼이 없다 */
  testRun?: {
    list(file: string): Promise<Array<{ name: string; skip: boolean }>>;
    start(input: { deviceId: string; file: string; only?: string[]; stepMode?: boolean; pauseOnFailure?: boolean }): Promise<{ runId: string }>;
    stop(runId: string): Promise<void>;
    /** 멈춘 실행을 계속(continue)하거나 한 스텝만(step) */
    resume(runId: string, mode: 'continue' | 'step'): Promise<void>;
  };
  /** Trace Viewer(studio-2 06): Studio 실행의 트레이스(runId) 또는 고른 폴더. 선택 — 없으면 트레이스 탭이 없다 */
  trace?: {
    load(runId: string): Promise<TraceLoad>;
    /** 폴더 고르기 대화상자(취소하면 null) */
    openDir(): Promise<TraceLoad | null>;
    file(handle: string, attemptId: string, file: string): Promise<TraceFileView>;
    /** 실행이 스텝 뒤에 남긴 그림. 도는 중에도 읽는다. 남긴 것이 없으면 null */
    shot(runId: string, attemptId: string, step: number): Promise<GraphShotView | null>;
  };
  /** 화면 탐색과 지도(studio-graph). 진행·끝은 onEvent 의 explore. 선택 — 없으면 지도 탭에는 세션만 있다 */
  graphs?: {
    explore(input: { deviceId: string; app: string; steps: number; avoid: string[]; resume?: string; only?: string }): Promise<{ exploreId: string }>;
    stop(exploreId: string): Promise<void>;
    list(): Promise<GraphSummaryView[]>;
    load(id: string): Promise<GraphLoad>;
    /** 고른 값만 다른 화면을 묶은 사본을 만들고 그 id 를 준다 */
    group(id: string): Promise<{ id: string }>;
    /** 폴더 고르기 대화상자(취소하면 null) */
    openDir(): Promise<GraphLoad | null>;
    shot(handle: string, screen: string): Promise<GraphShotView | null>;
    log(handle: string, problem: number): Promise<string | null>;
  };
  /** 변경 영향 탭(spec 0010): 바뀐 코드로 확인할 화면. app 은 저장소를 기억하는 이름. 선택 — 없으면 변경 영향 탭이 없다 */
  impact?: {
    /** 그 앱에 골라 둔 저장소. 아직 고르지 않았으면 null */
    repo(app: string, since?: string): Promise<ImpactRepoView | null>;
    /** 폴더 고르기 대화상자(취소하면 null) */
    chooseRepo(app: string, since?: string): Promise<ImpactRepoView | null>;
    analyze(input: { app: string; graph: string; base: string; avoid: string[] }): Promise<ImpactView>;
    /** 고른 화면의 테스트만 만들어 돌린다. 진행·끝은 onEvent 의 test-run, 중지는 testRun.stop */
    run(input: { deviceId: string; graph: string; screens: string[]; avoid: string[] }): Promise<{ runId: string; kept: string[] }>;
  };
  /** 테스트 탭(studio-2 03): 테스트 폴더 기준 상대 경로('/' 구분). 선택 — 없으면 테스트 탭이 없다 */
  tests?: {
    list(): Promise<{ dir: string; files: string[] }>;
    read(file: string): Promise<string>;
    write(file: string, content: string): Promise<void>;
    create(file: string, content: string): Promise<void>;
    rename(from: string, to: string): Promise<void>;
  };
  /** 자동 업데이트(studio-update 03). 선택 — 없으면 툴바에 업데이트 표시가 없다 */
  getUpdateStatus?(): Promise<UpdateStatus>;
  onUpdateStatus?(cb: (s: UpdateStatus) => void): () => void;
  checkUpdate?(): Promise<UpdateStatus>;
  /** 받아 검사한 뒤 Studio 를 끝내고 새 버전으로 다시 띄운다 */
  installUpdate?(): Promise<UpdateStatus>;
  setSettings(s: StudioSettings): Promise<StudioSettings>;
  getWorkerStatus(): Promise<WorkerStatus>;
  /** 상태가 바뀔 때마다. 돌려준 함수로 구독 해제 */
  onWorkerStatus(cb: (s: WorkerStatus) => void): () => void;
  ping(): Promise<{ roundTripMs: number; node: string }>;
  connection(): Promise<ConnectionInfo>;
  listDevices(): Promise<StudioDevice[]>;
  /** 기기의 지금 화면을 차지한 앱(화면 트리의 리소스 id 패키지). 모르면 null */
  foregroundApp(deviceId: string): Promise<string | null>;
  snapshot(deviceId: string): Promise<StudioSnapshot>;
  tap(deviceId: string, x: number, y: number): Promise<void>;
  swipe(deviceId: string, from: { x: number; y: number }, to: { x: number; y: number }, durationMs: number): Promise<void>;
  text(deviceId: string, text: string): Promise<void>;
  key(deviceId: string, key: StudioKey): Promise<void>;
  button(deviceId: string, button: 'back' | 'home'): Promise<void>;
  /** 웹 기기의 주소 이동(studio-web) */
  navigate(deviceId: string, url: string): Promise<void>;
  /** 실시간 화면 주소(live-stream 03). 없으면 스냅샷만 */
  liveUrl?(deviceId: string): Promise<string>;
  /** 녹화 편집(recording-edit): 설정의 control-plane 녹화 라이브러리 */
  recordings?: {
    list(filter: { app?: string; q?: string }): Promise<RecordingSummaryView[]>;
    get(key: string): Promise<{ entry: CacheEntry; previous: CacheEntry | undefined; deleted?: true }>;
    save(key: string, entry: CacheEntry, by: string, reason: string): Promise<CacheEntry>;
    remove(key: string): Promise<void>;
    restore(key: string): Promise<'restored' | 'no-previous'>;
    replay(deviceId: string, key: string, opts?: { restartApp?: string; secrets?: Record<string, string> }): Promise<RecordingReplayView>;
  };
  agentStatus(): Promise<AgentStatus>;
  startSession(deviceId: string, goal: string, opts?: { restartApp?: string; secrets?: Record<string, string>; from?: SessionFromGraph }): Promise<{ sessionId: string }>;
  stopSession(sessionId: string): Promise<void>;
  /** 지금 화면에 대한 판정(agent.assert) */
  assertNow(deviceId: string, statement: string): Promise<JudgeView>;
  /** 요소 판정(studio 09) */
  expectCheck(deviceId: string, query: JudgeQuery, matcher: ExpectMatcher, expected?: string): Promise<JudgeView>;
  /** 작업 프로세스 이벤트 구독. 돌려준 함수로 해제 */
  onEvent(cb: (e: StudioEvent) => void): () => void;
  /** 세션 녹화를 control-plane 녹화 캐시에 */
  saveRecording(input: { controlPlane: string; testId: string; goal: string; app: string; recording: NonNullable<SessionResult['recording']> }): Promise<{ key: string }>;
  /** 내보낸 테스트 코드를 파일로(저장 대화상자). 저장한 경로, 취소면 null */
  saveTestFile(suggestedName: string, content: string): Promise<string | null>;
}
