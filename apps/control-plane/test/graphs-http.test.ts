// @vitest-environment node
// 화면 그래프(spec 0009): 올리기(닫힌 검사·id 는 내용), 그림(있는 화면·PNG/JPEG 만), 목록·조회, 그래프로 만든 테스트의 최근 결과, 파일 저장소는 재기동 뒤에도 남는다.
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { screenTestTags, type ScreenGraph } from '@sinclair/protocol';
import { graphId } from '@sinclair/screen-graph';
import { createFileGraphStore, createMemoryEventStore, createMemoryGraphStore, parseConfig, serveControlPlane, type ControlPlaneOptions, type ControlPlaneServer, type GraphStore } from '../src/index.ts';

let server: ControlPlaneServer | undefined;
const dirs: string[] = [];
afterEach(async () => { await server?.close(); server = undefined; for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const tempDir = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graphs-')); dirs.push(d); return d; };
const url = (p: string) => `http://127.0.0.1:${server!.port}${p}`;
const start = async (opts: ControlPlaneOptions = {}) => { server = await serveControlPlane(createMemoryEventStore(), opts); };
const post = (p: string, body: unknown) => fetch(url(p), { method: 'POST', body: JSON.stringify(body) });
const put = (p: string, body: Uint8Array | string) => fetch(url(p), { method: 'PUT', body });
const get = async (p: string) => (await fetch(url(p))).json() as Promise<any>;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);
const screenOf = (id: string) => ({ id, title: id, depth: 0, visits: 1, screenshot: `screens/${id}.png`, fingerprints: [], elements: [], actions: [{ id: 'back', tool: 'back' as const, label: 'back' }], tried: [] });
const graph = (steps = 3): ScreenGraph => ({ schema: 'sg-1', app: { platform: 'android', name: '예시', id: 'com.example.a' }, root: 's1', steps, screens: [screenOf('s1'), screenOf('s2')], moves: [{ from: 's2', to: 's1', action: 'back', count: 1 }], history: [] });

describe('화면 그래프 API', () => {
  it('올리면 내용으로 정한 id 를 주고, 다시 올려도 하나다. 아직 없는 그림을 알려 준다', async () => {
    let t = Date.parse('2026-12-30T00:00:00Z');
    await start({ now: () => t });
    const first = await post('/graphs', graph());
    expect(first.status).toBe(201);
    const id = graphId(graph());
    expect(await first.json()).toEqual({ graphId: id, created: true, missing: ['s1', 's2'] });
    expect((await put(`/graphs/${id}/screens/s1`, PNG)).status).toBe(201);
    t += 1000;
    await post('/graphs', graph(9));
    t += 1000;
    const again = await post('/graphs', graph());
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ graphId: id, created: false, missing: ['s2'] });
    const list = await get('/graphs');
    expect(list.map((g: { steps: number }) => g.steps)).toEqual([3, 9]); // 최근에 올린 것부터
    expect(list[0]).toEqual({ graphId: id, app: graph().app, screens: 2, moves: 1, steps: 3, uploadedAt: '2026-12-30T00:00:02.000Z' });
    expect(await get(`/graphs/${id}`)).toEqual({ summary: list[0], graph: graph(), shots: ['s1'] });
  });

  it('그림은 내용으로 종류를 정한다. 그래프에 없는 화면·그림이 아닌 것·경로 문자·큰 것은 받지 않는다', async () => {
    await start();
    const { graphId: id } = await (await post('/graphs', graph())).json() as { graphId: string };
    await put(`/graphs/${id}/screens/s1`, PNG);
    await put(`/graphs/${id}/screens/s2`, JPEG);
    for (const [s, type, bytes] of [['s1', 'image/png', PNG], ['s2', 'image/jpeg', JPEG]] as const) {
      const got = await fetch(url(`/graphs/${id}/screens/${s}`));
      expect(got.headers.get('content-type')).toBe(type);
      expect(got.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    }
    expect((await put(`/graphs/${id}/screens/s9`, PNG)).status).toBe(404);
    expect((await put('/graphs/000000000000/screens/s1', PNG)).status).toBe(404);
    expect((await put(`/graphs/${id}/screens/s1`, '<svg onload="alert(1)"/>')).status).toBe(400);
    for (const bad of ['..%2fgraph.json', 's1%00', 'a.b']) expect((await fetch(url(`/graphs/${id}/screens/${bad}`))).status, bad).not.toBe(200);
    for (const bad of ['..%2f..', 'XYZ', `${id}0`]) expect((await fetch(url(`/graphs/${bad}`))).status, bad).toBe(400);
    expect((await fetch(url('/graphs/000000000000'))).status).toBe(404);
  });

  it('형식에 맞지 않는 그래프는 400, 상한을 넘으면 413 이고 아무것도 남기지 않는다', async () => {
    await start({ maxArtifactBytes: 2000 });
    const bad = await post('/graphs', { ...graph(), root: 's9' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { errors: string[] }).errors.join()).toMatch(/root/);
    expect((await post('/graphs', { ...graph(), app: { platform: 'android', name: 'x'.repeat(3000) } })).status).toBe(413);
    expect((await fetch(url('/graphs'), { method: 'POST', body: '{' })).status).toBe(400);
    expect(await get('/graphs')).toEqual([]);
    const { graphId: id } = await (await post('/graphs', graph())).json() as { graphId: string };
    expect((await put(`/graphs/${id}/screens/s1`, new Uint8Array([...PNG, ...new Uint8Array(2000)]))).status).toBe(413);
  });
});

describe('그래프로 만든 테스트의 최근 결과', () => {
  /** Cycle 하나: 타깃마다 테스트별 결과 */
  let n = 0;
  const cycle = async (cycleId: string, results: Record<string, Record<string, 'passed' | 'failed'>>) => {
    await post('/cycles', { cycleId, build: `b-${cycleId}`, targets: Object.keys(results) });
    for (const targetId of Object.keys(results)) await post(`/cycles/${cycleId}/runs`, { targetId, runId: `${cycleId}-${targetId}` });
    for (const [targetId, tests] of Object.entries(results)) {
      const runId = `${cycleId}-${targetId}`;
      const e = (rest: object) => ({ schema: 1, eventId: `e${++n}`, runId, at: new Date(Date.parse('2026-12-30T00:00:00Z') + n * 1000).toISOString(), ...rest });
      const ingest = await post('/ingest', [e({ type: 'run.started', cycleId, targetId }), ...Object.entries(tests).flatMap(([testId, result], i) => [e({ type: 'attempt.started', attemptId: `${runId}-${i}`, testId, attemptNo: 1 }), e({ type: 'attempt.finished', attemptId: `${runId}-${i}`, result, artifacts: [] })]), e({ type: 'run.finished', state: 'finished' })]);
      expect(ingest.status).toBe(200);
    }
    await new Promise((r) => setTimeout(r, 5)); // createdAt 이 갈리게
  };

  it('화면마다 가장 최근 Cycle 의 결과, 타깃 하나라도 실패면 실패. 다른 그래프의 같은 화면 id 는 섞이지 않는다', async () => {
    await start();
    const id = graphId(graph()), other = 'ffffffffffff';
    await post('/graphs', graph());
    const t = (s: string, g = id) => `화면 ${s} ${screenTestTags(g, s)}`;
    await cycle('c1', { a: { [t('s1')]: 'failed', [t('s2')]: 'passed' } });
    await cycle('c2', { a: { [t('s1')]: 'passed', [t('s1', other)]: 'failed', '로그인': 'failed' }, b: { [t('s1')]: 'passed' } });
    expect(await get(`/graphs/${id}/results`)).toMatchObject({ s1: { verdict: 'passed', testId: t('s1'), cells: [{ cycleId: 'c2', targetId: 'a' }, { cycleId: 'c2', targetId: 'b' }] }, s2: { verdict: 'passed', cells: [{ cycleId: 'c1' }] } });
    await cycle('c3', { a: { [t('s1')]: 'passed' }, b: { [t('s1')]: 'failed' } });
    const now = await get(`/graphs/${id}/results`);
    expect(now.s1).toMatchObject({ verdict: 'failed', cells: [{ build: 'b-c3', targetId: 'a', verdict: 'passed' }, { targetId: 'b', verdict: 'failed' }] });
    expect(Object.keys(now).sort()).toEqual(['s1', 's2']);
    expect(Object.keys(await get(`/graphs/${id}/results?limit=1`))).toEqual(['s1']);
    expect((await fetch(url(`/graphs/${id}/results?limit=0`))).status).toBe(400);
    expect((await fetch(url('/graphs/000000000000/results'))).status).toBe(404);
  });
});

describe('그래프 저장소', () => {
  const stores: Array<[string, () => GraphStore]> = [['메모리', () => createMemoryGraphStore()], ['파일', () => createFileGraphStore(tempDir())]];
  it.each(stores)('%s: 넣은 대로 읽고, id 로 쓸 수 없는 값은 받지 않는다', async (_n, make) => {
    const store = make(), id = graphId(graph());
    expect(await store.get(id)).toBeUndefined();
    expect(await store.list()).toEqual([]);
    const summary = await store.put(id, graph(), '2026-12-30T00:00:00.000Z');
    await store.putShot(id, 's1', PNG);
    expect(await store.get(id)).toEqual({ summary, graph: graph() });
    expect([await store.shots(id), await store.getShot(id, 's1'), await store.getShot(id, 's2')]).toEqual([['s1'], PNG, undefined]);
    await expect(store.put('../x', graph(), '')).rejects.toThrow(/id 가 올바르지 않음/);
    await expect(store.putShot(id, '../graph.json', PNG)).rejects.toThrow(/id 가 올바르지 않음/);
  });

  it('파일 저장소는 서버를 다시 띄워도 남고, 쓰다 만 폴더는 목록에 없다', async () => {
    const dir = tempDir();
    await start({ graphs: createFileGraphStore(dir) });
    const { graphId: id } = await (await post('/graphs', graph())).json() as { graphId: string };
    await put(`/graphs/${id}/screens/s1`, PNG);
    await server!.close();
    fs.mkdirSync(path.join(dir, 'aaaaaaaaaaaa'));
    await start({ graphs: createFileGraphStore(dir) });
    expect((await get('/graphs')).map((g: { graphId: string }) => g.graphId)).toEqual([id]);
    expect((await get(`/graphs/${id}`)).shots).toEqual(['s1']);
  });

  it('--graphs-dir: SQLite 면 데이터 디렉터리/graphs, 메모리면 없음, 플래그·환경변수로 바꾼다', () => {
    expect(parseConfig([], { HOME: '/h' }, 'linux')).toMatchObject({ graphsDir: path.join('/h', '.local', 'share', 'sinclair', 'graphs') });
    expect(parseConfig(['--store', 'memory'], { HOME: '/h' }, 'linux')).not.toHaveProperty('graphsDir');
    expect(parseConfig(['--graphs-dir', '/data/g'], {}, 'linux')).toMatchObject({ graphsDir: path.resolve('/data/g') });
    expect(parseConfig([], { SINCLAIR_CP_GRAPHS_DIR: '/data/h' }, 'linux')).toMatchObject({ graphsDir: path.resolve('/data/h') });
  });
});
