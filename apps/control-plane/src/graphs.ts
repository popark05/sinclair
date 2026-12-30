// 화면 그래프 저장소(spec 0009): 노드가 올린 graph.json 과 화면 그림. 메모리 또는 디렉터리. id 는 내용의 해시라 같은 그래프를 다시 올려도 하나다.
// 그림은 그래프에 적힌 파일 이름이 아니라 화면 id 로 받고 준다 — 올라온 그래프의 경로로 파일을 열지 않는다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { GRAPH_ID, SCREEN_ID, screenOfTest, type CaseVerdict, type ScreenGraph } from '@sinclair/protocol';
import type { CycleStore } from './cycle-store.ts';
import { testHistory, type HistoryCell } from './insights.ts';
import type { EventStore } from './store.ts';

export interface GraphSummary { graphId: string; app: ScreenGraph['app']; screens: number; moves: number; steps: number; /** 마지막으로 올린 시각 */ uploadedAt: string }
export const summarizeGraph = (graphId: string, g: ScreenGraph, uploadedAt: string): GraphSummary => ({ graphId, app: g.app, screens: g.screens.length, moves: g.moves.length, steps: g.steps, uploadedAt });

export interface GraphStore {
  put(graphId: string, graph: ScreenGraph, uploadedAt: string): Promise<GraphSummary>;
  /** 최근에 올린 것부터 */
  list(): Promise<GraphSummary[]>;
  get(graphId: string): Promise<{ summary: GraphSummary; graph: ScreenGraph } | undefined>;
  putShot(graphId: string, screen: string, bytes: Uint8Array): Promise<void>;
  getShot(graphId: string, screen: string): Promise<Uint8Array | undefined>;
  /** 그림이 있는 화면 id */
  shots(graphId: string): Promise<string[]>;
}

/** 그림의 종류를 내용으로 정한다. 확장자나 보낸 쪽의 말은 믿지 않는다(서버가 그대로 되돌려 주므로) */
export function imageType(b: Uint8Array): 'image/png' | 'image/jpeg' | undefined {
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : undefined;
}

const newestFirst = (all: GraphSummary[]): GraphSummary[] => all.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.graphId.localeCompare(b.graphId));
/** 저장소가 마지막으로 지킨다: 폴더·파일 이름이 되는 값이다 */
function assertIds(graphId: string, screen?: string): void {
  if (!GRAPH_ID.test(graphId) || (screen !== undefined && !SCREEN_ID.test(screen))) throw new Error(`그래프·화면 id 가 올바르지 않음: ${graphId} ${screen ?? ''}`);
}

export function createMemoryGraphStore(): GraphStore {
  const graphs = new Map<string, { summary: GraphSummary; graph: ScreenGraph }>();
  const shots = new Map<string, Map<string, Uint8Array>>();
  return {
    async put(id, graph, at) { assertIds(id); const summary = summarizeGraph(id, graph, at); graphs.set(id, { summary, graph: structuredClone(graph) }); return summary; },
    async list() { return newestFirst([...graphs.values()].map((g) => g.summary)); },
    async get(id) { const g = graphs.get(id); return g && structuredClone(g); },
    async putShot(id, screen, bytes) { assertIds(id, screen); shots.set(id, (shots.get(id) ?? new Map<string, Uint8Array>()).set(screen, bytes)); },
    async getShot(id, screen) { return shots.get(id)?.get(screen); },
    async shots(id) { return [...(shots.get(id)?.keys() ?? [])]; },
  };
}

/** <dir>/<graphId>/{graph.json, summary.json, screens/<화면 id>}. summary 를 마지막에 써서, 목록에 보이는 그래프는 늘 읽을 수 있다 */
export function createFileGraphStore(dir: string): GraphStore {
  const at = (id: string, ...rest: string[]): string => path.join(dir, id, ...rest);
  const write = async (file: string, data: string | Uint8Array): Promise<void> => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file); // 쓰는 도중의 파일을 읽지 않게
  };
  const readSummary = async (id: string): Promise<GraphSummary | undefined> => fs.readFile(at(id, 'summary.json'), 'utf8').then((t) => JSON.parse(t) as GraphSummary, () => undefined);
  return {
    async put(id, graph, uploadedAt) {
      assertIds(id);
      const summary = summarizeGraph(id, graph, uploadedAt);
      await write(at(id, 'graph.json'), JSON.stringify(graph));
      await write(at(id, 'summary.json'), JSON.stringify(summary));
      return summary;
    },
    async list() {
      const ids = (await fs.readdir(dir).catch(() => [])).filter((d) => GRAPH_ID.test(d));
      return newestFirst((await Promise.all(ids.map(readSummary))).filter((s) => s !== undefined));
    },
    async get(id) {
      if (!GRAPH_ID.test(id)) return undefined;
      const summary = await readSummary(id);
      return summary && { summary, graph: JSON.parse(await fs.readFile(at(id, 'graph.json'), 'utf8')) as ScreenGraph };
    },
    async putShot(id, screen, bytes) { assertIds(id, screen); await write(at(id, 'screens', screen), bytes); },
    async getShot(id, screen) {
      if (!GRAPH_ID.test(id) || !SCREEN_ID.test(screen)) return undefined;
      return fs.readFile(at(id, 'screens', screen)).then((b) => new Uint8Array(b), () => undefined);
    },
    async shots(id) { return GRAPH_ID.test(id) ? (await fs.readdir(at(id, 'screens')).catch(() => [])).filter((f) => SCREEN_ID.test(f)) : []; },
  };
}

/** 화면 하나의 최근 결과: 그 화면의 테스트가 결과를 낸 가장 최근 Cycle 의 칸들(타깃마다 하나) */
export interface ScreenResult { /** 칸들 중 가장 나쁜 것 */ verdict: CaseVerdict; testId: string; cells: HistoryCell[] }
/** 나쁜 것부터: 한 기기에서만 실패해도 실패로 보인다 */
const WORST: CaseVerdict[] = ['failed', 'blocked', 'passed-flaky', 'passed', 'waived', 'skipped'];

/** 최근 limit 개 Cycle 에서, 이 그래프로 만든 테스트(`@graph-<id> @screen-<화면>`)의 결과를 화면마다 모은다 */
export async function graphResults(events: EventStore, cycles: CycleStore, graphId: string, limit: number): Promise<Record<string, ScreenResult>> {
  const newest = new Map<string, { testId: string; cells: HistoryCell[] }>();
  const history = await testHistory(events, cycles, { limit });
  const order = new Map(history.cycles.map((c, i) => [c.cycleId, i]));
  for (const t of history.tests) {
    const of = screenOfTest(t.testId);
    const last = t.cells.at(-1); // 칸은 오래된 Cycle 부터다
    if (of?.graphId !== graphId || !last) continue;
    // 제목이 바뀐 테스트가 같은 화면을 가리킬 수 있다: 더 최근 것
    const known = newest.get(of.screen);
    if (known && order.get(known.cells[0]!.cycleId)! > order.get(last.cycleId)!) continue;
    newest.set(of.screen, { testId: t.testId, cells: t.cells.filter((c) => c.cycleId === last.cycleId) });
  }
  return Object.fromEntries([...newest].map(([screen, r]) => [screen, { verdict: WORST.find((v) => r.cells.some((c) => c.verdict === v))!, ...r }]));
}
