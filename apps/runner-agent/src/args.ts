// `sinclair-agent run` 인자: 플래그 > 환경변수(SINCLAIR_AGENT_*) > 기본값. 옵션 표 하나가 파서·도움말·환경변수 이름을 만든다.
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { CACHE_MODES, SCREENSHOT_WRITES, type CacheMode, type ScreenshotWrite } from '@sinclair/runner';
import { TRACE_MODES, type TraceMode } from '@sinclair/protocol';

export interface RunArgs {
  /** control-plane 주소, 예: http://127.0.0.1:4780 */
  controlPlane: string;
  cycle: string;
  target: string;
  /** `*.sinclair.ts` 를 모을 디렉터리 */
  tests: string;
  engine: 'fake' | 'mobile' | 'web';
  /** 지정하면 새로 발급하지 않고 이 Run 으로 보고한다 */
  run?: string;
  /** mobile 엔진의 기기 시리얼. 없으면 꽂힌 첫 기기 */
  device?: string;
  /** mobile 엔진이 session.open 에서 띄울 앱(Android 기기) */
  app?: string;
  /** iOS 기기의 세션 앱(번들 id). Android 앱 id 를 iOS 기기에 쓰지 않는다(ios-backend 05) */
  iosApp?: string;
  /** 켜져 있는 iOS 시뮬레이터도 이 노드의 기기로(기본 off). --device 로 시뮬레이터를 직접 고르면 off 여도 그것만 쓴다 */
  iosSimulators?: 'on' | 'off';
  /** 웹 슬롯의 시작 URL(spec 0004). --engine web 이면 --app 이 시작 URL 이라 없어도 된다 — 모바일 데몬에 브라우저 슬롯을 더할 때 쓴다 */
  webApp?: string;
  /** 웹 화면의 모습: desktop(기본)·mobile, 크기를 정하려면 <가로>x<세로>·mobile:<가로>x<세로> (parseWebView) */
  webView?: string;
  /** 실패 스냅샷 디렉터리. 없으면 스풀 옆 artifacts/(올린 뒤 지운다) */
  artifacts?: string;
  /** 실패 스냅샷을 control-plane 에 올리는가: on(기본) | off */
  uploadArtifacts?: 'on' | 'off';
  /** locator 액션 기한(ms). 없으면 러너 기본 10초 */
  timeoutMs?: number;
  /** failed 테스트 재시도 횟수(0~5). 데몬은 Cycle 의 suite.retries 가 있으면 그것을 우선한다 */
  retries?: number;
  /** 테스트 시도 하나의 전체 기한 ms(없으면 러너 기본 10분, 0 이면 끔) */
  testTimeoutMs?: number;
  /** 앱 노트 폴더(없으면 테스트 폴더의 app-notes/) */
  appNotes?: string;
  /** 돌지 않을 테스트 태그(spec 0003). 데몬은 Cycle 의 suite.excludeTags 를 쓴다 */
  excludeTags?: string[];
  /** 데몬 전용(CLI 옵션 아님): 대체 Run 이 건너뛸, 앞 Run 에서 결과가 확정된 testId(클레임의 skipTests) */
  skipTests?: string[];
  /** 이 노드의 식별자(run.started.agentId). 기본 호스트명 */
  agent?: string;
  /** 스풀 디렉터리(이벤트를 먼저 쓰는 곳). 기본 OS 데이터 디렉터리/sinclair/spool */
  spool: string;
  /** mobile: 헬퍼 APK 파일. 없으면 env → 번들 → 리포 빌드 → 릴리스 다운로드 순으로 찾는다 */
  helperApk?: string;
  /** 헬퍼 APK 다운로드 캐시. 기본 OS 데이터 디렉터리/sinclair/cache/helper */
  helperCache: string;
  /** toHaveScreenshot 의 기준 그림을 쓸지(spec 0006). run 명령만 정하고, 없으면(데몬) none */
  screenshots?: ScreenshotWrite;
  /** 녹화 캐시 모드(control-plane 공유 저장). 없으면 read-write */
  cache?: CacheMode;
  /** 트레이스(console-trace 02): 스텝마다 뒤 화면·트리·act 턴. 기본 on-failure(실패한 시도만 올린다). 데몬은 Cycle 의 suite.trace 가 우선 */
  trace?: TraceMode;
}

/** OS 데이터 디렉터리/sinclair/cache/helper */
export const defaultHelperCacheDir = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string => path.join(defaultDataDir(env, platform), 'cache', 'helper');

/** OS 관례의 사용자 데이터 디렉터리 아래 sinclair/ (control-plane 의 defaultDataDir 와 같은 규칙; apps 끼리 import 하지 않아 따로 둔다) */
export function defaultDataDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string {
  const home = env.HOME ?? env.USERPROFILE ?? '.';
  const data = platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32' ? (env.APPDATA ?? path.join(home, 'AppData', 'Roaming'))
    : (env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'));
  return path.join(data, 'sinclair');
}
export const defaultSpoolDir = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string => path.join(defaultDataDir(env, platform), 'spool');

export class AgentConfigError extends Error {}

/** --web-view 의 값 → 엔진 옵션. mobile 은 휴대폰 흉내(터치·휴대폰 사용자 에이전트), 크기만 주면 창 크기만 바꾼 데스크톱이다 */
export function parseWebView(text: string | undefined): { mobile?: true; viewport?: { width: number; height: number } } {
  const m = /^(?:(desktop|mobile)(?::(?=\d)|$))?(?:(\d{2,4})x(\d{2,4}))?$/.exec(text ?? 'desktop');
  if (!m || !text && text !== undefined) throw new AgentConfigError(`--web-view 는 desktop, mobile, <가로>x<세로>, mobile:<가로>x<세로> 중 하나여야 함: ${text}`);
  return { ...(m[1] === 'mobile' ? { mobile: true as const } : {}), ...(m[2] ? { viewport: { width: Number(m[2]), height: Number(m[3]) } } : {}) };
}

/** --engine web 데몬의 기본 브라우저 슬롯 수(동시 브라우저)와 상한 */
export const DEFAULT_WEB_SLOTS = 2;
export const MAX_WEB_SLOTS = 8;

const ENGINES = ['fake', 'mobile', 'web'] as const;

export interface OptionSpec { readonly name: string; readonly key: string; readonly env: string; readonly required: boolean; readonly help: string }

/** 옵션 표로 parseArgs 를 돌리고 플래그 > 환경변수 순으로 값을 모은다. 빈 문자열은 미설정. 필수 누락·모르는 옵션은 AgentConfigError */
export function parseWithTable(options: readonly OptionSpec[], argv: string[], env: NodeJS.ProcessEnv): { help: true; values?: undefined } | { help?: undefined; values: Record<string, string> } {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: argv, strict: true, allowPositionals: false,
      options: { ...Object.fromEntries(options.map((o) => [o.name, { type: 'string' as const }])), help: { type: 'boolean' as const, short: 'h' } },
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const quoted = msg.match(/'(--?[^']+)'/)?.[1];
    if (/Unknown option/.test(msg)) throw new AgentConfigError(`모르는 옵션: ${quoted ?? msg}`);
    if (/argument missing/.test(msg)) throw new AgentConfigError(`${quoted ?? '옵션'} 에 값이 필요함`);
    throw new AgentConfigError(msg);
  }
  if (values.help) return { help: true };
  const out: Record<string, string> = {};
  for (const o of options) {
    const v = values[o.name];
    const picked = (typeof v === 'string' ? v : env[o.env]) || undefined;
    if (picked === undefined) { if (o.required) throw new AgentConfigError(`--${o.name} 이 필요함 [${o.env}]`); continue; }
    out[o.key] = picked;
  }
  return { values: out };
}

export const helpTable = (options: readonly OptionSpec[]): string => options.map((o) => `  --${o.name.padEnd(14)} <값>  ${o.required ? '(필수) ' : ''}${o.help} [${o.env}]`).join('\n');

const positiveInt = (name: string, text: string | undefined, min = 0, max = Infinity): number | undefined => {
  if (text === undefined) return undefined;
  if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) throw new AgentConfigError(`--${name} 은 ${min} 이상${Number.isFinite(max) ? ` ${max} 이하` : ''}의 정수여야 함: ${text}`);
  return Number(text);
};
/** setTimeout 이 잴 수 있는 최대 ms(러너 MAX_TIMER_MS 와 같은 값) */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** 러너 MAX_RETRIES 와 같은 값(test/args.test.ts 가 세 패키지의 상수를 함께 읽어 확인한다) */
export const MAX_RETRIES = 5;

export const RUN_OPTIONS = [
  { name: 'control-plane', key: 'controlPlane', env: 'SINCLAIR_AGENT_CONTROL_PLANE', required: true, help: 'control-plane 주소 (예: http://127.0.0.1:4780)' },
  { name: 'cycle', key: 'cycle', env: 'SINCLAIR_AGENT_CYCLE', required: true, help: 'Cycle id' },
  { name: 'target', key: 'target', env: 'SINCLAIR_AGENT_TARGET', required: true, help: '타깃 id (Cycle 의 targets 중 하나)' },
  { name: 'tests', key: 'tests', env: 'SINCLAIR_AGENT_TESTS', required: true, help: '테스트 디렉터리 (*.sinclair.ts, 이름순)' },
  { name: 'engine', key: 'engine', env: 'SINCLAIR_AGENT_ENGINE', required: false, help: 'fake|mobile|web (기본 mobile). web 은 Chromium(설치된 Chrome → SINCLAIR_WEB_BROWSER → Playwright Chromium)' },
  { name: 'run', key: 'run', env: 'SINCLAIR_AGENT_RUN', required: false, help: '이미 등록된 Run id (없으면 발급)' },
  { name: 'device', key: 'device', env: 'SINCLAIR_AGENT_DEVICE', required: false, help: 'mobile: 기기 시리얼 (없으면 첫 기기)' },
  { name: 'app', key: 'app', env: 'SINCLAIR_AGENT_APP', required: false, help: 'mobile: session.open 이 띄울 앱 id (Android 기기). web: 시작 URL' },
  { name: 'web-app', key: 'webApp', env: 'SINCLAIR_AGENT_WEB_APP', required: false, help: '브라우저 슬롯의 시작 URL (mobile 데몬에 --web-slots 를 줄 때. --engine web 은 --app)' },
  { name: 'ios-app', key: 'iosApp', env: 'SINCLAIR_AGENT_IOS_APP', required: false, help: 'mobile: iOS 기기의 session.open 앱 번들 id (없으면 iOS 기기는 세션 앱 없음 — 테스트가 app.restart(번들 id) 로 연다)' },
  { name: 'web-view', key: 'webView', env: 'SINCLAIR_AGENT_WEB_VIEW', required: false, help: 'web: 화면의 모습 desktop(기본, 1280x800)|mobile(390x844, 터치·휴대폰 사용자 에이전트)|<가로>x<세로>|mobile:<가로>x<세로>' },
  { name: 'ios-simulators', key: 'iosSimulators', env: 'SINCLAIR_AGENT_IOS_SIMULATORS', required: false, help: 'mobile: on|off(기본) — 켜져 있는 iOS 시뮬레이터도 기기로 쓴다(macOS, ios-runner/build.sh --simulator 빌드). 실기기로 확인할 Run 을 시뮬레이터가 받지 않게 기본은 off. --device 로 시뮬레이터 UDID 를 주면 off 여도 그것을 쓴다' },
  { name: 'artifacts', key: 'artifacts', env: 'SINCLAIR_AGENT_ARTIFACTS', required: false, help: '실패 스냅샷 디렉터리 (기본 스풀 옆 artifacts/ — 올린 뒤 지운다)' },
  { name: 'upload-artifacts', key: 'uploadArtifacts', env: 'SINCLAIR_AGENT_UPLOAD_ARTIFACTS', required: false, help: 'on(기본)|off — 실패 스냅샷(스크린샷·화면 트리)을 control-plane 에 올린다. 스크린샷은 화면 그대로라 개인정보가 보일 수 있다' },
  { name: 'timeout', key: 'timeoutMs', env: 'SINCLAIR_AGENT_TIMEOUT', required: false, help: 'locator 액션 기한 ms (기본 10000)' },
  { name: 'retries', key: 'retries', env: 'SINCLAIR_AGENT_RETRIES', required: false, help: 'failed 테스트 재시도 횟수 0~5 (기본 0). daemon 은 Cycle 의 suite.retries 가 있으면 그것을 우선' },
  { name: 'test-timeout', key: 'testTimeoutMs', env: 'SINCLAIR_AGENT_TEST_TIMEOUT', required: false, help: '테스트 시도 하나의 전체 기한 ms (기본 600000, 0 이면 끔). 넘기면 failed(test-timeout)로 끝내고 다음 테스트로 간다' },
  { name: 'app-notes', key: 'appNotes', env: 'SINCLAIR_AGENT_APP_NOTES', required: false, help: '앱 노트 폴더 (기본 테스트 폴더의 app-notes/). <앱 id 또는 웹 호스트>.md 를 agent.act·탐색에 참고로 싣는다(4000자까지). 비밀값은 적지 않는다' },
  { name: 'exclude-tags', key: 'excludeTags', env: 'SINCLAIR_AGENT_EXCLUDE_TAGS', required: false, help: '돌지 않을 테스트 태그(제목의 @태그), 쉼표 구분 — 예: bugbash. daemon 은 Cycle 의 suite.excludeTags 를 쓴다' },
  { name: 'cache', key: 'cache', env: 'SINCLAIR_AGENT_CACHE', required: false, help: '녹화 캐시 off|read-only|read-write|strict (기본 read-write). agent.act 를 control-plane 에 녹화해 두고 다음부터 모델 없이 재생, 어긋나면 에이전트가 이어받음. strict 는 녹화와 다르면 실패' },
  { name: 'trace', key: 'trace', env: 'SINCLAIR_AGENT_TRACE', required: false, help: 'off|on-failure|on (기본 on-failure) — 스텝마다 뒤 화면·트리·act 턴을 남겨 control-plane 에 올린다(Console 케이스 상세의 트레이스). on-failure 는 실패한 시도만 올리지만 화면은 스텝마다 잡는다(실기 스텝당 약 1~2초). daemon 은 Cycle 의 suite.trace 가 우선' },
  { name: 'update-screenshots', key: 'screenshots', env: 'SINCLAIR_AGENT_UPDATE_SCREENSHOTS', required: false, help: 'none|missing|all — toHaveScreenshot 의 기준 그림(테스트 파일 옆 <파일>-screenshots/). missing(기본)은 없는 것만 만들고 그 테스트를 실패로 끝낸다(보고 커밋한 뒤 다시), all 은 달라진 것도 바꾼다, none 은 쓰지 않는다(CI 환경변수가 있으면 기본). daemon 은 늘 none' },
  { name: 'agent', key: 'agent', env: 'SINCLAIR_AGENT_ID', required: false, help: '이 노드의 id (기본 호스트명; 한 머신에 에이전트를 여럿 띄우면 서로 다르게 줘야 lease 가 구분된다). run.started.agentId' },
  { name: 'spool', key: 'spool', env: 'SINCLAIR_AGENT_SPOOL', required: false, help: '스풀 디렉터리 (기본 OS 데이터 디렉터리/sinclair/spool). 서버가 없어도 이벤트가 여기 남는다' },
  { name: 'helper-apk', key: 'helperApk', env: 'SINCLAIR_AGENT_HELPER_APK', required: false, help: 'mobile: 헬퍼 APK 파일. 없으면 번들 → 리포 빌드 → SINCLAIR_AGENT_HELPER_URL 다운로드(sha256 검증) 순' },
  { name: 'helper-cache', key: 'helperCache', env: 'SINCLAIR_AGENT_HELPER_CACHE', required: false, help: '헬퍼 APK 다운로드 캐시 (기본 OS 데이터 디렉터리/sinclair/cache/helper)' },
] as const;

/** agent.act(모델 실행기) 환경변수. 플래그는 없다: 키는 명령줄(ps·셸 기록)에 남기지 않는다 */
const AGENT_ENV_HELP = `agent.act(모델) 환경변수:
  ANTHROPIC_API_KEY                 Claude API 키(또는 ANTHROPIC_AUTH_TOKEN·ANTHROPIC_PROFILE). 없으면 agent.act 를 쓰는 테스트만 blocked(agent-config)
  ANTHROPIC_BASE_URL                API 주소(기본 공식 API)
  SINCLAIR_AGENT_MODEL              모델 (기본 claude-sonnet-5-6; claude-opus-5-5, claude-haiku-5-5)
  SINCLAIR_AGENT_MODEL_EFFORT       low|medium|high|xhigh|max (기본 medium)
  SINCLAIR_AGENT_MODEL_TIMEOUT_MS   모델 요청 하나의 기한 (기본 60000)
  SINCLAIR_AGENT_MODEL_RETRIES      일시 오류(연결·429·5xx) 재시도 (기본 2)
  SINCLAIR_AGENT_MODEL_MAX_TOKENS   요청 하나의 최대 출력 토큰 (기본 8192)
  SINCLAIR_AGENT_MODEL_BATCH        0 이면 한 턴에 도구 하나만 (기본 1: 입력 뒤 확인까지 한 번에)
  SINCLAIR_AGENT_VISION             화면 이미지를 필요한 턴에만 보낼 곳, 쉼표 구분: explore, act, judge (기본 없음: 접근성 트리만). SINCLAIR_AGENT_VISION_APPS 도 있어야 보낸다.
                                    tap_at 을 더하면 트리에 없는 대상(지도·차트·캔버스)을 그림의 좌표로 누른다 — 실제 차·결제가 연결된 앱에서는 켜지 않는다
  SINCLAIR_AGENT_VISION_APPS        이미지를 보내도 되는 앱(Android 패키지·iOS 번들 id·웹 origin), 쉼표 구분. 비밀값을 쓰는 테스트와 개인정보·비밀번호 칸·키보드가 보이는 화면은 허용한 앱이어도 보내지 않는다. 시험 계정으로만 쓴다
  SINCLAIR_AGENT_MODEL_PIXELS       1 이면 필요한 턴이 아니라 매 턴 보낸다 (기본 0). 허용한 앱·막는 규칙은 같다
  SINCLAIR_AGENT_ACT_MAX_TURNS      act 하나의 턴 한도 (기본 20)
  SINCLAIR_AGENT_LEDGER_BUDGET      한 턴 요청(user 메시지)의 추정 토큰 예산 (기본 8000). 넘으면 오래된 턴 요약·사유 자르기·최근 턴 줄이기·화면 자르기 순
  SINCLAIR_AGENT_LEDGER_SUMMARY_MODEL  접힌 8턴 묶음을 요약할 모델 (예: claude-haiku-5-5, 기본 없음 = 결정적 요약)
  SINCLAIR_AGENT_ACT_TIMEOUT_MS     act 하나의 시간 한도 (기본 120000)
  SINCLAIR_AGENT_ACT_PERMISSION     권한 요청 창 자동 복구: allow(기본, 앱 사용 중에만 허용) | deny
  SINCLAIR_AGENT_ACT_SAFETY_PIXELS  1 이면 액션 전 안전망이 대상 영역의 픽셀 변화(트리에 없는 덮개)도 본다 (기본 0)
  SINCLAIR_SECRET_<이름>            테스트의 secret('<이름>') 값. 모델·이벤트·로그·screen-tree 에는 자리표시 {{secret:<이름>}} 만 남는다. 없으면 그 테스트는 blocked(secret-missing)
  SINCLAIR_AGENT_PII                화면 개인정보 가림 on(기본)|off — 이메일·전화번호·주민등록번호·카드번호·IMEI 를 모델 요청과 기록에서 <종류> 로
  SINCLAIR_AGENT_PII_TERMS          패턴으로 못 찾는 개인정보(기기 소유자 이름·계정명 등), 쉼표 구분
  NODE_EXTRA_CA_CERTS               사내망(SSL 인터셉션)이면 CA 묶음 PEM (예: $HOME/.certs/all-system-certs.pem)
`;

export const RUN_HELP = `사용법: sinclair-agent run [옵션]

${helpTable(RUN_OPTIONS)}
  --help

종료 코드: 0 전부 통과, 1 실패 있음, 2 기기 불가(blocked), 3 설정·등록 오류
테스트 파일(*.sinclair.ts)은 Node 의 타입 스트리핑으로 그대로 로드한다(Node 22.18+ 또는 24).

${AGENT_ENV_HELP}`;

export const RESUME_HELP = `사용법: sinclair-agent resume [옵션]

  --spool <dir>           스풀 디렉터리 (기본 OS 데이터 디렉터리/sinclair/spool) [SINCLAIR_AGENT_SPOOL]
  --control-plane <url>   스풀 meta 의 주소 대신 쓸 control-plane [SINCLAIR_AGENT_CONTROL_PLANE]
  --help

스풀에 남은 run 들을 같은 eventId 로 이어 보내고, 다 보낸 run 의 파일은 지운다. 종료 코드: 0 전부 완료, 4 미완 run 있음, 3 설정 오류
`;


export interface ResumeArgs { spool: string; controlPlane?: string }

export function parseResumeArgs(argv: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): ResumeArgs | { help: true } {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, allowPositionals: false, options: { spool: { type: 'string' }, 'control-plane': { type: 'string' }, help: { type: 'boolean', short: 'h' } } }));
  } catch (err) {
    throw new AgentConfigError(err instanceof Error ? err.message : String(err));
  }
  if (values.help) return { help: true };
  const spool = (typeof values.spool === 'string' ? values.spool : env.SINCLAIR_AGENT_SPOOL) || defaultSpoolDir(env, platform);
  const controlPlane = (typeof values['control-plane'] === 'string' ? values['control-plane'] : env.SINCLAIR_AGENT_CONTROL_PLANE) || undefined;
  if (controlPlane) { try { new URL(controlPlane); } catch { throw new AgentConfigError(`--control-plane 은 URL 이어야 함: ${controlPlane}`); } }
  return { spool, ...(controlPlane ? { controlPlane } : {}) };
}

function onOff(name: string, v: string | undefined): void {
  if (v !== undefined && v !== 'on' && v !== 'off') throw new AgentConfigError(`--${name} 는 on|off 여야 함: ${v}`);
}

function traceMode(v: string | undefined): TraceMode {
  const m = v ?? 'on-failure';
  if (!(TRACE_MODES as readonly string[]).includes(m)) throw new AgentConfigError(`--trace 는 ${TRACE_MODES.join('|')} 중 하나여야 함: ${m}`);
  return m as TraceMode;
}

function cacheMode(v: string | undefined): CacheMode {
  const m = v ?? 'read-write';
  if (!(CACHE_MODES as readonly string[]).includes(m)) throw new AgentConfigError(`--cache 는 ${CACHE_MODES.join('|')} 중 하나여야 함: ${m}`);
  return m as CacheMode;
}

/** 기준 그림은 사람이 직접 돌릴 때만 만든다. CI 에서는 만들어도 커밋되지 않고 버려진다 */
function screenshotWrite(v: string | undefined, env: NodeJS.ProcessEnv): ScreenshotWrite {
  const m = v ?? (env.CI && env.CI !== 'false' ? 'none' : 'missing');
  if (!(SCREENSHOT_WRITES as readonly string[]).includes(m)) throw new AgentConfigError(`--update-screenshots 는 ${SCREENSHOT_WRITES.join('|')} 중 하나여야 함: ${m}`);
  return m as ScreenshotWrite;
}

export function parseRunArgs(argv: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): RunArgs | { help: true } {
  const parsed = parseWithTable(RUN_OPTIONS, argv, env);
  if (parsed.help) return { help: true };
  const out = parsed.values;
  try { new URL(out.controlPlane!); } catch { throw new AgentConfigError(`--control-plane 은 URL 이어야 함: ${out.controlPlane}`); }
  const engine = out.engine ?? 'mobile';
  if (!(ENGINES as readonly string[]).includes(engine)) throw new AgentConfigError(`--engine 은 ${ENGINES.join('|')} 중 하나여야 함: ${engine}`);
  const { timeoutMs: timeoutText, retries: retriesText, testTimeoutMs: testTimeoutText, excludeTags: excludeText, ...rest } = out;
  const excludeTags = excludeText?.split(',').map((t) => t.trim().replace(/^@/, '')).filter(Boolean);
  const timeoutMs = positiveInt('timeout', timeoutText);
  const retries = positiveInt('retries', retriesText, 0, MAX_RETRIES);
  const testTimeoutMs = positiveInt('test-timeout', testTimeoutText, 0, MAX_TIMER_MS);
  onOff('upload-artifacts', out.uploadArtifacts);
  onOff('ios-simulators', out.iosSimulators);
  parseWebView(out.webView);
  const cache = cacheMode(out.cache);
  const trace = traceMode(out.trace);
  return { ...rest, ...(excludeTags?.length ? { excludeTags } : {}), cache, trace, screenshots: screenshotWrite(out.screenshots, env), engine, spool: out.spool ?? defaultSpoolDir(env, platform), helperCache: out.helperCache ?? defaultHelperCacheDir(env, platform), ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(retries !== undefined ? { retries } : {}), ...(testTimeoutMs !== undefined ? { testTimeoutMs } : {}) } as unknown as RunArgs;
}

/** daemon 옵션: run 의 표에서 cycle/target/run 을 빼고 targets/poll 을 더한다 */
const DAEMON_OPTIONS: readonly OptionSpec[] = [
  RUN_OPTIONS.find((o) => o.name === 'control-plane')!,
  { name: 'targets', key: 'targets', env: 'SINCLAIR_AGENT_TARGETS', required: false, help: '이 노드가 맡는 이름 타깃들, 쉼표 구분. 조건 타깃(플랫폼·모델·OS)은 기기가 맞으면 선언 없이 받는다' },
  { ...RUN_OPTIONS.find((o) => o.name === 'tests')!, help: 'Cycle 에 suite 가 없을 때 쓸 기본 테스트 디렉터리' },
  ...RUN_OPTIONS.filter((o) => ['engine', 'device', 'app', 'ios-app', 'ios-simulators', 'web-app', 'web-view', 'artifacts', 'upload-artifacts', 'timeout', 'test-timeout', 'app-notes', 'retries', 'cache', 'trace', 'agent', 'spool', 'helper-apk', 'helper-cache'].includes(o.name)),
  { name: 'web-slots', key: 'webSlots', env: 'SINCLAIR_AGENT_WEB_SLOTS', required: false, help: `Fleet 에 보고할 브라우저 슬롯 수 0~${MAX_WEB_SLOTS} (--engine web 은 기본 ${DEFAULT_WEB_SLOTS}, 그 밖은 0). mobile 데몬에 주면 기기와 브라우저를 함께 받는다` },
  { name: 'poll', key: 'pollMs', env: 'SINCLAIR_AGENT_POLL', required: false, help: '대기 중인 Run 이 없을 때 다시 묻는 간격 ms (기본 5000, 최소 100)' },
  { name: 'fake-devices', key: 'fakeDevices', env: 'SINCLAIR_AGENT_FAKE_DEVICES', required: false, help: '--engine fake 전용: 보고할 가짜 기기 목록 JSON 파일([{id, platform, model, osVersion, connection, helper?, locked?}]). 없으면 fake-<agent> 한 대' },
  { name: 'concurrency', key: 'concurrency', env: 'SINCLAIR_AGENT_CONCURRENCY', required: false, help: '동시에 돌리는 run 수 상한 (기본: 쓸 수 있는 기기 수, run 마다 워커 프로세스)' },
];

export const DAEMON_HELP = `사용법: sinclair-agent daemon [옵션]

${helpTable(DAEMON_OPTIONS)}
  --help

시작할 때 스풀을 이어 보내고, 타깃마다 Run 을 클레임해 실행·보고를 반복한다. SIGTERM/SIGINT 는 진행 중 테스트 하나만 마치고 나머지를 skipped 로 보고(run cancelled)한 뒤 멈춘다. heartbeat 가 not-owner 면 같은 방식으로 run 을 중단한다.
꽂힌 기기를 control-plane Fleet 에 주기적으로 보고하고, 쓸 수 있는 기기(USB 디버깅 승인·헬퍼 준비·잠금 없음)만 클레임에 내놓는다.
브라우저 슬롯(--engine web 은 기본 2개, mobile 은 --web-slots)도 기기처럼 보고한다(platform web, model Chromium). 웹 타깃({id, platform: 'web'}) Run 은 슬롯에서 Chromium 으로, 시작 URL 은 --app(--engine web)·--web-app.
run 은 run 마다 워커 프로세스로 돌고 기기마다 동시에 돈다(--concurrency 로 상한). USB 는 데몬만 잡고 워커는 데몬의 로컬 디바이스 RPC 로 기기를 조작한다.
화면이 잠긴 기기는 한 번 깨우고 위로 스와이프해 본다(비보안 잠금은 풀린다). 보안 잠금(PIN·패턴)이면 화면을 다시 끄고 사람이 풀 때까지 다시 깨우지 않는다 — 기기 노드의 폰은 잠금 없음 또는 '화면 켜짐 상태 유지'로 두는 것을 권한다.
종료 코드: 0 모든 run 통과(lease 상실·종료 신호로 중단된 run 은 실패로 세지 않는다), 1 실패·blocked·오류가 있던 run 있음, 3 설정 오류

${AGENT_ENV_HELP}`;

export interface DaemonCliArgs extends Omit<RunArgs, 'cycle' | 'target' | 'run'> { targets: string[]; pollMs?: number; concurrency?: number; fakeDevices?: string; webSlots?: number }

export function parseDaemonArgs(argv: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): DaemonCliArgs | { help: true } {
  const parsed = parseWithTable(DAEMON_OPTIONS, argv, env);
  if (parsed.help) return { help: true };
  const out = parsed.values;
  try { new URL(out.controlPlane!); } catch { throw new AgentConfigError(`--control-plane 은 URL 이어야 함: ${out.controlPlane}`); }
  const targets = (out.targets ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const engine = out.engine ?? 'mobile';
  if (!(ENGINES as readonly string[]).includes(engine)) throw new AgentConfigError(`--engine 은 ${ENGINES.join('|')} 중 하나여야 함: ${engine}`);
  const timeoutMs = positiveInt('timeout', out.timeoutMs);
  const pollMs = positiveInt('poll', out.pollMs, 100); // 100ms 미만은 서버를 두드리기만 한다
  const concurrency = positiveInt('concurrency', out.concurrency, 1);
  const webSlots = positiveInt('web-slots', out.webSlots, 0, MAX_WEB_SLOTS);
  if (out.fakeDevices !== undefined && engine !== 'fake') throw new AgentConfigError('--fake-devices 는 --engine fake 에서만 쓴다');
  const retries = positiveInt('retries', out.retries, 0, MAX_RETRIES);
  const testTimeoutMs = positiveInt('test-timeout', out.testTimeoutMs, 0, MAX_TIMER_MS);
  const { targets: _t, pollMs: _p, timeoutMs: _m, testTimeoutMs: _tt, retries: _r, concurrency: _cc, webSlots: _w, ...rest } = out;
  onOff('upload-artifacts', out.uploadArtifacts);
  onOff('ios-simulators', out.iosSimulators);
  parseWebView(out.webView);
  const cache = cacheMode(out.cache);
  const trace = traceMode(out.trace);
  return { ...rest, cache, trace, targets, engine, spool: out.spool ?? defaultSpoolDir(env, platform), helperCache: out.helperCache ?? defaultHelperCacheDir(env, platform), ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(retries !== undefined ? { retries } : {}), ...(testTimeoutMs !== undefined ? { testTimeoutMs } : {}), ...(pollMs !== undefined ? { pollMs } : {}), ...(concurrency !== undefined ? { concurrency } : {}), ...(webSlots !== undefined ? { webSlots } : {}) } as unknown as DaemonCliArgs;
}

/** explore 옵션(spec 0003): run 의 표에서 테스트 전용(tests·timeout·retries·cache)을 빼고 목표·예산을 더한다 */
const EXPLORE_OPTIONS: readonly OptionSpec[] = [
  ...RUN_OPTIONS.filter((o) => ['control-plane', 'cycle', 'target'].includes(o.name)),
  { name: 'goal', key: 'goal', env: 'SINCLAIR_AGENT_GOAL', required: true, help: '탐색 목표(charter): 영역·관점과 금지(예: "결제 전에 멈춘다")를 한 문장으로' },
  ...RUN_OPTIONS.filter((o) => ['engine', 'run', 'device', 'app', 'ios-app', 'ios-simulators', 'web-view', 'app-notes', 'artifacts', 'upload-artifacts', 'agent', 'spool', 'helper-apk', 'helper-cache'].includes(o.name)),
  { name: 'max-turns', key: 'maxTurns', env: 'SINCLAIR_AGENT_EXPLORE_MAX_TURNS', required: false, help: '턴 예산 1~200 (기본 40)' },
  { name: 'max-minutes', key: 'maxMinutes', env: 'SINCLAIR_AGENT_EXPLORE_MAX_MINUTES', required: false, help: '시간 예산(분) 1~120 (기본 15)' },
  { name: 'max-tokens', key: 'maxTokens', env: 'SINCLAIR_AGENT_EXPLORE_MAX_TOKENS', required: false, help: '입력+출력 토큰 예산(없으면 무제한). 넘으면 budget-cost 로 끝난다' },
];

export const EXPLORE_HELP = `사용법: sinclair-agent explore [옵션]

${helpTable(EXPLORE_OPTIONS)}
  --help

테스트 파일 없이 목표 하나로 Run 을 등록해 앱을 탐색하고, 발견(issue·warning)·끝 평가와 발견의 화면 근거(스크린샷·화면 트리)를 control-plane 에 보고한다.
--app/--ios-app 을 주면 탐색 전에 그 앱을 처음 화면에서 다시 띄운다. 되돌릴 수 없는 동작(결제·삭제·탈퇴)은 목표가 허락하지 않는 한 하지 않는다.
종료 코드: 0 issue 없음, 1 issue 있음, 2 기기 불가·탐색이 막혀 끝남, 3 설정 오류

${AGENT_ENV_HELP}`;

export interface ExploreArgs extends Omit<RunArgs, 'tests' | 'timeoutMs' | 'testTimeoutMs' | 'retries' | 'cache' | 'skipTests' | 'excludeTags'> {
  goal: string;
  maxTurns: number;
  maxMinutes: number;
  maxTokens?: number;
}

export function parseExploreArgs(argv: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): ExploreArgs | { help: true } {
  const parsed = parseWithTable(EXPLORE_OPTIONS, argv, env);
  if (parsed.help) return { help: true };
  const out = parsed.values;
  try { new URL(out.controlPlane!); } catch { throw new AgentConfigError(`--control-plane 은 URL 이어야 함: ${out.controlPlane}`); }
  const engine = out.engine ?? 'mobile';
  if (!(ENGINES as readonly string[]).includes(engine)) throw new AgentConfigError(`--engine 은 ${ENGINES.join('|')} 중 하나여야 함: ${engine}`);
  onOff('upload-artifacts', out.uploadArtifacts);
  onOff('ios-simulators', out.iosSimulators);
  parseWebView(out.webView);
  const { maxTurns: turnsText, maxMinutes: minutesText, maxTokens: tokensText, ...rest } = out;
  const maxTurns = positiveInt('max-turns', turnsText, 1, 200) ?? 40;
  const maxMinutes = positiveInt('max-minutes', minutesText, 1, 120) ?? 15;
  const maxTokens = positiveInt('max-tokens', tokensText, 1);
  return {
    ...(rest as Omit<ExploreArgs, 'engine' | 'spool' | 'helperCache' | 'maxTurns' | 'maxMinutes' | 'maxTokens'>), engine: engine as ExploreArgs['engine'],
    spool: out.spool ?? defaultSpoolDir(env, platform), helperCache: out.helperCache ?? defaultHelperCacheDir(env, platform),
    maxTurns, maxMinutes, ...(maxTokens !== undefined ? { maxTokens } : {}),
  };
}
