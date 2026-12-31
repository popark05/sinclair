// 끝난 세션이 지나간 화면을 같은 앱의 지도에 잇는다(spec 0008 "세션을 지도에"). 지도는 <graphsDir> 에서 가장 최근에 고친, 같은 앱·같은 화면 크기의 것. 없으면 새로 만든다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { appOfWalk, fitsSession, joinSession, type SessionWalk } from '@sinclair/explorer';
import type { GraphPlatform, ScreenGraph } from '@sinclair/protocol';
import type { SessionMapView } from '../shared/studio-ipc.ts';
import { newExploreId } from './explorations.ts';
import { graphWriter } from './graph-dir.ts';
import { readGraphDir } from './graph-reader.ts';

export interface SessionMapInput {
  graphsDir: string; platform: GraphPlatform; walk: SessionWalk;
  /** 세션이 띄운 앱(알면). 모르면 앞에 떠 있던 앱에서 안다 */
  app?: string | undefined;
  /** 홈 화면·시스템 앱인가 */
  isSystem?: (app: string) => boolean;
  mask?: (text: string) => string;
}
const originOf = (url: string): string | undefined => URL.parse(url)?.origin;

/** 이은 지도와 더한 수. 어느 앱인지 모르거나 남길 것이 없으면 undefined */
export async function mapSession({ graphsDir, platform, walk, app: given, isSystem, mask }: SessionMapInput): Promise<SessionMapView | undefined> {
  const app = given ?? appOfWalk(walk, isSystem);
  if (!app) return undefined;
  const found = await latest(graphsDir, (g) => {
    if (g.app.platform !== platform || !g.app.id || (platform === 'web' ? originOf(g.app.id) !== originOf(app) : g.app.id !== app)) return false;
    return fitsSession(g, walk, { platform, app: g.app.id });
  });
  const id = found?.id ?? newExploreId(), to = graphWriter(path.join(graphsDir, id));
  // 먼저 모아 두었다가, 남길 것이 있을 때만 쓴다: 화면 하나만 본 세션이 새 지도를 만들지 않게
  const files = new Map<string, string | Uint8Array>(), keep = async (p: string, data: string | Uint8Array): Promise<void> => { files.set(p, data); };
  const before = found?.graph.history.length ?? 0; // joinSession 은 받은 지도에 더한다
  const joined = await joinSession({ walk, platform, app: found?.graph.app.id ?? app, ...(found ? { graph: found.graph } : {}), ...(mask ? { mask } : {}), saveScreenshot: keep, saveLog: keep });
  if (!joined || (!found && !joined.moves)) return undefined;
  for (const [p, data] of files) await (typeof data === 'string' ? to.saveLog(p, data) : to.saveScreenshot(p, data));
  await to.save(joined.graph);
  return { graph: id, isNew: !found, passed: joined.passed, path: [before, joined.graph.history.length], screens: joined.screens, moves: joined.moves, problems: joined.problems };
}

/** 최근에 고친 것부터 보아 처음 맞는 지도. 읽지 못하는 폴더는 건너뛴다 */
async function latest(root: string, fits: (g: ScreenGraph) => boolean): Promise<{ id: string; graph: ScreenGraph } | undefined> {
  const names = await fs.readdir(root).catch(() => []);
  const dirs = (await Promise.all(names.map(async (id) => ({ id, at: await fs.stat(path.join(root, id, 'graph.json')).then((s) => s.mtimeMs, () => 0) })))).filter((d) => d.at).sort((a, b) => b.at - a.at);
  for (const { id } of dirs) {
    const graph = await readGraphDir(path.join(root, id)).catch(() => undefined);
    if (graph && fits(graph)) return { id, graph };
  }
  return undefined;
}
