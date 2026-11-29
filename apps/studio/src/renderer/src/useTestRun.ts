// Studio 실행 상태(studio-2 04): 시작·중지와 작업 프로세스가 흘리는 test-run 이벤트를 스텝 줄·결과로.
// 시작 응답(runId)보다 이벤트가 먼저 올 수 있다(러너가 곧바로 run.started 를 낸다) — 시작하는 동안 온 이벤트는 쌓아 두었다가 그 runId 것만 되돌린다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioApi, StudioEvent, TestRunEvent } from '../../shared/studio-ipc.ts';

export interface RunStepRow { key: string; testId?: string; attemptNo?: number; kind: string; instruction: string; durationMs?: number; failed: boolean; header?: boolean }
export interface TestRunState { runId?: string; running: boolean; rows: RunStepRow[]; done?: Extract<TestRunEvent, { type: 'done' }>; error?: string }

export function useTestRun(api: StudioApi) {
  const [state, setState] = useState<TestRunState>({ running: false, rows: [] });
  const current = useRef<string | undefined>(undefined);
  const starting = useRef(false);
  const early = useRef<Array<Extract<StudioEvent, { kind: 'test-run' }>>>([]);

  const apply = useCallback((payload: TestRunEvent) => {
    setState((s) => {
      if (payload.type === 'error') return { ...s, running: false, error: payload.message };
      if (payload.type === 'done') return { ...s, running: false, done: payload };
      const e = payload.event;
      if (e.type === 'attempt.started') return { ...s, rows: [...s.rows, { key: e.eventId, testId: e.testId, attemptNo: e.attemptNo, kind: 'test', instruction: e.testId, failed: false, header: true }] };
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

  const start = useCallback(async (input: { deviceId: string; file: string; only?: string[] }): Promise<void> => {
    starting.current = true;
    early.current = [];
    setState({ running: true, rows: [] });
    try {
      const { runId } = await api.testRun!.start(input);
      current.current = runId;
      setState((s) => ({ ...s, runId }));
      for (const ev of early.current) if (ev.runId === runId) apply(ev.payload);
    } catch (err) {
      setState({ running: false, rows: [], error: err instanceof Error ? err.message : String(err) });
    } finally { starting.current = false; early.current = []; }
  }, [api, apply]);

  const stop = useCallback(async (): Promise<void> => { if (current.current) await api.testRun!.stop(current.current); }, [api]);
  return { state, start, stop };
}
