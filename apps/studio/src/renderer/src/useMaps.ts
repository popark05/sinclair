// 지도 탭의 지도: 목록, 연 지도, 탐색하는 동안 따라 그리기, 화면 그림. 파일은 작업 프로세스가 읽고, 여기는 손잡이로 받는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { screenOfTest } from '@sinclair/protocol';
import type { TestState } from '@sinclair/ui';
import type { GraphLoad, GraphSummaryView, StudioApi } from '../../shared/studio-ipc.ts';
import type { Problem } from './problem.tsx';

/** 그림을 한꺼번에 읽지 않는다(하나가 수 MB) */
const SHOTS_AT_ONCE = 4;
/** 탐색하는 동안 지도를 다시 읽는 간격 */
const FOLLOW_MS = 700;
/** 태그를 찾아 읽는 테스트 파일 수의 상한 */
const MAX_TEST_FILES = 200;

/** id 는 목록의 것. 폴더에서 연 지도는 빈 글 */
export interface OpenMap extends GraphLoad { id: string }

export function useMaps(api: StudioApi, active: boolean) {
  const graphs = api.graphs;
  const [items, setItems] = useState<GraphSummaryView[]>();
  const [open, setOpen] = useState<OpenMap>();
  const [problem, setProblem] = useState<Problem>();
  /** 늦게 온 앞의 답이 나중에 고른 것을 덮지 않게 */
  const turn = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    if (!graphs) return;
    try { setItems(await graphs.list()); } catch (e) { setItems((l) => l ?? []); setProblem({ title: '탐색한 화면 흐름의 목록을 읽지 못했어요', error: e }); }
  }, [graphs]);
  // 탭이 보일 때마다 다시 읽는다(그 사이 CLI 가 만든 것)
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);

  const load = useCallback(async (id: string, read: () => Promise<GraphLoad | null>): Promise<OpenMap | undefined> => {
    const mine = ++turn.current;
    setProblem(undefined);
    try {
      const g = await read();
      if (!g || mine !== turn.current) return undefined;
      const opened = { ...g, id };
      setOpen(opened);
      return opened;
    } catch (e) { if (mine === turn.current) setProblem({ title: '화면 흐름을 열지 못했어요', error: e }); return undefined; }
  }, []);
  const show = useCallback((id: string) => load(id, () => graphs!.load(id)), [load, graphs]);
  const openDir = useCallback(() => load('', () => graphs!.openDir()), [load, graphs]);
  const clear = useCallback((): void => { turn.current++; setOpen(undefined); }, []);

  /** 탐색이 고쳐 쓰는 지도를 따라 읽는다. 읽는 동안 더 나아갔으면 한 번 더 */
  const following = useRef<{ again: boolean }>(undefined);
  const follow = useCallback(async (id: string): Promise<void> => {
    if (following.current) { following.current.again = true; return; }
    const me = { again: false };
    following.current = me;
    do {
      me.again = false;
      const mine = turn.current;
      await graphs!.load(id).then((g) => { if (mine === turn.current) setOpen({ ...g, id }); }, () => { /* 아직 한 번도 저장하지 않았다 */ });
      await new Promise((r) => { setTimeout(r, FOLLOW_MS); });
    } while (me.again);
    following.current = undefined;
  }, [graphs]);

  return { items: items ?? [], listed: items !== undefined, open, problem, report: setProblem, dismiss: () => setProblem(undefined), refresh, show, openDir, clear, follow };
}

/** base64 를 바이트로. `Uint8Array.from(글, 함수)` 는 글자마다 함수를 불러 그림 하나(2MB)에 화면을 90ms 씩 멈춘다. 이것은 3ms 다 */
function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64), out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

/** 연 지도의 화면 그림을 하나씩 받아 주소로. 같은 지도가 자라는 동안은 받은 것을 두고, 다른 지도를 열면 놓는다 */
export function useShots(api: StudioApi, open: OpenMap | undefined): Readonly<Record<string, string>> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const made = useRef<{ of: string; urls: Map<string, string> }>({ of: '', urls: new Map() });
  useEffect(() => {
    const of = open ? open.id || open.handle : '';
    if (made.current.of !== of) {
      for (const u of made.current.urls.values()) URL.revokeObjectURL(u);
      made.current = { of, urls: new Map() };
      setUrls({});
    }
    if (!open) return;
    const mine = made.current;
    let alive = true;
    const waiting = open.graph.screens.filter((s) => s.screenshot && !mine.urls.has(s.id)).map((s) => s.id);
    const work = async (): Promise<void> => {
      for (let id = waiting.shift(); id !== undefined && alive; id = waiting.shift()) {
        const shot = await api.graphs!.shot(open.handle, id).catch(() => null); // 못 읽은 그림은 '그림 없음'
        if (!shot || !alive) continue;
        const url = URL.createObjectURL(new Blob([bytesOf(shot.data)], { type: shot.type }));
        mine.urls.set(id, url);
        setUrls((u) => ({ ...u, [id]: url }));
      }
    };
    void Promise.all(Array.from({ length: SHOTS_AT_ONCE }, work));
    return () => { alive = false; };
  }, [api, open]);
  useEffect(() => () => { for (const u of made.current.urls.values()) URL.revokeObjectURL(u); }, []);
  return urls;
}

/** Studio 에서 돌린 테스트의 마지막 결과. runId 가 있으면 이번에 켠 뒤 돌린 것이라 트레이스를 열 수 있다 */
export type TestResults = Readonly<Record<string, { passed: boolean; runId?: string }>>;
const RESULTS_KEY = 'sinclair.screen-tests', MAX_RESULTS = 500;
/** 화면별 테스트의 결과만 다음에 켤 때까지 기억한다 */
export function useTestResults() {
  const [results, setResults] = useState<TestResults>(() => { try { return Object.fromEntries((JSON.parse(localStorage.getItem(RESULTS_KEY) ?? '[]') as Array<[string, boolean]>).map(([n, passed]) => [n, { passed }])); } catch { return {}; } });
  const add = useCallback((runId: string | undefined, tests: ReadonlyArray<{ name: string; result: string }>): void => setResults((r) => {
    const next = { ...r, ...Object.fromEntries(tests.filter((t) => t.result !== 'skipped' && screenOfTest(t.name)).map((t) => [t.name, { passed: t.result === 'passed', ...(runId ? { runId } : {}) }])) };
    try { localStorage.setItem(RESULTS_KEY, JSON.stringify(Object.entries(next).slice(-MAX_RESULTS).map(([n, x]) => [n, x.passed]))); } catch { /* 기억하지 못해도 된다 */ }
    return next;
  }), []);
  return { results, add };
}

/** 이 지도로 만든 화면별 테스트(이름의 @screen-… @graph-…)의 상태. 테스트 폴더에 하나도 없으면 undefined */
export function useScreenTests(api: StudioApi, active: boolean, open: OpenMap | undefined, results: TestResults): { states: Record<string, TestState>; failedRun: Record<string, string> } | undefined {
  const [names, setNames] = useState<string[]>([]);
  const graphId = open?.graphId;
  useEffect(() => {
    if (!active || !api.tests || !graphId) return;
    let alive = true;
    void (async () => {
      const { files } = await api.tests!.list(), found: string[] = [];
      for (const f of files.slice(0, MAX_TEST_FILES)) {
        if (!alive) return;
        for (const m of (await api.tests!.read(f).catch(() => '')).matchAll(/@screen-\S+ @graph-[0-9a-f]{12}/g)) found.push(m[0]);
      }
      if (alive) setNames(found);
    })().catch(() => { /* 폴더를 읽지 못하면 테스트는 따지지 않는다. 까닭은 테스트 탭이 말한다 */ });
    return () => { alive = false; };
  }, [api, active, graphId]);
  if (!open || !graphId) return undefined;
  const screensOf = (list: readonly string[]): string[] => list.flatMap((n) => { const at = screenOfTest(n); return at?.graphId === graphId ? [at.screen] : []; });
  const made = new Set(screensOf(names));
  if (!made.size) return undefined;
  const states: Record<string, TestState> = Object.fromEntries(open.graph.screens.map((s) => [s.id, made.has(s.id) ? 'unknown' : 'none'])), failedRun: Record<string, string> = {};
  for (const [name, r] of Object.entries(results)) for (const s of screensOf([name])) if (made.has(s)) { states[s] = r.passed ? 'passed' : 'failed'; if (!r.passed && r.runId) failedRun[s] = r.runId; }
  return { states, failedRun };
}
