// run 하나를 끝까지: 테스트 파일 수집 → Run 등록 → 엔진 → runTests + HTTP Reporter → 요약·종료 코드.
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentFromEnv, APP_NOTES_DIR, createAppNotes, ModelConfigError, type AgentSetup } from '@sinclair/agent';
import { runTests, createHttpCacheStore, type Reporter } from '@sinclair/runner';
import { traceFileOfKey, type RunEvent } from '@sinclair/protocol';
import { AgentConfigError, type RunArgs } from './args.ts';
import { ControlPlaneError, registerRun, type RegisteredRun } from './control-plane-client.ts';
import { createEngine, type EngineHandle } from './engines.ts';
import { HelperApkError } from './helper-apk.ts';
import { createSpoolReporter } from './spool.ts';

/** 종료 코드. 셸 스크립트·CI 가 분기한다. incomplete 는 resume 전용(미완 run 이 남음) */
/** 5 cancelled: lease 상실·종료 신호로 run 이 중단돼 남은 테스트가 돌지 않음(blocked 와 달리 기기 문제가 아니다). 데몬 안에서만 생긴다(`run` 명령은 취소 신호를 받지 않는다).
 *  실패(1)·blocked(2)보다 우선한다: 보고가 불완전하다는 뜻이 먼저이고 케이스별 결과는 Cycle 뷰에 있다 */
export const EXIT = { ok: 0, testsFailed: 1, blocked: 2, config: 3, incomplete: 4, cancelled: 5 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export interface RunOnceDeps {
  log?: (line: string) => void;
  createEngine?: (args: RunArgs, log: (line: string) => void) => Promise<EngineHandle>;
  /** 03(스풀) 이 HTTP Reporter 를 감싼 Reporter 로 바꾼다 */
  createReporter?: (args: RunArgs, run: RegisteredRun) => Reporter;
  /** agent.act 설정(실행기·한도). 기본은 환경변수(SINCLAIR_AGENT_*, 키는 ANTHROPIC_API_KEY)로 만든 Claude 실행기 */
  agent?: AgentSetup;
  /** agent 가 없을 때 실행기 설정을 읽을 환경변수(기본 process.env). main 이 받은 env 를 그대로 넘긴다 */
  env?: Record<string, string | undefined>;
  /** 러너 취소 신호(데몬이 lease 상실·종료 신호 때 abort). 진행 중 테스트는 마치고 나머지는 skipped, run 은 cancelled */
  signal?: AbortSignal;
}

/** 디렉터리의 *.sinclair.ts 를 이름순으로. 없거나 비면 설정 오류 */
export async function collectTestFiles(dir: string): Promise<string[]> {
  let names: string[];
  try { names = await fs.readdir(dir); } catch { throw new AgentConfigError(`테스트 디렉터리를 읽을 수 없음: ${dir}`); }
  const files = names.filter((n) => n.endsWith('.sinclair.ts')).sort().map((n) => path.join(dir, n));
  if (files.length === 0) throw new AgentConfigError(`${dir} 에 *.sinclair.ts 가 없음`);
  return files;
}

/** 기본 Reporter 는 디스크 스풀: 서버가 없어도 이벤트가 남고 `sinclair-agent resume` 이 이어 보낸다 */
const defaultReporter = (args: RunArgs, run: RegisteredRun): Reporter => createSpoolReporter({ dir: args.spool, runId: run.runId, controlPlane: args.controlPlane, cycleId: run.cycleId, targetId: run.targetId });

/** 테스트 파일 수집 → Run 등록 → executeRun. 데몬(04)은 클레임한 Run 으로 executeRun 을 직접 부른다 */
export async function runOnce(args: RunArgs, deps: RunOnceDeps = {}): Promise<ExitCode> {
  const log = deps.log ?? ((line: string) => console.log(line));
  let files: string[];
  let run: RegisteredRun;
  try {
    // 잘못된 SINCLAIR_AGENT_* 는 Run 을 등록하기 전에 드러낸다(키가 없는 것은 agent.act 를 쓰는 테스트만의 문제라 여기서 막지 않는다)
    if (!deps.agent) agentFromEnv(deps.env ?? process.env);
    files = await collectTestFiles(path.resolve(args.tests));
    try {
      run = await registerRun(args.controlPlane, args.cycle, args.target, args.run, fetch, undefined, args.agent ?? os.hostname()); // 이 에이전트가 직접 돈다: 데몬이 가져가지 않게
      log(`run ${run.runId} 등록 (cycle ${args.cycle}, target ${args.target}, 테스트 파일 ${files.length}개)`);
    } catch (err) {
      // --run 으로 이미 등록된 Run 을 받았는데 서버에 닿지 않으면(status 없음) 그대로 진행한다: 이벤트는 스풀에 남고 resume 이 보낸다.
      // 서버가 응답했는데 거부(404/409)한 경우는 설정 오류다
      if (!(args.run && err instanceof ControlPlaneError && err.status === undefined)) throw err;
      run = { runId: args.run, cycleId: args.cycle, targetId: args.target };
      log(`control-plane 에 닿지 않아 지정된 run ${run.runId} 으로 진행 (이벤트는 스풀에 남음): ${err.message}`);
    }
  } catch (err) {
    log(`설정·등록 오류: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.config;
  }
  return executeRun(args, run, files, deps);
}

/** 화면에서 앱을 알 수 없을 때 쓸 노트의 앱: 이 실행의 세션 앱(플랫폼이 하나로 정해질 때만 — 다른 플랫폼 앱의 노트를 싣지 않게) */
export const sessionApp = (args: Pick<RunArgs, 'app' | 'iosApp'>): { defaultApp?: string } => {
  const only = args.app && args.iosApp && args.app !== args.iosApp ? undefined : args.app ?? args.iosApp;
  return only ? { defaultApp: only } : {};
};

/** 등록된 Run 하나를 실행하고 보고한다. 엔진을 못 만들면 run.started + run.finished(infra-failed) 만 보고해 Cycle 에 blocked 가 드러난다 */
export async function executeRun(args: RunArgs, run: RegisteredRun, files: string[], deps: RunOnceDeps = {}): Promise<ExitCode> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const agentId = args.agent ?? os.hostname();
  const reporter = (deps.createReporter ?? defaultReporter)(args, run);

  let handle: EngineHandle;
  let agent: AgentSetup;
  try {
    // 실행기 설정은 runOnce·데몬 시작 때 이미 검증했다. 그래도 여기서 틀리면(다른 환경으로 불림) 엔진 실패와 같이 Run 을 닫아 lease 만료까지 매달리지 않게 한다
    agent = deps.agent ?? agentFromEnv(deps.env ?? process.env);
    handle = await (deps.createEngine ?? createEngine)(args, log);
    // 앱 노트: 테스트와 함께 관리하는 사람의 글. iOS 트리에는 앱 id 가 없어 세션 앱의 노트를 쓴다(플랫폼은 기기가 정해져야 안다)
    agent = { ...agent, appNotes: agent.appNotes ?? createAppNotes(path.resolve(args.appNotes ?? path.join(args.tests, APP_NOTES_DIR)), handle.app ? { defaultApp: handle.app } : sessionApp(args)) };
  } catch (err) {
    log(`${err instanceof ModelConfigError ? '모델 실행기 설정 오류' : err instanceof HelperApkError ? '헬퍼 APK 없음(기기 불가)' : '엔진 준비 실패(기기 불가)'}: ${err instanceof Error ? err.message : String(err)}`);
    const base = () => ({ schema: 1 as const, eventId: randomUUID(), runId: run.runId, at: new Date().toISOString() });
    await reporter.onEvent({ ...base(), type: 'run.started', cycleId: run.cycleId, targetId: run.targetId, agentId });
    await reporter.onEvent({ ...base(), type: 'run.finished', state: 'infra-failed' });
    await reporter.flush?.().catch((e: unknown) => log(`보고 실패: ${e instanceof Error ? e.message : String(e)}`));
    await reporter.close?.();
    return EXIT.blocked;
  }

  // 실패 스냅샷: 지정하지 않으면 스풀 옆 artifacts/ 에 남기고 control-plane 에 올린 뒤 지운다(Console 케이스 상세가 본다)
  const artifactsDir = args.artifacts ?? path.join(args.spool, 'artifacts');
  // 트레이스(console-trace 02): 스풀 옆 traces/<runId>/<attemptId>/ 에 쓰고 올린 뒤 지운다. 기본 on-failure
  const traceMode = args.trace ?? 'on-failure';
  const traceDir = path.join(args.spool, 'traces');
  try {
    // Reporter 가 재시도 예산을 알려 주면 러너의 flush 기한을 그에 맞춘다(기본 10초면 스풀의 60초 예산이 무의미해진다)
    const flushBudgetMs = (reporter as { flushBudgetMs?: number }).flushBudgetMs;
    const report = await runTests(files, {
      engine: handle.engine, reporter, runId: run.runId, cycleId: run.cycleId, targetId: run.targetId, agentId, agent, ...(agent.pii ? { pii: agent.pii } : {}),
      ...(flushBudgetMs !== undefined ? { reporterFlushTimeoutMs: flushBudgetMs } : {}),
      ...(handle.deviceId ? { deviceId: handle.deviceId } : {}), artifactsDir, screenshots: args.screenshots ?? 'none', ...(traceMode !== 'off' ? { trace: { dir: traceDir, mode: traceMode } } : {}), ...(args.excludeTags?.length ? { excludeTags: args.excludeTags } : {}),
      // 녹화 캐시: control-plane 공유 저장. 기본 read-write
      ...((args.cache ?? 'read-write') !== 'off' ? { cache: { store: createHttpCacheStore(args.controlPlane), mode: args.cache ?? 'read-write' } } : {}), ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}), ...(args.testTimeoutMs !== undefined ? { testTimeoutMs: args.testTimeoutMs } : {}), ...(args.retries !== undefined ? { retries: args.retries } : {}), ...(args.skipTests?.length ? { skipTests: args.skipTests } : {}), ...(deps.signal ? { signal: deps.signal } : {}),
    });
    const s = report.summary;
    const stats = (reporter as { stats?: { sent: number; accepted: number; duplicate: number; rejected: number; retries: number } }).stats;
    log(`결과: passed ${s.passed}, failed ${s.failed}, blocked ${s.blocked}, skipped ${s.skipped}${stats ? ` / 전송 ${stats.sent}건(accepted ${stats.accepted}, duplicate ${stats.duplicate}, rejected ${stats.rejected}, retries ${stats.retries})` : ''}`);
    for (const t of report.tests) if (t.result !== 'passed') log(`  ${t.result}: ${t.name}${t.error ? ` — ${t.error}` : ''}`);
    if (report.excludedByTag?.length) log(`  태그로 건너뜀 ${report.excludedByTag.length}(${args.excludeTags!.join(', ')}): ${report.excludedByTag.join(' / ')}`);
    for (const w of report.warnings ?? []) log(`  경고: ${w}`);
    if (args.uploadArtifacts !== 'off') await uploadArtifacts(args.controlPlane, run.runId, artifactsDir, report.events, { removeAfter: args.artifacts === undefined, log, traceDir });
    await removeEmptyDirs(traceDir); // 버린 시도(통과)의 빈 폴더·다 올린 폴더 — 남은 트레이스(올리지 못함·off)는 그대로
    if (report.cancelled) { log(`run ${run.runId} 중단(cancelled): ${report.cancelled.reason}`); return EXIT.cancelled; }
    if (s.blocked > 0) return EXIT.blocked;
    return s.failed > 0 ? EXIT.testsFailed : EXIT.ok;
  } finally {
    await handle.dispose().catch((err: unknown) => log(`엔진 정리 실패: ${err instanceof Error ? err.message : String(err)}`));
  }
}

/** 업로드 재시도: 이벤트가 아직 Ingest 에 닿지 않았으면(스풀이 늦게 비워짐) 404·409 라 잠시 뒤 다시 */
const UPLOAD_TRIES = 3;
const UPLOAD_BACKOFF_MS = 500;

/** run 이 신고한 아티팩트(attempt.finished.artifacts)를 control-plane 에 올린다. 실패는 로그만 — run 결과는 바꾸지 않는다(파일은 로컬에 남는다) */
export async function uploadArtifacts(controlPlane: string, runId: string, dir: string, events: readonly RunEvent[], opts: { removeAfter: boolean; log: (line: string) => void; /** 트레이스 폴더(<dir>/<runId>/<attemptId>/<파일>). kind trace 키를 여기서 푼다 */ traceDir?: string }): Promise<{ uploaded: number; failed: number }> {
  // 테스트 시도의 실패 스냅샷·트레이스(console-trace 02)와 탐색 발견의 근거(spec 0003)
  const declared = events.flatMap((e) => (e.type === 'attempt.finished' ? e.artifacts : e.type === 'finding.recorded' ? (e.finding.artifacts ?? []) : []));
  const keys = [...new Map(declared.map((a) => [a.key, a])).values()];
  /** 키 → 로컬 파일: 트레이스는 시도 폴더 안, 나머지는 아티팩트 폴더 바로 아래 */
  const fileOf = (a: { kind: string; key: string }): string | undefined => {
    if (a.kind !== 'trace') return path.join(dir, a.key);
    const t = traceFileOfKey(a.key);
    return t && opts.traceDir ? path.join(opts.traceDir, runId, t.attemptId, t.file) : undefined;
  };
  let uploaded = 0, failed = 0;
  for (const a of keys) {
    const key = a.key;
    const file = fileOf(a);
    if (!file) { failed++; opts.log(`  아티팩트 ${key}: 트레이스 폴더를 모름`); continue; }
    let bytes: Buffer;
    try { bytes = await fs.readFile(file); } catch { failed++; opts.log(`  아티팩트 ${key}: 파일이 없음(${file})`); continue; }
    let ok = false, last = '';
    for (let i = 0; i < UPLOAD_TRIES && !ok; i++) {
      if (i) await new Promise((r) => setTimeout(r, UPLOAD_BACKOFF_MS * i));
      try {
        const res = await fetch(`${controlPlane.replace(/\/$/, '')}/artifacts/${encodeURIComponent(runId)}/${encodeURIComponent(key)}`, { method: 'PUT', body: new Uint8Array(bytes) });
        ok = res.status === 201;
        if (!ok) last = `${res.status} ${await res.text().catch(() => '')}`.slice(0, 200);
        if (res.status === 400 || res.status === 413) break; // 다시 해도 같다
      } catch (err) { last = err instanceof Error ? err.message : String(err); }
    }
    if (ok) { uploaded++; if (opts.removeAfter) await fs.rm(file, { force: true }); }
    else { failed++; opts.log(`  아티팩트 ${key} 업로드 실패: ${last} — 로컬 ${file} 에 남김`); }
  }
  if (keys.length) opts.log(`아티팩트 ${uploaded}개 업로드${failed ? `, ${failed}개 실패` : ''}`);
  return { uploaded, failed };
}

/** 빈 폴더만 아래에서부터 지운다(파일이 남은 폴더는 둔다) */
async function removeEmptyDirs(dir: string): Promise<void> {
  let entries: import('node:fs').Dirent[];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(path.join(dir, e.name));
  if ((await fs.readdir(dir).catch(() => ['?'])).length === 0) await fs.rmdir(dir).catch(() => {});
}
