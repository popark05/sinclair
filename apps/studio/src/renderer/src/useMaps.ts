// 지도 탭의 지도: 목록, 연 지도, 탐색하는 동안 따라 그리기, 화면 그림. 파일은 작업 프로세스가 읽고, 여기는 손잡이로 받는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { screenOfTest } from '@sinclair/protocol';
import type { TestState } from '@sinclair/ui';
import type { GraphLoad, GraphShotView, GraphSummaryView, StudioApi } from '../../shared/studio-ipc.ts';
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

/** 받은 그림의 주소. 다 쓰면 URL.revokeObjectURL 로 놓는다 */
export const urlOf = (shot: GraphShotView): string => URL.createObjectURL(new Blob([bytesOf(shot.data)], { type: shot.type }));

/** 카드에 쓰는 그림의 폭. 카드에서 그림의 폭은 160 이라, 2배 화면에서 1.5배로 확대할 때까지 또렷하다(ScreenMap 은 그보다 크게 보면 원본을 쓴다) */
const SMALL_WIDTH = 480;
/** PNG 머리에 적힌 폭. PNG 가 아니면 모른다 */
const pngWidth = (b: Uint8Array<ArrayBuffer>): number | undefined => (b.length > 24 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? new DataView(b.buffer).getUint32(16) : undefined);
/** 카드에 쓸 작은 그림. 폰 화면의 원본(4백만 점)을 그대로 쓰면 확대할 때마다 다시 풀어 줄이느라 끊기고 한 장이 16MB 를 차지한다. 이미 작거나 줄일 수 없으면 undefined */
async function shrink(blob: Blob, width: number | undefined): Promise<Blob | undefined> {
  if ((width !== undefined && width <= SMALL_WIDTH) || typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return undefined;
  try {
    const small = await createImageBitmap(blob, { resizeWidth: SMALL_WIDTH, resizeQuality: 'medium' });
    const canvas = new OffscreenCanvas(small.width, small.height);
    canvas.getContext('2d')!.drawImage(small, 0, 0);
    small.close();
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  } catch { return undefined; }
}

export interface Shots { /** 원본 */ urls: Readonly<Record<string, string>>; /** 카드에 쓰는 작은 그림. 줄이지 않은 것은 원본과 같다 */ small: Readonly<Record<string, string>> }
const NO_SHOTS: Shots = { urls: {}, small: {} };
/** 그림이 올 때마다 다시 그리지 않고 이만큼 모아서 보인다 */
const SHOW_EVERY_MS = 100;
interface Made { of: string; urls: Map<string, string>; small: Map<string, string>; /** 모아 둔 것을 보일 때 */ due?: ReturnType<typeof setTimeout> | undefined }
const nothing = (of: string): Made => ({ of, urls: new Map(), small: new Map() });
const release = (m: Made): void => { clearTimeout(m.due); for (const u of new Set([...m.urls.values(), ...m.small.values()])) URL.revokeObjectURL(u); };

/** 연 지도의 화면 그림을 하나씩 받아 주소로. 같은 지도가 자라는 동안은 받은 것을 두고, 다른 지도를 열면 놓는다 */
export function useShots(api: StudioApi, open: OpenMap | undefined): Shots {
  const [shots, setShots] = useState<Shots>(NO_SHOTS);
  const made = useRef<Made>(nothing(''));
  useEffect(() => {
    const of = open ? open.id || open.handle : '';
    if (made.current.of !== of) {
      release(made.current);
      made.current = nothing(of);
      setShots(NO_SHOTS);
    }
    if (!open) return;
    const mine = made.current;
    let alive = true;
    const waiting = open.graph.screens.filter((s) => s.screenshot && !mine.urls.has(s.id)).map((s) => s.id);
    const work = async (): Promise<void> => {
      for (let id = waiting.shift(); id !== undefined && alive; id = waiting.shift()) {
        const shot = await api.graphs!.shot(open.handle, id).catch(() => null); // 못 읽은 그림은 '그림 없음'
        if (!shot || !alive) continue;
        const bytes = bytesOf(shot.data), original = new Blob([bytes], { type: shot.type }), small = await shrink(original, pngWidth(bytes));
        // 줄이는 사이 지도가 자랐으면(alive 가 아니어도) 받은 것을 쓰고, 다른 지도를 열었으면 버린다
        if (made.current !== mine || mine.urls.has(id)) continue;
        const url = URL.createObjectURL(original);
        mine.urls.set(id, url);
        mine.small.set(id, small ? URL.createObjectURL(small) : url);
        mine.due ??= setTimeout(() => { mine.due = undefined; setShots({ urls: Object.fromEntries(mine.urls), small: Object.fromEntries(mine.small) }); }, SHOW_EVERY_MS);
      }
    };
    void Promise.all(Array.from({ length: SHOTS_AT_ONCE }, work));
    return () => { alive = false; };
  }, [api, open]);
  useEffect(() => () => { release(made.current); made.current = nothing(''); }, []);
  return shots;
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
