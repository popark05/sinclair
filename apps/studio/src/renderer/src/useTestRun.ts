// Studio 실행 상태(studio-2 04): 시작·중지와 작업 프로세스가 흘리는 test-run 이벤트를 스텝 줄·결과로.
// 시작 응답(runId)보다 이벤트가 먼저 올 수 있다(러너가 곧바로 run.started 를 낸다) — 시작하는 동안 온 이벤트는 쌓아 두었다가 그 runId 것만 되돌린다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AttemptResult } from '@sinclair/protocol';
import type { StudioApi, StudioEvent, TestRunEvent, TestRunResultView } from '../../shared/studio-ipc.ts';

/** 끝난 시도의 결과와 까닭(오류 코드). 변경 영향에서 돌린 것이면 판정이 뒤따라온다 */
export interface LiveResult extends Pick<TestRunResultView, 'recheck' | 'scenes'> { result: AttemptResult; errorCode?: string; /** 판정까지 끝났다 */ judged?: true }
export interface RunStepRow { key: string; testId?: string; attemptNo?: number; kind: string; instruction: string; durationMs?: number; failed: boolean; header?: boolean; /** 시도의 머리 줄: 러너가 알린 그 시도의 결과. 아직 돌면 없다 */ attemptId?: string; ended?: LiveResult }
export interface TestRunState { runId?: string; running: boolean; rows: RunStepRow[]; done?: Extract<TestRunEvent, { type: 'done' }>; error?: string; /** 멈춤(05): 어디서·왜 */ paused?: Extract<TestRunEvent, { type: 'paused' }> | undefined }

/** 도는 동안 이미 끝난 테스트의 결과(러너가 알린 것만. 짐작하지 않는다)와 지금 도는 테스트. 다시 시도하면 마지막 시도의 것 */
export function liveOf({ running, rows }: TestRunState): { at?: string | undefined; ended: ReadonlyMap<string, LiveResult> } {
  const ended = new Map<string, LiveResult>();
  let at: string | undefined;
  if (running) for (const { header, testId = '', ended: r } of rows) {
    if (!header) continue;
    at = r ? undefined : testId;
    // 중지해서 돌지 않은 것은 결과가 아니다
    if (r && r.errorCode !== 'cancelled' && r.errorCode !== 'stopped') ended.set(testId, r); else ended.delete(testId);
  }
  return { at, ended };
}

export function useTestRun(api: StudioApi) {
  const [state, setState] = useState<TestRunState>({ running: false, rows: [] });
  const current = useRef<string | undefined>(undefined);
  const starting = useRef(false);
  const early = useRef<Array<Extract<StudioEvent, { kind: 'test-run' }>>>([]);

  const apply = useCallback((payload: TestRunEvent) => {
    setState((s) => {
      if (payload.type === 'error') return { ...s, running: false, paused: undefined, error: payload.message };
      if (payload.type === 'done') return { ...s, running: false, paused: undefined, done: payload };
      if (payload.type === 'paused') return { ...s, paused: payload };
      if (payload.type === 'resumed') return { ...s, paused: undefined };
      if (payload.type === 'judged') {
        const { attemptId, recheck, scenes } = payload;
        return { ...s, rows: s.rows.map((r) => (r.header && r.attemptId === attemptId && r.ended ? { ...r, ended: { ...r.ended, judged: true as const, ...(recheck ? { recheck } : {}), ...(scenes ? { scenes } : {}) } } : r)) };
      }
      const e = payload.event;
      if (e.type === 'attempt.started') return { ...s, rows: [...s.rows, { key: e.eventId, attemptId: e.attemptId, testId: e.testId, attemptNo: e.attemptNo, kind: 'test', instruction: e.testId, failed: false, header: true }] };
      if (e.type === 'attempt.finished') {
        const ended: LiveResult = { result: e.result, ...(e.errorCode ? { errorCode: e.errorCode } : {}) };
        return { ...s, rows: s.rows.map((r) => (r.header && r.attemptId === e.attemptId ? { ...r, ended } : r)) };
      }
      if (e.type === 'step.recorded') {
        const instruction = e.instruction ?? '';
        return { ...s, rows: [...s.rows, { key: e.eventId, kind: e.kind, instruction, durationMs: e.durationMs, failed: instruction.includes('→ 실패') }] };
      }
      return s;
    });
  }, []);

  useEffect(() => (!api.testRun ? undefined : api.onEvent((ev) => {
    if (ev.kind !== 'test-run') return;
    if (current.current === ev.runId) apply(ev.payload);
    else if (starting.current) early.current.push(ev);
  })), [api, apply]);

  const start = useCallback(async (input: { deviceId: string; file: string; only?: string[]; stepMode?: boolean; pauseOnFailure?: boolean } | (() => Promise<{ runId: string }>)): Promise<void> => {
    starting.current = true;
    early.current = [];
    setState({ running: true, rows: [] });
    try {
      const { runId } = await (typeof input === 'function' ? input() : api.testRun!.start(input));
      current.current = runId;
      setState((s) => ({ ...s, runId }));
      for (const ev of early.current) if (ev.runId === runId) apply(ev.payload);
    } catch (err) {
      setState({ running: false, rows: [], error: err instanceof Error ? err.message : String(err) });
    } finally { starting.current = false; early.current = []; }
  }, [api, apply]);

  const stop = useCallback(async (): Promise<void> => { if (current.current) await api.testRun!.stop(current.current); }, [api]);
  const resume = useCallback(async (mode: 'continue' | 'step'): Promise<void> => { if (current.current) await api.testRun!.resume(current.current, mode); }, [api]);
  return { state, start, stop, resume };
}
