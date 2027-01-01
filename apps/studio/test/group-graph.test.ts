// @vitest-environment node
// 비슷한 화면 묶기(spec 0008): 묶은 것은 새 폴더의 사본이고, 원래 폴더는 한 글자도 바뀌지 않는다. 묶은 것에서도 이어서 탐색과 '여기부터 탐색' 이 된다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ScreenGraph } from '@sinclair/protocol';
import { FoodTruckApp } from '@sinclair/explorer/testing/food-truck';
import { createExplorationManager } from '../src/worker/explorations.ts';
import { createGraphReader } from '../src/worker/graph-reader.ts';
import { groupGraph } from '../src/worker/group-graph.ts';
import type { ExploreEvent } from '../src/shared/studio-ipc.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

const PNG = (id: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(id)]);
const OLD = '20260101-000000-aaaaaa';
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-group-'));
  const graph = JSON.parse(fs.readFileSync(new URL('../../../packages/explorer/test/fixtures/food-truck-before-grouping.json', import.meta.url), 'utf8')) as ScreenGraph;
  const dir = path.join(root, OLD), from = graph.moves[0]!;
  fs.mkdirSync(path.join(dir, 'screens'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'logs'));
  for (const s of graph.screens) { s.screenshot = `screens/${s.id}.png`; fs.writeFileSync(path.join(dir, s.screenshot), PNG(s.id)); }
  graph.problems = [{ kind: 'crash', by: 'record', from: from.from, action: from.action, summary: '지어낸 오류', log: 'logs/p1.txt', count: 1 }];
  fs.writeFileSync(path.join(dir, 'logs/p1.txt'), '스택');
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(graph));
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
/** 폴더의 모든 파일과 내용 */
const all = (id: string): Record<string, string> => Object.fromEntries((fs.readdirSync(path.join(root, id), { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => { const p = path.join(f.parentPath, f.name); return [path.relative(path.join(root, id), p), fs.readFileSync(p).toString('base64')]; }).sort());
const saved = (id: string): ScreenGraph => JSON.parse(fs.readFileSync(path.join(root, id, 'graph.json'), 'utf8')) as ScreenGraph;

describe('비슷한 화면 묶기', () => {
  it('새 폴더에 묶은 사본을 만들고 원래 것은 그대로 둔다. 목록은 묶으면 몇 개가 되는지 말한다', async () => {
    const was = all(OLD), reader = createGraphReader();
    expect((await reader.list(root)).map((g) => [g.id, g.screens, g.grouped])).toEqual([[OLD, 26, 19]]);
    const { id } = await groupGraph(root, OLD);
    expect(all(OLD)).toEqual(was);
    const list = await reader.list(root);
    expect(list.map((g) => [g.id, g.screens, g.grouped])).toEqual(expect.arrayContaining([[OLD, 26, 19], [id, 19, undefined]]));
    const { handle, graph } = await reader.load(path.join(root, id));
    for (const s of graph.screens) expect((await reader.shot(handle, s.id))?.data, s.id).toBe(PNG(s.id).toString('base64'));
    expect(await reader.log(handle, 0)).toBe('스택');
  });

  it('묶을 것이 없으면 아무것도 만들지 않는다', async () => {
    const id = '20260102-000000-bbbbbb';
    fs.mkdirSync(path.join(root, id));
    fs.writeFileSync(path.join(root, id, 'graph.json'), shopGraphText());
    await expect(groupGraph(root, id)).rejects.toThrow('묶을 비슷한 화면이 없어요');
    expect(fs.readdirSync(root).sort()).toEqual([OLD, id]);
  });

  it('묶은 것에서 고른 화면부터 탐색하고, 이어서 탐색해도 사본이 다시 생기지 않는다', async () => {
    const { id } = await groupGraph(root, OLD);
    const run = async (input: { only?: string; steps?: number }) => {
      let end!: (e: ExploreEvent) => void;
      const finished = new Promise<ExploreEvent>((r) => { end = r; }), app = new FoodTruckApp();
      const m = createExplorationManager({ engineFor: async () => app, platformOf: async () => 'ios', settleMs: 0, walk: { waitMs: 200, passMs: 100 }, emit: (_id, e) => { if (e.type === 'done' || e.type === 'error') end(e); } });
      await m.start({ deviceId: 'D', app: app.appId, steps: 300, avoid: [], graphsDir: root, resume: id, ...input });
      return finished;
    };
    const before = saved(id), left = (g: ScreenGraph, s: string): number => { const x = g.screens.find((y) => y.id === s)!; return x.actions.filter((a) => !x.tried.includes(a.id)).length; };
    const menu = before.screens.find((s) => s.actions.some((a) => a.label === 'Star Sprinkles'))!;
    expect(left(before, menu.id)).toBeGreaterThan(0);
    expect(await run({ only: menu.id, steps: 6 })).toMatchObject({ type: 'done', steps: 6 });
    expect(saved(id).screens.find((s) => s.id === menu.id)!.tried.length).toBeGreaterThan(menu.tried.length);
    expect(await run({})).toMatchObject({ type: 'done', endedBy: 'done' });
    expect(saved(id).screens.filter((s) => s.actions.some((a) => a.label === 'Star Sprinkles')).map((s) => s.id)).toEqual([menu.id]);
  }, 60_000);
});
