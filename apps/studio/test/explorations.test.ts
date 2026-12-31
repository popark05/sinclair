// @vitest-environment node
// 탐색 관리자(studio-graph 01): 흉내 낸 앱을 돌아 그래프 폴더를 남기고 진행·끝을 흘린다. 중지, 한 번에 하나, 앱이 안 뜨면 폴더를 두지 않음.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ButtonApp, DEMO } from '@sinclair/explorer/testing';
import { parseScreenGraph, type Engine } from '@sinclair/protocol';
import { createExplorationManager, newExploreId } from '../src/worker/explorations.ts';
import type { ExploreEvent } from '../src/shared/studio-ipc.ts';

let graphsDir: string;
beforeEach(() => { graphsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-graphs-')); });
afterEach(() => { fs.rmSync(graphsDir, { recursive: true, force: true }); });

function setup(engine: Engine = new ButtonApp(), onEvent?: (id: string, ev: ExploreEvent) => void) {
  const events: ExploreEvent[] = [];
  let finish!: (v: ExploreEvent) => void;
  const finished = new Promise<ExploreEvent>((r) => { finish = r; });
  const m = createExplorationManager({
    engineFor: async () => engine, platformOf: async (id) => ({ D: 'android', T: 'fuchsia' })[id], settleMs: 0,
    emit: (id, ev) => { events.push(ev); onEvent?.(id, ev); if (ev.type === 'done' || ev.type === 'error') finish(ev); },
  });
  const start = (over: Partial<Parameters<typeof m.start>[0]> = {}) => m.start({ deviceId: 'D', app: 'com.example.app', steps: 200, avoid: [], graphsDir, ...over });
  return { m, events, finished, start };
}
const saved = (id: string) => { const r = parseScreenGraph(JSON.parse(fs.readFileSync(path.join(graphsDir, id, 'graph.json'), 'utf8'))); if (!r.ok) throw new Error(r.errors.join('; ')); return r.value; };

describe('createExplorationManager', () => {
  it('다 돌면 CLI 와 같은 모양의 폴더(graph.json)를 남기고, 진행 수의 마지막이 그래프와 같다', async () => {
    const { m, events, finished, start } = setup();
    const { exploreId } = await start();
    expect(m.busy()).toBe(true);
    const end = await finished;
    const graph = saved(exploreId);
    expect(graph.screens).toHaveLength(Object.keys(DEMO).length);
    expect(end).toEqual({ type: 'done', endedBy: 'done', steps: graph.steps, screens: graph.screens.length, moves: graph.moves.length, problems: 1 }); // 제목뿐인 'Open source licenses' 는 빈 화면으로 짐작한다
    expect(graph.app).toMatchObject({ platform: 'android', id: 'com.example.app' });
    expect(events.filter((e) => e.type === 'log').length).toBeGreaterThan(5);
    const steps = events.flatMap((e) => (e.type === 'progress' ? [e.steps] : []));
    expect(steps).toEqual(steps.toSorted((a, b) => a - b));
    expect(m.busy()).toBe(false);
  });

  it('누르지 않을 버튼은 누르지 않는다', async () => {
    const { finished, start } = setup();
    const { exploreId } = await start({ avoid: ['settings'] });
    await finished;
    expect(saved(exploreId).screens.map((s) => s.title)).not.toContain('Settings');
  });

  it('중지하면 지금 조작까지만 하고, 그때까지의 그래프가 남는다', async () => {
    let stop = (): void => {};
    const { m, finished, start } = setup(new ButtonApp(), (id, ev) => { if (ev.type === 'progress' && ev.steps === 3) { stop = () => m.stop(id); stop(); } });
    const { exploreId } = await start();
    expect(await finished).toMatchObject({ type: 'done', endedBy: 'stopped', steps: 3 });
    expect(saved(exploreId).steps).toBe(3);
  });

  it('이어서: 같은 폴더의 지도에 더하고, 진행 수는 이번 것만 센다', async () => {
    const app = new ButtonApp();
    const first = setup(app);
    const { exploreId } = await first.start({ steps: 8 });
    expect(await first.finished).toMatchObject({ endedBy: 'budget', steps: 8, untried: expect.any(Number) });
    const before = saved(exploreId);
    const next = setup(app);
    expect(await next.start({ resume: exploreId })).toEqual({ exploreId });
    const end = await next.finished;
    const graph = saved(exploreId);
    expect(graph.screens).toHaveLength(Object.keys(DEMO).length);
    expect(graph.screens.slice(0, before.screens.length).map((s) => s.id)).toEqual(before.screens.map((s) => s.id));
    expect(end).toEqual({ type: 'done', endedBy: 'done', steps: graph.steps - 8, screens: graph.screens.length, moves: graph.moves.length, problems: 1 });
    expect(fs.readdirSync(graphsDir)).toEqual([exploreId]);
  });

  it('고른 화면만 이어서: 그 화면에 남은 것만 해 본다. 지도에 없는 화면이면 시작하지 않는다', async () => {
    const app = new ButtonApp(), first = setup(app);
    const { exploreId } = await first.start({ steps: 6 });
    await first.finished;
    const only = saved(exploreId).screens.find((s) => s.actions.some((a) => !s.tried.includes(a.id)))!.id;
    const next = setup(app);
    await expect(next.start({ resume: exploreId, only: 's99' })).rejects.toThrow('화면 흐름에 없는 화면');
    await next.start({ resume: exploreId, only });
    expect(await next.finished).toMatchObject({ endedBy: 'done' });
    const s = saved(exploreId).screens.find((x) => x.id === only)!;
    expect(s.actions.filter((a) => !s.tried.includes(a.id))).toEqual([]);
  });

  it('이어서 하다 앱이 뜨지 않거나, 이어 할 수 없는 지도여도 앞의 지도를 지우지 않는다', async () => {
    const first = setup();
    const { exploreId } = await first.start({ steps: 5 });
    await first.finished;
    const before = saved(exploreId);
    const engine = new ButtonApp();
    Object.assign(engine.session, { restart: async () => { throw new Error('앱이 없음'); } });
    const next = setup(engine);
    await next.start({ resume: exploreId });
    expect(await next.finished).toEqual({ type: 'error', message: '앱이 없음', saved: true });
    expect(saved(exploreId).screens).toEqual(before.screens);
    await expect(next.start({ resume: exploreId, app: 'com.example.other' })).rejects.toThrow('이어서 할 수 없음: 다른 앱의 화면 흐름');
    await expect(next.start({ resume: '20260101-000000-aaaaaa' })).rejects.toThrow('그래프가 없음');
    expect(next.m.busy()).toBe(false);
    expect(saved(exploreId).screens).toEqual(before.screens);
  });

  it('한 번에 하나: 시작하는 중에도 두 번째는 거절', async () => {
    const { m, finished, start } = setup();
    const first = start();
    expect(m.busy()).toBe(true);
    await expect(start()).rejects.toThrow('이미 탐색 중');
    await first; await finished;
  });

  it('모르는 기기·플랫폼은 시작하지 않고, 다시 시작할 수 있다', async () => {
    const { m, finished, start } = setup();
    await expect(start({ deviceId: '없음' })).rejects.toThrow('탐색할 수 없는 기기');
    await expect(start({ deviceId: 'T' })).rejects.toThrow('탐색할 수 없는 기기');
    expect(m.busy()).toBe(false);
    await start(); await finished;
  });

  it('앱이 뜨지 않으면 사유를 알리고 빈 폴더를 두지 않는다', async () => {
    const engine = new ButtonApp();
    Object.assign(engine.session, { restart: async () => { throw new Error('앱이 없음'); } });
    const { m, finished, start } = setup(engine);
    await start();
    expect(await finished).toEqual({ type: 'error', message: '앱이 없음', saved: false });
    expect(fs.readdirSync(graphsDir)).toEqual([]);
    expect(m.busy()).toBe(false);
  });

  it('도중에 기기가 끊겨도 그때까지의 그래프는 남는다', async () => {
    const engine = new ButtonApp();
    const observe = engine.observe.bind(engine);
    let left = 12;
    engine.observe = async (o) => { if (!left--) throw new Error('기기가 끊김'); return observe(o); };
    const { finished, start } = setup(engine);
    const { exploreId } = await start();
    expect(await finished).toEqual({ type: 'error', message: '기기가 끊김', saved: true });
    expect(saved(exploreId).screens.length).toBeGreaterThan(1);
  });

  it('id 는 폴더 이름으로 쓸 수 있고 이름순이 시간순', () => {
    const a = newExploreId(new Date(2026, 0, 2, 3, 4, 5)), b = newExploreId(new Date(2026, 0, 2, 13, 4, 5));
    expect(a).toMatch(/^20260102-030405-[0-9a-f]{6}$/);
    expect([b, a].sort()).toEqual([a, b]);
  });
});
