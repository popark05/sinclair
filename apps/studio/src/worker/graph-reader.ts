// 화면 그래프 읽기(studio-graph 02): Studio 가 탐색한 그래프 목록, 그래프 하나(형식 검사를 지난 것만), 화면 그림 하나씩.
// 손잡이(handle)로 연 폴더만, 그래프에 적힌 그 화면의 그림만 읽는다(렌더러는 경로를 정하지 못한다).
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { groupCopies, whyNotResume } from '@sinclair/explorer';
import { countsOf, graphId, readScreenGraph } from '@sinclair/screen-graph';
import type { ScreenGraph } from '@sinclair/protocol';
import type { GraphLoad, GraphShotView, GraphSummaryView } from '../shared/studio-ipc.ts';

/** 목록에 보이는 최근 그래프 수 */
export const GRAPHS_LISTED = 50;
/** 기억하는 손잡이 수 */
export const GRAPH_HANDLES = 5;
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_SHOT_BYTES = 20 * 1024 * 1024;
const NAME = /^[\w-]{1,64}$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]), JPEG = Buffer.from([0xff, 0xd8, 0xff]);

/** 그래프 폴더 하나. 형식 검사를 지난 것만 */
export async function readGraphDir(dir: string): Promise<ScreenGraph> {
  const text = await fs.readFile(path.join(dir, 'graph.json'), 'utf8').catch(() => { throw new Error(`그래프가 없음: ${path.join(dir, 'graph.json')}`); });
  const r = readScreenGraph(text);
  if (!r.ok) throw new Error(`그래프를 읽지 못함: ${r.errors.slice(0, 3).join('; ')}`);
  return r.value;
}
const summaryOf = (id: string, g: ScreenGraph, at: string): GraphSummaryView => {
  const { screens, moves, untried, outOfReach } = countsOf(g), { platform, id: appId } = g.app, grouped = groupCopies(g)?.graph.screens.length;
  return { id, graphId: graphId(g), app: g.app.name ?? appId ?? id, platform, screens, moves, steps: g.steps, at, ...(appId && !whyNotResume(g, { platform, app: appId }) ? { resume: { appId, untried, outOfReach } } : {}), ...(grouped ? { grouped } : {}) };
};

/** 그래프 폴더 안의 파일. 없거나 너무 크면 undefined. 형식 검사가 상대 경로만 받지만, 링크로 폴더 밖을 가리킬 수도 있다 */
export async function inside(dir: string, rel: string, max: number): Promise<Buffer | undefined> {
  const [root, file] = await Promise.all([fs.realpath(dir), fs.realpath(path.join(dir, rel)).catch(() => undefined)]);
  if (!file) return undefined;
  if (!file.startsWith(root + path.sep)) throw new Error('그래프 폴더 밖의 파일은 읽지 않음');
  return (await fs.stat(file)).size > max ? undefined : fs.readFile(file);
}

export function createGraphReader() {
  const opened = new Map<string, { dir: string; graph: ScreenGraph; shots: Map<string, string> }>();
  return {
    /** 최근에 고친 것부터(이어서 한 옛 그래프가 위로 온다). 읽지 못하는 것은 건너뛴다 */
    async list(root: string): Promise<GraphSummaryView[]> {
      const names = (await fs.readdir(root).catch(() => [])).filter((n) => NAME.test(n)).sort().reverse().slice(0, GRAPHS_LISTED);
      const all = await Promise.all(names.map(async (id): Promise<GraphSummaryView | undefined> => {
        try {
          return summaryOf(id, await readGraphDir(path.join(root, id)), (await fs.stat(path.join(root, id, 'graph.json'))).mtime.toISOString());
        } catch { return undefined; }
      }));
      return all.filter((x) => x !== undefined).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
    },
    async load(dir: string): Promise<GraphLoad> {
      const graph = await readGraphDir(dir);
      const handle = randomUUID();
      opened.set(handle, { dir, graph, shots: new Map(graph.screens.flatMap((s) => (s.screenshot ? [[s.id, s.screenshot]] : []))) });
      while (opened.size > GRAPH_HANDLES) opened.delete(opened.keys().next().value!);
      return { handle, graphId: graphId(graph), graph };
    },
    /** 연 그래프. 손잡이가 오래됐으면 던진다 */
    graph(handle: string): ScreenGraph {
      const g = opened.get(handle);
      if (!g) throw new Error('열린 그래프가 아님 — 그래프를 다시 열고 화면을 고른다');
      return g.graph;
    },
    /** 그림 파일이 없으면 null(그림만 지운 폴더도 지도는 보인다) */
    async shot(handle: string, screen: string): Promise<GraphShotView | null> {
      const g = opened.get(handle);
      if (!g) throw new Error('열린 그래프가 아님 — 다시 연다');
      const rel = g.shots.get(screen);
      if (!rel) return null;
      const data = await inside(g.dir, rel, MAX_SHOT_BYTES);
      if (!data) return null;
      const type = data.subarray(0, 4).equals(PNG) ? 'image/png' : data.subarray(0, 3).equals(JPEG) ? 'image/jpeg' : undefined;
      return type ? { type, data: data.toString('base64') } : null;
    },
    /** 그 오류의 기록. 기록을 남기지 않았거나 파일을 지웠으면 null */
    async log(handle: string, problem: number): Promise<string | null> {
      const g = opened.get(handle);
      if (!g) throw new Error('열린 그래프가 아님 — 다시 연다');
      const rel = g.graph.problems?.[problem]?.log;
      return (rel ? await inside(g.dir, rel, MAX_LOG_BYTES) : undefined)?.toString('utf8') ?? null;
    },
  };
}
