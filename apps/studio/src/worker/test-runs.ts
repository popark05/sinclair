// Studio 실행 관리자(studio-2 04): 테스트 폴더의 파일을 지금 기기의 엔진으로 runTests — 러너 이벤트를 화면으로 흘리고, 끝나면 테스트별 결과·트레이스 폴더를 알린다.
// 트레이스는 늘 켠다(디버깅 맥락). 중지는 다음 스텝 앞의 디버그 게이트에서(DebugStop) — 진행 중 스텝은 끝까지 간다.
// 멈춤(05): 한 스텝씩(스텝 앞)·실패에서(실패 직후) paused 를 보내고 계속·다음 스텝·중지를 기다린다.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { APP_NOTES_DIR, createAppNotes } from '@sinclair/agent';
import type { RecheckedTest } from '@sinclair/explorer';
import { traceFileOfKey, type Engine, type RunEvent, type SemanticNode, type StepRecorded } from '@sinclair/protocol';
import { collectTests, createHttpCacheStore, runTests, DebugStop, type RunOptions, type TestResult } from '@sinclair/runner';
import { resolveInside } from '../main/test-files.ts';
import type { SessionAgent } from './sessions.ts';
import type { TestRunEvent, TestRunResultView } from '../shared/studio-ipc.ts';

export type { TestRunEvent } from '../shared/studio-ipc.ts';

export interface TestRunDeps {
  engineFor(deviceId: string): Promise<Engine>;
  /** 모델 실행기. 못 만들면 agent.act 를 쓰는 테스트만 blocked(설정)로 끝난다 — 결정적 테스트는 그대로 돈다 */
  agent(): Promise<SessionAgent>;
  emit(runId: string, ev: TestRunEvent): void;
}
export interface TestRunStart { deviceId: string; testsDir: string; /** 여럿이면 그 순서로 */ file: string | readonly string[]; only?: string[]; traceDir: string; controlPlane?: string; /** 스텝마다 앞에서 멈춤 */ stepMode?: boolean; /** 실패 직후 멈춤 */ pauseOnFailure?: boolean; /** 끝난 테스트마다 화면의 판정(변경 영향). 마지막으로 남긴 화면을 준다 */ recheck?: (test: FinishedTest, last: LastScreen | undefined) => RecheckedTest | undefined }
/** 끝난 시도에서 판정에 쓰는 것. 실행이 끝나기를 기다리지 않고 러너 이벤트에서 모은다 */
export type FinishedTest = Pick<TestResult, 'name' | 'result' | 'errorCode' | 'appCrash' | 'steps' | 'artifacts'>;
/** 시도가 마지막으로 남긴 화면. app 은 실패한 자리에서 앞에 있던 앱 */
export interface LastScreen { root: SemanticNode; app?: string }

/** 화면으로 보내는 오류 글자 상한(러너 트레이스와 같은 값) */
const ERROR_MAX = 2000;

async function lastScreen(runDir: string, t: FinishedTest): Promise<LastScreen | undefined> {
  const at = t.artifacts.flatMap((a) => (a.kind === 'trace' && a.key.endsWith('.tree.json') ? [traceFileOfKey(a.key)!] : [])).at(-1);
  // 마지막 스텝의 화면을 못 남겼으면 그 앞의 것으로 판정하지 않는다
  if (!at || at.file !== `${String(t.steps.length - 1).padStart(3, '0')}.tree.json`) return undefined;
  return JSON.parse(await fs.readFile(path.join(runDir, at.attemptId, at.file), 'utf8')) as LastScreen;
}

export function createTestRunManager(deps: TestRunDeps) {
  interface RunState { stop: boolean; ac: AbortController; stepMode: boolean; release?: (() => void) | undefined }
  const runs = new Map<string, RunState>();
  let starting = false;
  /** 멈춤: 알리고 계속·다음 스텝·중지를 기다린다. 중지면 DebugStop */
  const pause = async (runId: string, state: RunState, ev: Extract<TestRunEvent, { type: 'paused' }>): Promise<void> => {
    deps.emit(runId, ev);
    await new Promise<void>((r) => { state.release = r; });
    state.release = undefined;
    if (state.stop) throw new DebugStop('Studio 에서 중지');
    deps.emit(runId, { type: 'resumed' });
  };
  return {
    async list(testsDir: string, file: string): Promise<Array<{ name: string; skip: boolean }>> {
      return (await collectTests([await resolveInside(testsDir, file)])).map(({ name, skip }) => ({ name, skip }));
    },
    /** 실행을 시작하고 곧바로 runId 를 돌려준다. 진행·끝은 emit 으로 */
    async start(input: TestRunStart): Promise<{ runId: string }> {
      // 자리는 첫 await 전에 잡는다: 그 사이에 온 두 번째 실행·세션 시작이 '비어 있음' 으로 통과하지 못하게(코드 리뷰 c2)
      if (runs.size > 0 || starting) throw new Error('이미 실행 중 — 끝나거나 중지한 뒤에');
      starting = true;
      let files: string[], engine: Engine, agent: SessionAgent | undefined;
      try {
        files = await Promise.all([input.file].flat().map((f) => resolveInside(input.testsDir, f))); // 폴더 밖이면 여기서 던진다
        engine = await deps.engineFor(input.deviceId);
        agent = await deps.agent().catch(() => undefined);
      } finally { starting = false; }
      const runId = randomUUID();
      const state: RunState = { stop: false, ac: new AbortController(), stepMode: input.stepMode === true };
      runs.set(runId, state);
      const runDir = path.join(input.traceDir, runId);
      // 판정은 시도가 끝날 때마다: 도는 동안에도 실패를 열어 볼 수 있다. 다시 시도하면 마지막 시도의 것이 남는다
      const attempts = new Map<string, FinishedTest>();
      const judged = new Map<string, Promise<Pick<TestRunResultView, 'recheck' | 'scenes'>>>();
      const judge = async (attemptId: string, t: FinishedTest): Promise<Pick<TestRunResultView, 'recheck' | 'scenes'>> => {
        let view: Pick<TestRunResultView, 'recheck' | 'scenes'> = {};
        try {
          const { recheck, scenes } = input.recheck!(t, await lastScreen(runDir, t)) ?? {};
          view = { ...(recheck ? { recheck } : {}), ...(scenes ? { scenes: { ...scenes, attemptId } } : {}) };
        } catch { /* 판정을 못 해도 결과는 그대로 알린다 */ }
        // 판정할 것이 없어도 알린다: 화면은 이것이 올 때까지 그 테스트가 끝났다고 하지 않는다
        deps.emit(runId, { type: 'judged', name: t.name, attemptId, ...view });
        return view;
      };
      const collect = (e: RunEvent): void => {
        if (e.type === 'attempt.started') attempts.set(e.attemptId, { name: e.testId, result: 'skipped', steps: [], artifacts: [] });
        const t = 'attemptId' in e ? attempts.get(e.attemptId) : undefined;
        if (!t) return;
        if (e.type === 'step.recorded') (t.steps as StepRecorded[]).push(e);
        if (e.type === 'attempt.finished') judged.set(t.name, judge(e.attemptId, { ...t, result: e.result, artifacts: e.artifacts, ...(e.errorCode ? { errorCode: e.errorCode } : {}), ...(e.appCrash ? { appCrash: e.appCrash } : {}) }));
      };
      const options: RunOptions = {
        engine, runId, deviceId: input.deviceId,
        ...(input.only?.length ? { only: input.only } : {}),
        // 앱 노트는 노드에서 돌 때와 같은 자리(테스트 폴더의 app-notes/)에서
        ...(agent ? { agent: { ...agent, appNotes: createAppNotes(path.join(input.testsDir, APP_NOTES_DIR)) } } : {}),
        ...(input.controlPlane ? { cache: { store: createHttpCacheStore(input.controlPlane) } } : {}),
        trace: { dir: input.traceDir, mode: 'on' },
        signal: state.ac.signal,
        reporter: { onEvent: (event: RunEvent) => { deps.emit(runId, { type: 'event', event }); if (input.recheck) collect(event); } },
        debug: {
          beforeStep: async (st) => {
            if (state.stop) throw new DebugStop('Studio 에서 중지');
            if (state.stepMode) await pause(runId, state, { type: 'paused', reason: 'step', at: { testId: st.testId, attemptNo: st.attemptNo, stepIndex: st.stepIndex, kind: st.kind, instruction: st.instruction } });
          },
          ...(input.pauseOnFailure ? { onFailure: async (f) => {
            if (state.stop) return;
            await pause(runId, state, { type: 'paused', reason: 'failure', at: { testId: f.testId, attemptNo: f.attemptNo, error: f.error.slice(0, ERROR_MAX), ...(f.line !== undefined ? { line: f.line } : {}), ...(f.stepIndex !== undefined ? { stepIndex: f.stepIndex } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.instruction ? { instruction: f.instruction } : {}) } });
          } } : {}),
        },
      };
      void runTests(files, options).then(async (report) => {
        const views = await Promise.all(report.tests.map((t) => judged.get(t.name)));
        deps.emit(runId, {
          type: 'done', cancelled: report.cancelled !== undefined, summary: report.summary, traceDir: runDir,
          tests: report.tests.map((t, i) => ({ name: t.name, result: t.result, attempts: t.attempts, durationMs: t.durationMs, ...(t.errorCode ? { errorCode: t.errorCode } : {}), ...(t.line !== undefined ? { line: t.line } : {}), ...(t.error ? { error: t.error.slice(0, ERROR_MAX) } : {}), ...views[i] })),
          ...(report.warnings?.length ? { warnings: report.warnings } : {}),
        });
      }, (err: unknown) => { deps.emit(runId, { type: 'error', message: err instanceof Error ? err.message : String(err) }); })
        .finally(() => { runs.delete(runId); });
      return { runId };
    },
    /** 다음 스텝 앞에서 멈추고 남은 테스트는 돌지 않는다 */
    stop(runId: string): void {
      const r = runs.get(runId);
      if (!r) return;
      r.stop = true;
      r.ac.abort(new Error('Studio 에서 중지'));
      r.release?.(); // 멈춰 있으면 그 자리에서 끝낸다
    },
    /** 멈춘 실행: continue 면 한 스텝씩을 끄고 끝까지, step 이면 다음 스텝 앞에서 다시 멈춘다 */
    resume(runId: string, mode: 'continue' | 'step'): void {
      const r = runs.get(runId);
      if (!r?.release) return;
      r.stepMode = mode === 'step';
      r.release();
    },
    busy(): boolean { return runs.size > 0 || starting; },
  };
}
