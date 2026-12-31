// 탐색 상태(studio-graph 03): 시작·중지와 작업 프로세스가 흘리는 explore 이벤트를 수·로그·끝으로. 한 번에 하나만 돈다(작업 프로세스가 막는다).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExploreCounts, ExploreEvent, StudioApi, StudioEvent } from '../../shared/studio-ipc.ts';
import { ipcErrorMessage } from './labels.ts';

/** 보이는 로그 줄 수. 조작이 2000번이어도 화면이 무거워지지 않게 최근 것만 */
export const LOG_LINES = 200;
/** 이번 탐색이 만든 수. untried·problems 는 지도 전체의 것 */
export interface ExplorationState extends Required<ExploreCounts> {
  id?: string; running: boolean; stopping: boolean; max: number;
  /** 고른 화면으로 가는 중. at 은 지금 누르는 것 */
  going?: { at?: { step: number; total: number; label: string } };
  lines: Array<{ n: number; text: string }>;
  done?: Extract<ExploreEvent, { type: 'done' }>;
  error?: { message: string; saved: boolean };
}
const IDLE: ExplorationState = { running: false, stopping: false, max: 0, steps: 0, screens: 0, moves: 0, untried: 0, problems: 0, lines: [] };
const counts = ({ steps, screens, moves, untried = 0, problems = 0 }: ExploreCounts): Required<ExploreCounts> => ({ steps, screens, moves, untried, problems });

function next({ going, ...s }: ExplorationState, e: ExploreEvent): ExplorationState {
  switch (e.type) {
    case 'going': return { ...s, going: e.at ? { at: e.at } : {} };
    case 'arrived': return s;
    case 'log': return { ...s, ...(going ? { going } : {}), lines: [...s.lines, { n: (s.lines.at(-1)?.n ?? 0) + 1, text: e.line }].slice(-LOG_LINES) };
    case 'progress': return { ...s, ...counts(e) };
    case 'done': return { ...s, running: false, stopping: false, ...counts(e), done: e };
    case 'error': return { ...s, running: false, stopping: false, error: { message: e.message, saved: e.saved } };
  }
}

export function useExploration(api: StudioApi) {
  const [state, setState] = useState<ExplorationState>(IDLE);
  const current = useRef<string>(undefined);
  /** 시작 응답(id)보다 먼저 온 이벤트 */
  const early = useRef<Array<Extract<StudioEvent, { kind: 'explore' }>>>(undefined);

  useEffect(() => (!api.graphs ? undefined : api.onEvent((ev) => {
    if (ev.kind !== 'explore') return;
    if (current.current === ev.exploreId) setState((s) => next(s, ev.payload));
    else early.current?.push(ev);
  })), [api]);

  const start = useCallback(async (input: { deviceId: string; app: string; steps: number; avoid: string[]; resume?: string; only?: string }): Promise<void> => {
    early.current = [];
    current.current = undefined;
    setState({ ...IDLE, running: true, max: input.steps, ...(input.only !== undefined ? { going: {} } : {}) });
    try {
      const { exploreId } = await api.graphs!.explore(input);
      const before = early.current.filter((e) => e.exploreId === exploreId);
      current.current = exploreId;
      setState((s) => before.reduce<ExplorationState>((x, e) => next(x, e.payload), { ...s, id: exploreId }));
    } catch (err) {
      setState({ ...IDLE, error: { message: ipcErrorMessage(err), saved: false } });
    } finally { early.current = undefined; }
  }, [api]);
  const stop = useCallback(async (): Promise<void> => {
    if (!current.current) return;
    setState((s) => ({ ...s, stopping: s.running }));
    await api.graphs!.stop(current.current);
  }, [api]);
  return { state, start, stop };
}
