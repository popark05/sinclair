// `sinclair-agent graph-explore`(spec 0008): 앱을 돌며 본 화면과 이동을 `<out>/graph.json` 과 `<out>/screens/` 에 남긴다. control-plane 은 필요 없다.
// 엔진은 run·explore 와 같은 길(createEngine)로 연다. --resume on 이면 폴더에 있는 지도에 이어서 한다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { addUsage, agentFromEnv, createPiiFilter, DEFAULT_JUDGE_TIMEOUT_MS, ModelCallError, ModelConfigError, renderObservation, type AgentSetup } from '@sinclair/agent';
import { exploreApp, modelChooser, whyNotResume, type AppSettings, type AskModel } from '@sinclair/explorer';
import type { GraphPlatform, GraphProblem, ScreenGraph, StepUsage } from '@sinclair/protocol';
import { countsOf, readScreenGraph } from '@sinclair/screen-graph';
import { AgentConfigError, defaultHelperCacheDir, defaultSpoolDir, helpTable, parseWebView, parseWithTable, RUN_OPTIONS, type OptionSpec, type RunArgs } from './args.ts';
import { createEngine, type EngineHandle } from './engines.ts';
import { EXIT, type ExitCode } from './run-once.ts';
import { createSignalPolicy } from './signals.ts';
import type { Command } from './main.ts';

const OPTIONS: readonly OptionSpec[] = [
  { name: 'out', key: 'out', env: 'SINCLAIR_AGENT_GRAPH_OUT', required: true, help: '결과를 둘 폴더(graph.json, screens/). 이미 graph.json 이 있으면, --resume on 이 아니면 덮어쓰지 않고 멈춘다' },
  { name: 'resume', key: 'resume', env: 'SINCLAIR_AGENT_GRAPH_RESUME', required: false, help: 'on|off(기본) — on 이면 --out 의 지도에 이어서, 안 해 본 조작부터 한다. 지도가 아직 없으면 새로 만든다. 같은 앱·플랫폼·화면 너비일 때만' },
  ...RUN_OPTIONS.filter((o) => ['engine', 'device', 'app', 'ios-app', 'web-view', 'helper-apk', 'helper-cache'].includes(o.name)),
  { name: 'steps', key: 'steps', env: 'SINCLAIR_AGENT_GRAPH_STEPS', required: false, help: '이번에 할 조작 수 상한 1~2000 (기본 60). 다 돌면 그 전에 끝난다' },
  { name: 'pace', key: 'pace', env: 'SINCLAIR_AGENT_GRAPH_PACE', required: false, help: 'fast(기본)|steady — fast 는 조작과 그 뒤의 화면을 한 번에 받고(Android 헬퍼 0.3.0 부터, 못 하는 기기는 예전 방식), 뒤로 가서 길을 잇고, 의심 가는 이동을 끝에 다시 해 본다' },
  { name: 'reset', key: 'reset', env: 'SINCLAIR_AGENT_GRAPH_RESET', required: false, help: 'on|off(기본) — 앱 데이터를 지우고 시작한다. 되돌릴 수 없으니 테스트용 앱에만. 실제 iPhone 은 지울 수 없다' },
  { name: 'chooser', key: 'chooser', env: 'SINCLAIR_AGENT_GRAPH_CHOOSER', required: false, help: 'rule(기본)|model — 다음 조작을 규칙이 고를지, 모델이 고를지. model 은 조작마다 한 번 부르고(비용), 화면 글자만 보내고 그림은 보내지 않는다' },
  { name: 'settings', key: 'settings', env: 'SINCLAIR_AGENT_GRAPH_SETTINGS', required: false, help: '앱 설정 JSON 파일 {"name", "avoid": [누르지 않을 이름], "inputs": {칸 이름: 넣을 글자, "default": 글자}, "hosts": [앱으로 볼 다른 웹 호스트]}. 모두 없어도 된다' },
];

export const GRAPH_EXPLORE_HELP = `사용법: sinclair-agent graph-explore [옵션]

${helpTable(OPTIONS)}
  --help

앱을 돌며 서로 다른 화면을 찾아 화면 그래프로 남긴다. graph-tests 가 이것으로 화면별 테스트를 만든다. mobile 은 --app(Android)과 --ios-app 중 하나만, web 은 --app <시작 URL>.
화면에 보이는 버튼은 무엇이든 누른다: 로그아웃·삭제·결제·전송처럼 누르면 안 되는 것은 --settings 의 avoid 에 적는다(전체 일치, 대소문자 무시). 테스트용 계정으로 돌린다.
Android 권한 창은 허용하고, iOS 시스템 알림창은 누르지 않고 멈춘다. 비밀번호 칸은 건드리지 않고, 입력 칸에 담긴 글자는 남기지 않는다. 스크린샷은 화면 그대로라 개인정보가 보일 수 있다.
SIGINT·SIGTERM 은 지금 조작까지만 하고 멈춘다. 중간에 멈춰도 그때까지의 그래프가 남고, 같은 명령에 --resume on 을 붙이면 거기서 이어서 한다.
앱이 죽거나 오류 화면이 뜨면 누른 버튼과 함께 남기고 계속한다. 앱이 죽은 것은 기기의 기록으로 알고(기록은 logs/ 에), 오류 화면은 적힌 문구로 짐작한다.
종료 코드: 0 다 돌았거나 조작 수를 다 씀, 2 기기 불가·시스템 알림창에 막힘, 3 설정 오류, 5 신호로 멈춤
`;

export interface GraphExploreDeps {
  log?: (line: string) => void;
  createEngine?: (args: RunArgs, log: (line: string) => void) => Promise<EngineHandle>;
  agent?: AgentSetup;
  signal?: AbortSignal;
  /** 새 화면을 다시 읽기까지 ms(테스트용) */
  settleMs?: number;
}

interface Settings extends AppSettings { name?: string; hosts?: string[] }
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isTexts = (v: unknown): boolean => Array.isArray(v) && v.every(isText);
const SETTINGS: Record<string, (v: unknown) => boolean> = {
  name: isText, avoid: isTexts, hosts: isTexts,
  inputs: (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string'),
};
/** 닫힌 검사: avoid 를 잘못 적은 채로 돌면 누르면 안 되는 것을 누른다 */
async function readSettings(file: string | undefined): Promise<Settings> {
  if (!file) return {};
  let value: unknown;
  try { value = JSON.parse(await fs.readFile(file, 'utf8')); } catch (err) { throw new AgentConfigError(`--settings 를 읽지 못함: ${err instanceof Error ? err.message : String(err)}`); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new AgentConfigError('--settings 는 JSON 객체여야 함');
  for (const [k, v] of Object.entries(value)) {
    if (!Object.hasOwn(SETTINGS, k)) throw new AgentConfigError(`--settings 에 모르는 항목: ${k} (${Object.keys(SETTINGS).join('·')})`);
    if (!SETTINGS[k]!(v)) throw new AgentConfigError(`--settings 의 ${k} 값이 잘못됨`);
  }
  return value as Settings;
}

/** 에이전트 레이어의 판정 경계(구조화 답 하나)로 묻는다. 화면 글자와 질문은 개인정보를 가리고 보낸다 */
function askWith(agent: AgentSetup, used: { usage?: StepUsage }): AskModel {
  const pii = createPiiFilter(agent.pii);
  const add = (u: StepUsage | undefined): void => { const sum = addUsage(used.usage, u); if (sum) used.usage = sum; };
  return async (question, root, schema) => {
    try {
      const reply = await agent.executor.judge!({ kind: 'extract', question: pii.redact(question), observation: renderObservation(pii.redactTree(root)), schema }, AbortSignal.timeout(DEFAULT_JUDGE_TIMEOUT_MS));
      add(reply.usage);
      return reply.answer;
    } catch (err) {
      if (err instanceof ModelCallError) add(err.usage);
      throw err;
    }
  };
}

const oneOf = (name: string, v: string | undefined, allowed: readonly string[]): string => {
  if (v !== undefined && !allowed.includes(v)) throw new AgentConfigError(`--${name} 는 ${allowed.join('|')} 중 하나여야 함: ${v}`);
  return v ?? allowed[0]!;
};

/** 이어서 할 지도. 이어 할 수 없으면 기기를 열기 전에 설정 오류 */
function priorGraph(text: string, file: string, target: Parameters<typeof whyNotResume>[1]): ScreenGraph {
  const r = readScreenGraph(text);
  if (!r.ok) throw new AgentConfigError(`이어서 할 지도를 읽지 못함: ${file}: ${r.errors.slice(0, 3).join('; ')}`);
  const why = whyNotResume(r.value, target);
  if (why) throw new AgentConfigError(`이어서 할 수 없음: ${why}`);
  return r.value;
}

const PROBLEM = { crash: '앱이 죽음', anr: '앱이 응답 없음', 'error-screen': '오류로 보이는 화면(짐작)', blank: '비어 보이는 화면(짐작)', 'log-error': '로그에만 남은 오류(짐작)' } as const;
function problemLine(graph: ScreenGraph, p: GraphProblem): string {
  const from = graph.screens.find((s) => s.id === p.from), label = from?.actions.find((a) => a.id === p.action)?.label;
  return `${PROBLEM[p.kind]}: ${from ? `${from.id} ${from.title}${label ? ` 에서 '${label}'` : ''}` : '어느 버튼인지 모름'} — ${p.summary}${p.log ? ` [${p.log}]` : ''}${p.count > 1 ? ` (${p.count}번)` : ''}`;
}

export async function graphExplore(argv: string[], env: NodeJS.ProcessEnv, deps: GraphExploreDeps = {}): Promise<ExitCode> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const parsed = parseWithTable(OPTIONS, argv, env);
  if (parsed.help) { process.stdout.write(GRAPH_EXPLORE_HELP); return EXIT.ok; }
  const o = parsed.values;
  const engine = oneOf('engine', o.engine, ['mobile', 'web', 'fake']) as RunArgs['engine'];
  const resume = oneOf('resume', o.resume, ['off', 'on']) === 'on';
  const reset = oneOf('reset', o.reset, ['off', 'on']) === 'on';
  const pace = oneOf('pace', o.pace, ['fast', 'steady']) as 'fast' | 'steady';
  const chooser = oneOf('chooser', o.chooser, ['rule', 'model']);
  parseWebView(o.webView);
  const steps = Number(o.steps ?? 60);
  if (!Number.isInteger(steps) || steps < 1 || steps > 2000) throw new AgentConfigError(`--steps 는 1~2000 의 정수여야 함: ${o.steps}`);
  if (engine === 'web') {
    if (!/^https?:$/.test(URL.parse(o.app ?? '')?.protocol ?? '')) throw new AgentConfigError('--engine web 은 --app <시작 URL> 이 필요함');
  } else if (!o.app === !o.iosApp) throw new AgentConfigError('--app(Android)과 --ios-app(iOS) 중 하나만 줘야 함: 어느 기기의 어느 앱을 돌지 정한다');
  const platform: GraphPlatform = engine === 'web' ? 'web' : o.iosApp ? 'ios' : 'android';
  const app = engine === 'web' ? o.app! : (o.iosApp ?? o.app)!;
  const { name, hosts, ...settings } = await readSettings(o.settings);
  const agent = chooser === 'model' ? deps.agent ?? agentFromEnv(env) : undefined; // 키·설정 오류는 기기를 건드리기 전에
  if (agent && !agent.executor.judge) throw new AgentConfigError('이 모델 실행기는 --chooser model 에 쓸 수 없음(구조화 답을 내지 못함)');

  const dir = path.resolve(o.out!);
  const file = path.join(dir, 'graph.json');
  const old = await fs.readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => { if (err.code === 'ENOENT') return undefined; throw err; });
  if (old !== undefined && !resume) throw new AgentConfigError(`이미 탐색 결과가 있음: ${file}. 이어서 하려면 --resume on, 새로 하려면 다른 폴더를 준다`);
  const prior = old === undefined ? undefined : priorGraph(old, file, { platform, app, steps });
  const before = prior && countsOf(prior);

  let handle: EngineHandle;
  try {
    handle = await (deps.createEngine ?? createEngine)({
      controlPlane: '', cycle: '', target: '', tests: '', engine, spool: defaultSpoolDir(env), helperCache: o.helperCache ?? defaultHelperCacheDir(env),
      ...(o.device ? { device: o.device } : {}), ...(o.app ? { app: o.app } : {}), ...(o.iosApp ? { iosApp: o.iosApp } : {}), ...(o.webView ? { webView: o.webView } : {}), ...(o.helperApk ? { helperApk: o.helperApk } : {}),
    }, log);
  } catch (err) {
    log(`엔진 준비 실패(기기 불가): ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.blocked;
  }
  const used: { usage?: StepUsage } = {};
  const choose = agent ? modelChooser({ ask: askWith(agent, used), log, fatal: (err) => err instanceof ModelConfigError }) : undefined;
  let kept = prior !== undefined;
  // 쓰다가 끊겨도 앞의 그래프가 남게 옆에 쓰고 바꾼다
  const save = async (g: ScreenGraph): Promise<void> => { await fs.writeFile(`${file}.tmp`, `${JSON.stringify(g)}\n`, 'utf8'); await fs.rename(`${file}.tmp`, file); kept = true; };
  try {
    await fs.mkdir(path.join(dir, 'screens'), { recursive: true });
    const { graph, endedBy, detail, stats } = await exploreApp({
      mask: createPiiFilter({ terms: (env.SINCLAIR_AGENT_PII_TERMS ?? '').split(',') }).redact, // 앱 로그는 화면 가림을 껐어도 가린다
      engine: handle.engine, platform, app, settings, reset, pace, maxSteps: steps, log,
      ...(name ? { name } : {}), ...(hosts ? { hosts } : {}), ...(choose ? { choose } : {}), ...(deps.signal ? { signal: deps.signal } : {}), ...(deps.settleMs !== undefined ? { settleMs: deps.settleMs } : {}), ...(prior ? { resume: prior } : {}),
      saveScreenshot: (to, png) => fs.writeFile(path.join(dir, to), png),
      saveLog: async (to, text) => { await fs.mkdir(path.dirname(path.join(dir, to)), { recursive: true }); await fs.writeFile(path.join(dir, to), text, 'utf8'); },
      // 조작을 하나도 못 하고 멈추면(모델 키 없음, 앱이 안 뜸) 그래프를 두지 않는다: 같은 폴더로 다시 돌릴 수 있게
      saveGraph: async (g) => { if (g.steps) await save(g); },
    });
    await save(graph);
    const why = { done: '갈 수 있는 곳을 다 돎', budget: '조작 수를 다 씀', stopped: '신호로 멈춤', 'system-alert': 'iOS 시스템 알림창에 막힘(사람이 눌러야 한다)', unreached: '고른 화면에 가지 못함' }[endedBy];
    const now = countsOf(graph);
    log(`graph-explore: 화면 ${now.screens}개, 이동 ${now.moves}개, 조작 ${graph.steps}번 — ${why}${detail ? `: ${detail}` : ''} → ${dir}`);
    if (before) log(`이어서 ${stats.steps}번 함: 화면 ${before.screens} → ${now.screens}개, 해 보지 않은 조작 ${before.untried} → ${now.untried}개`);
    if (now.untried) log(`해 보지 않은 조작 ${now.untried}개${now.outOfReach ? `(그 가운데 ${now.outOfReach}개는 지금 갈 길이 없거나 보이지 않음)` : ''}${now.outOfReach < now.untried ? '. --resume on 으로 이어서 할 수 있다' : ''}`);
    for (const p of graph.problems ?? []) log(problemLine(graph, p));
    log(`걸린 시간 ${(stats.ms / 1000).toFixed(0)}초, 조작 한 번에 ${(stats.ms / 1000 / Math.max(1, stats.steps)).toFixed(2)}초 · 앱 띄우기 ${stats.launches}번${stats.settled ? ` · 화면이 멎기를 더 기다린 시간 ${(stats.waitedMs / 1000).toFixed(0)}초 · 한 번에 조작하고 보기 ${stats.settled}번, 누르기 전에 화면이 바뀜 ${stats.moved}번, 다시 해 본 이동 ${stats.rechecked}개 가운데 ${stats.corrected}개 고침` : ' · 예전 방식'}${stats.relaunchMs ? ` · 도중에 앱을 다시 띄우는 데 ${(stats.relaunchMs / 1000).toFixed(0)}초` : ''}`);
    return endedBy === 'stopped' ? EXIT.cancelled : endedBy === 'system-alert' ? EXIT.blocked : EXIT.ok;
  } catch (err) {
    if (err instanceof ModelConfigError) throw err;
    log(`탐색을 멈춤${kept ? '(그때까지의 그래프는 남음)' : ''}: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.blocked;
  } finally {
    if (choose) log(`모델 ${choose.calls}회${choose.failures ? ` (못 고름 ${choose.failures})` : ''}${used.usage ? ` · 토큰 ${used.usage.inputTokens}+${used.usage.outputTokens}` : ''}`);
    await handle.dispose().catch((err: unknown) => log(`엔진 정리 실패: ${err instanceof Error ? err.message : String(err)}`));
  }
}

async function run(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const aborter = new AbortController();
  const onSignal = createSignalPolicy({ graceful: (sig) => { console.log(`${sig} 수신: 지금 조작까지만 하고 멈춤`); aborter.abort(); }, force: () => process.exit(143) });
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
  try { return await graphExplore(argv, env, { signal: aborter.signal }); } finally { process.off('SIGTERM', onSignal); process.off('SIGINT', onSignal); }
}

export const graphExploreCommand: Command = { summary: '앱을 돌며 화면 그래프를 만든다', help: GRAPH_EXPLORE_HELP, run };
