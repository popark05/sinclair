// `sinclair-agent explore`(spec 0003 티켓 03): 목표 하나로 Run 을 등록해 탐색하고, 발견·평가·발견의 화면 근거를 control-plane 에 보고한다.
// Run 등록·엔진·스풀 Reporter·아티팩트 업로드는 `run` 과 같은 길이다. 종료 코드: 0 issue 없음, 1 issue 있음, 2 기기 불가·막힘, 3 설정 오류, 5 취소
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentFromEnv, APP_NOTES_DIR, createAppNotes, ModelConfigError, pictureSummary, type AgentSetup, type ExploreBudget } from '@sinclair/agent';
import { runExploreRun, type Reporter } from '@sinclair/runner';
import type { ExploreArgs, RunArgs } from './args.ts';
import { ControlPlaneError, registerRun, type RegisteredRun } from './control-plane-client.ts';
import { createEngine, type EngineHandle } from './engines.ts';
import { EXIT, sessionApp, uploadArtifacts, type ExitCode } from './run-once.ts';
import { createSpoolReporter } from './spool.ts';

/** 탐색 Run 하나의 실행 인자: CLI 인자에서 예산 플래그를 예산으로 바꾼 것. 데몬은 클레임한 Run 의 목표·예산으로 만든다 */
export type ExploreRunArgs = Omit<ExploreArgs, 'maxTurns' | 'maxMinutes' | 'maxTokens'> & { budget: ExploreBudget; /** 데몬의 테스트 폴더(앱 노트의 기본 자리). CLI explore 에는 없다 */ tests?: string };

export interface ExploreDeps {
  log?: (line: string) => void;
  createEngine?: (args: RunArgs, log: (line: string) => void) => Promise<EngineHandle>;
  createReporter?: (args: Pick<ExploreArgs, 'spool' | 'controlPlane'>, run: RegisteredRun) => Reporter;
  agent?: AgentSetup;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
}

const defaultReporter = (args: Pick<ExploreArgs, 'spool' | 'controlPlane'>, run: RegisteredRun): Reporter => createSpoolReporter({ dir: args.spool, runId: run.runId, controlPlane: args.controlPlane, cycleId: run.cycleId, targetId: run.targetId });

/** CLI 인자 → 탐색 예산(등록 레코드와 실행이 같은 값을 쓴다) */
const budgetOf = (args: ExploreArgs) => ({ maxTurns: args.maxTurns, timeoutMs: args.maxMinutes * 60_000, ...(args.maxTokens !== undefined ? { maxTokens: args.maxTokens } : {}) });

export async function exploreOnce(args: ExploreArgs, deps: ExploreDeps = {}): Promise<ExitCode> {
  const log = deps.log ?? ((line: string) => console.log(line));
  let agent: AgentSetup;
  let run: RegisteredRun;
  try {
    agent = deps.agent ?? agentFromEnv(deps.env ?? process.env); // 탐색은 모델이 필수: 키·설정 오류는 Run 을 등록하기 전에
    try {
      run = await registerRun(args.controlPlane, args.cycle, args.target, args.run, fetch, { goal: args.goal, budget: budgetOf(args) }, args.agent ?? os.hostname());
      log(`run ${run.runId} 등록 (cycle ${args.cycle}, target ${args.target}, 탐색)`);
    } catch (err) {
      if (!(args.run && err instanceof ControlPlaneError && err.status === undefined)) throw err;
      run = { runId: args.run, cycleId: args.cycle, targetId: args.target };
      log(`control-plane 에 닿지 않아 지정된 run ${run.runId} 으로 진행 (이벤트는 스풀에 남음): ${err.message}`);
    }
  } catch (err) {
    log(`설정·등록 오류: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.config;
  }
  const { maxTurns: _t, maxMinutes: _m, maxTokens: _k, ...rest } = args;
  return executeExplore({ ...rest, budget: budgetOf(args) }, run, { ...deps, agent });
}

/** 등록된 탐색 Run 하나를 실행하고 보고한다. 데몬(05)은 클레임한 Run 으로 이것을 직접 부른다 */
export async function executeExplore(args: ExploreRunArgs, run: RegisteredRun, deps: ExploreDeps = {}): Promise<ExitCode> {
  const log = deps.log ?? ((line: string) => console.log(line));
  let agent: AgentSetup;
  try { agent = deps.agent ?? agentFromEnv(deps.env ?? process.env); } catch (err) { log(`모델 실행기 설정 오류: ${err instanceof Error ? err.message : String(err)}`); return EXIT.config; }
  const agentId = args.agent ?? os.hostname();
  const reporter = (deps.createReporter ?? defaultReporter)(args, run);
  let handle: EngineHandle;
  try {
    // 엔진은 run 과 같은 인자를 본다(테스트 디렉터리는 쓰지 않는다)
    handle = await (deps.createEngine ?? createEngine)({ ...args, tests: '' }, log);
    const notesDir = args.appNotes ?? (args.tests ? path.join(args.tests, APP_NOTES_DIR) : undefined);
    if (notesDir && !agent.appNotes) agent = { ...agent, appNotes: createAppNotes(path.resolve(notesDir), handle.app ? { defaultApp: handle.app } : sessionApp(args)) };
  } catch (err) {
    log(`엔진 준비 실패(기기 불가): ${err instanceof Error ? err.message : String(err)}`);
    const base = () => ({ schema: 1 as const, eventId: randomUUID(), runId: run.runId, at: new Date().toISOString() });
    await reporter.onEvent({ ...base(), type: 'run.started', cycleId: run.cycleId, targetId: run.targetId, agentId, kind: 'explore' });
    await reporter.onEvent({ ...base(), type: 'run.finished', state: 'infra-failed' });
    await reporter.flush?.().catch((e: unknown) => log(`보고 실패: ${e instanceof Error ? e.message : String(e)}`));
    await reporter.close?.();
    return EXIT.blocked;
  }

  const artifactsDir = args.artifacts ?? path.join(args.spool, 'artifacts');
  try {
    const report = await runExploreRun({
      engine: handle.engine, goal: args.goal, agent, reporter, runId: run.runId, cycleId: run.cycleId, targetId: run.targetId, agentId,
      budget: args.budget,
      ...(handle.deviceId ? { deviceId: handle.deviceId } : {}), artifactsDir,
      // 앱을 줬으면 처음 화면에서: 엔진이 기기 플랫폼에 맞게 고른 세션 앱(--app 또는 --ios-app)
      ...(args.app || args.iosApp ? { app: true as const } : {}), ...(deps.signal ? { signal: deps.signal } : {}),
    });
    for (const e of report.events) if (e.type === 'finding.recorded') log(`  ⚑ ${e.finding.kind} ${e.finding.severity} ${e.finding.summary}${e.finding.screen ? ` (${e.finding.screen})` : ''}${e.finding.appCrash && !e.finding.appCrash.startsWith(e.finding.summary) ? ` — ${e.finding.appCrash}` : ''}`);
    for (const w of report.reporterWarnings) log(`  경고: ${w}`);
    if (args.uploadArtifacts !== 'off') await uploadArtifacts(args.controlPlane, run.runId, artifactsDir, report.events, { removeAfter: args.artifacts === undefined, log });
    if (report.infraError) { log(`탐색을 못 함(기기·설정): ${report.infraError}`); return EXIT.blocked; }
    const r = report.result!;
    log(`끝: ${r.endedBy} · 발견 issue ${report.issues}, warning ${report.warnings} · 모델 ${r.modelCalls}회${r.usage ? ` · 토큰 ${r.usage.inputTokens}+${r.usage.outputTokens}` : ''}${r.pictures ? ` · ${pictureSummary(r.pictures)}` : ''}`);
    if (r.assessment) log(`평가: ${r.assessment}`);
    if (r.endedBy === 'cancelled') return EXIT.cancelled;
    if (report.issues > 0) return EXIT.testsFailed;
    return r.endedBy === 'blocked' ? EXIT.blocked : EXIT.ok;
  } catch (err) {
    if (err instanceof ModelConfigError) { log(`모델 실행기 설정 오류: ${err.message}`); return EXIT.config; }
    throw err;
  } finally {
    await handle.dispose().catch((err: unknown) => log(`엔진 정리 실패: ${err instanceof Error ? err.message : String(err)}`));
  }
}
