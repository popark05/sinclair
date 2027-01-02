// @vitest-environment node
// 변경 영향(spec 0010): 요청이 실제 작업 프로세스와 스레드까지 가는지, 테스트를 만드는 자리와 고친 것을 지키는지, 앱마다 저장소를 기억하는지.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { build } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERATED_MARK, readScreenGraph } from '@sinclair/screen-graph';
import { screenOfTest } from '@sinclair/protocol';
import { change, shop, ShopEngine, shopGraphText } from '../../../packages/screen-graph/test/shop.ts';
import studioConfig from '../electron.vite.config.ts';
import { buildStudioWorker } from '../../../scripts/build-studio-worker.mjs';
import { createAppRepos } from '../src/main/app-repos.ts';
import { createWorkerHost, type WorkerHost } from '../src/main/worker-host.ts';
import { parseStudioRequest, type StudioRequest } from '../src/shared/studio-ipc.ts';
import { recheckWith, writeScreenTests } from '../src/worker/impact.ts';
import { traceShot } from '../src/worker/trace-reader.ts';
import { createTestRunManager, type TestRunEvent, type TestRunStart } from '../src/worker/test-runs.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join());
const graph = read.value;
let dir: string, inRepo: string | undefined, repo: string, graphsDir: string, host: WorkerHost | undefined;
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...(at ? { GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at } : {}) } }).toString().trim();
let at: string | undefined;
const write = (name: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
const commit = (message: string, when: string): string => { at = when; git('add', '-A'); git('commit', '-q', '-m', message); at = undefined; return git('rev-parse', 'HEAD'); };
let first: string, second: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-impact-')); repo = path.join(dir, 'app'); graphsDir = path.join(dir, 'graphs');
  fs.mkdirSync(path.join(graphsDir, 'g1'), { recursive: true });
  fs.writeFileSync(path.join(graphsDir, 'g1', 'graph.json'), shopGraphText());
  fs.mkdirSync(repo); git('init', '-q', '-b', 'work');
  write('app/build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies { implementation(project(":orders")) }');
  write('app/src/main/kotlin/Main.kt', 'class Main');
  write('orders/build.gradle.kts', '');
  write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 내역") }');
  first = commit('처음', '2026-12-01T00:00:00Z');
  write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 내역 보기") }');
  second = commit('문구 고침', '2026-12-20T00:00:00Z');
});
afterEach(async () => { await host?.stop(); host = undefined; if (inRepo) fs.rmSync(inRepo, { recursive: true, force: true }); inRepo = undefined; fs.rmSync(dir, { recursive: true, force: true }); });
/** 렌더러가 보낸 것을 메인처럼 거른 뒤, 메인이 넣는 값을 더해 보낸다 */
const ask = <K extends StudioRequest['kind']>(raw: { kind: K } & Record<string, unknown>, added: object) => host!.request<K>({ ...parseStudioRequest(raw)!, ...added } as never);

/** electron-vite 가 out/main 에 만드는 것(진입은 electron.vite.config.ts 의 것). 패키지는 밖에 두므로 리포 안에 있어야 풀린다 */
async function devWorker(): Promise<string> {
  const outDir = inRepo = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-'));
  const { input } = (studioConfig as { main: { build: { rollupOptions: { input: Record<string, string> } } } }).main.build.rollupOptions;
  const root = path.resolve(import.meta.dirname, '..');
  await build({ root, configFile: false, logLevel: 'silent', build: { ssr: true, outDir, emptyOutDir: true, rollupOptions: { input: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, path.resolve(root, path.relative(process.cwd(), v))])), external: [/^@sinclair\//, 'electron'], output: { entryFileNames: '[name].js' } } } });
  return path.join(outDir, 'worker.js');
}

describe('실제 작업 프로세스', () => {
  it.each([['리포에서', async () => ({ script: path.resolve(import.meta.dirname, '../src/worker/index.ts') })], ['개발 모드의 빌드에서', async () => ({ script: await devWorker() })], ['설치본의 번들에서', async () => ({ script: await buildStudioWorker(path.join(dir, 'worker')), execArgv: [] })]])('%s 저장소의 모습과 확인할 화면을 답한다. 계산하는 동안에도 다른 요청에 답한다', async (_n, how) => {
    host = createWorkerHost({ node: process.execPath, ...(await how()) });
    await host.ready();
    write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("아직") }');
    expect(await ask({ kind: 'impact-repo', app: 'android:x', since: '2026-12-10T00:00:00Z' }, { repoDir: repo })).toMatchObject({ dir: repo, branch: 'work', dirty: true, head: { id: second, subject: '문구 고침' }, before: { id: first }, commits: [{ id: second }, { id: first }] });
    git('checkout', '-q', '.');
    expect(await ask({ kind: 'impact-repo', app: 'android:x' }, {})).toBeNull();
    const asked = ask({ kind: 'impact-analyze', app: 'android:x', graph: 'g1', base: first, avoid: [] }, { repoDir: repo, graphsDir });
    let answered = false;
    void asked.then(() => { answered = true; });
    await host.ping();
    expect(answered).toBe(false);
    const v = await asked;
    expect(v.impact.screens.map((s) => [s.title, s.level])).toEqual([['내 정보', 'high'], ['주문 내역', 'high']]);
    expect(v.check.map((c) => c.level)).toEqual(['high', 'high']);
    expect(v.graph.screens).toHaveLength(graph.screens.length);
    await expect(ask({ kind: 'impact-analyze', app: 'a', graph: 'g1', base: 'nope', avoid: [] }, { repoDir: repo, graphsDir })).rejects.toThrow('저장소에 없는 커밋: nope');
    await expect(ask({ kind: 'impact-analyze', app: 'a', graph: 'g1', base: first, avoid: [] }, { graphsDir })).rejects.toThrow('앱 저장소를 먼저');
    await expect(ask({ kind: 'impact-repo', app: 'a' }, { repoDir: graphsDir })).rejects.toThrow('git 저장소가 아님');
    fs.mkdirSync(path.join(dir, 'traces/r1/a1'), { recursive: true }); fs.writeFileSync(path.join(dir, 'traces/r1/a1/002.png'), 'png');
    expect(await ask({ kind: 'trace-shot', runId: 'r1', attemptId: 'a1', step: 2 }, { traceRoot: path.join(dir, 'traces') })).toEqual({ type: 'image/png', data: btoa('png') });
    await expect(ask({ kind: 'impact-run', deviceId: '없는-기기', graph: 'g1', screens: ['s1'], avoid: [] }, { graphsDir, testsDir: path.join(dir, 'tests'), traceDir: dir })).rejects.toThrow('이 화면 흐름은 android 의 것인데');
    expect(fs.existsSync(path.join(dir, 'tests'))).toBe(false); // 돌릴 수 없으면 파일도 만들지 않는다
    // 누르지 않을 버튼을 거쳐야만 갈 수 있는 화면은 테스트를 만들지 않는다
    const orders = graph.screens.find((s) => s.title === '주문 내역')!, into = graph.moves.filter((m) => m.to === orders.id).map((m) => graph.screens.find((s) => s.id === m.from)!.actions.find((a) => a.id === m.action)!.label);
    const guarded = await ask({ kind: 'impact-analyze', app: 'a', graph: 'g1', base: first, avoid: into }, { repoDir: repo, graphsDir });
    expect(guarded.check.find((c) => c.id === orders.id)!.noTest).toMatch(/누르지 않을 버튼/);
  });
});

describe('요청 검사', () => {
  it('렌더러가 보낸 폴더는 버리고, git 의 옵션이 될 이름과 이상한 화면은 받지 않는다', () => {
    const analyze = { kind: 'impact-analyze', app: 'android:x', graph: 'g1', base: 'release/1.2', avoid: ['결제하기'] }, run = { kind: 'impact-run', deviceId: 'D', graph: 'g1', screens: ['s1', 's2'], avoid: [] };
    expect(parseStudioRequest({ ...analyze, repoDir: '/etc', graphsDir: '/' })).toEqual(analyze);
    expect(parseStudioRequest({ ...run, testsDir: '/etc', traceDir: '/', screens: ['s1', 's2', 's1'] })).toEqual(run);
    expect(parseStudioRequest({ kind: 'impact-repo', app: 'a', repoDir: '/etc' })).toEqual({ kind: 'impact-repo', app: 'a' });
    for (const bad of [{ ...analyze, base: '--output=x' }, { ...analyze, base: 'a b' }, { ...analyze, base: '' }, { ...analyze, graph: '../x' }, { ...analyze, app: '' }, { ...analyze, avoid: undefined }, { ...run, screens: [] }, { ...run, screens: ['../s'] }, { ...run, deviceId: '' }, { kind: 'impact-repo', app: 'a', since: '어제' }]) expect(parseStudioRequest(bad), JSON.stringify(bad)).toBeUndefined();
  });
});

describe('고른 화면의 테스트', () => {
  const screens = graph.screens.map((s) => s.id);
  it('고른 순서로 만들고 앱 데이터를 지우지 않는다. 다시 만들면 덮어쓰되 사람이 고친 것은 둔다', async () => {
    const testsDir = path.join(dir, 'tests'), pick = [screens[3]!, screens[1]!];
    const make = () => writeScreenTests({ graph, name: 'g1', testsDir, screens: pick, avoid: [] });
    const files = pick.map((s) => `screens/g1/${s}.sinclair.ts`);
    expect(await make()).toEqual({ files, kept: [] });
    const texts = files.map((f) => fs.readFileSync(path.join(testsDir, f), 'utf8'));
    for (const t of texts) { expect(t).toContain('await app.restart('); expect(t).not.toContain('app.reset('); }
    fs.writeFileSync(path.join(testsDir, files[0]!), `${GENERATED_MARK}\n옛것`);
    fs.writeFileSync(path.join(testsDir, files[1]!), '// 고침');
    expect(await make()).toEqual({ files, kept: [pick[1]] });
    expect(files.map((f) => fs.readFileSync(path.join(testsDir, f), 'utf8'))).toEqual([texts[0], '// 고침']);
  });
  it('만든 것을 고른 순서대로 돌려, 그대로인 화면은 통과하고 문구가 바뀐 화면은 실패한다', async () => {
    // 만든 파일의 '@sinclair/runner' 가 풀리게 리포 안에 둔다(실제 작업 프로세스는 runner-bridge 가 잇는다)
    const testsDir = inRepo = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')), ids = ['주문 내역', '내 정보'].map((t) => graph.screens.find((s) => s.title === t)!.id);
    const { files } = await writeScreenTests({ graph, name: 'g1', testsDir, screens: ids, avoid: [] });
    const app = change({ ...shop(), start: { first: 'home', later: 'home' } }, 'orders', (n) => { if (n.text === '주문 내역') n.text = '주문 기록'; });
    const order: TestRunEvent[] = [];
    let done!: (e: Extract<TestRunEvent, { type: 'done' }>) => void;
    const ended = new Promise<Extract<TestRunEvent, { type: 'done' }>>((r) => { done = r; });
    const runs = createTestRunManager({ engineFor: async () => new ShopEngine(app), agent: async () => { throw new Error('없음'); }, emit: (_id, e) => { order.push(e); if (e.type === 'done') done(e); } });
    await runs.start({ deviceId: 'D', testsDir, file: files, traceDir: path.join(dir, 'traces'), recheck: recheckWith({ graph, avoid: [], kept: [], mask: (t) => t }) });
    const { tests } = await ended;
    expect(tests.map((t) => [screenOfTest(t.name)!.screen, t.result])).toEqual([[ids[0], 'failed'], [ids[1], 'passed']]);
    expect(tests.map((t) => t.recheck)).toMatchObject([{ verdict: 'changed', missing: ['주문 내역'] }, { verdict: 'same' }]);
    // 판정은 실행이 끝나기 전에 하나씩 온다: 도는 동안에도 열어 볼 수 있다. 끝의 것과 같다
    const events = order.flatMap((e) => (e.type === 'judged' ? [e] : []));
    expect(events.map(({ name, recheck, scenes }) => ({ name, recheck, scenes }))).toEqual(tests.map(({ name, recheck, scenes }) => ({ name, recheck, scenes })));
    expect(order.findIndex((e) => e.type === 'judged')).toBeLessThan(order.findLastIndex((e) => e.type === 'event' && e.event.type === 'attempt.finished'));
    const { scenes } = tests[0]!;
    expect(scenes!.stops.at(-1)).toMatchObject({ screen: ids[0], step: expect.any(Number) });
    expect(scenes!.marks.map((m) => [m.on, m.label])).toContainEqual(['expected', '주문 내역']);
    expect(await traceShot(path.join(dir, 'traces'), { runId: path.basename((await ended).traceDir!), attemptId: scenes!.attemptId, step: scenes!.stops.at(-1)!.step! })).toMatchObject({ type: 'image/png' });
    // 첫 실행 안내는 처음 한 번뿐이라, 두 번째 테스트부터도 통하려면 다시 띄웠을 때의 화면에서 길을 찾아야 한다
    expect(fs.readFileSync(path.join(testsDir, files[1]!), 'utf8')).not.toContain('완료');
  });
  it('판정은 이 화면 흐름의 테스트에만 붙이고, 판정하다 잘못돼도 결과는 그대로 알린다', async () => {
    const testsDir = inRepo = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')), { files } = await writeScreenTests({ graph, name: 'g1', testsDir, screens: [graph.screens.find((s) => s.title === '내 정보')!.id], avoid: [] });
    const judgedEvents: TestRunEvent[] = [];
    const run = async (recheck: NonNullable<TestRunStart['recheck']>) => {
      let done!: (e: Extract<TestRunEvent, { type: 'done' }>) => void;
      const ended = new Promise<Extract<TestRunEvent, { type: 'done' }>>((r) => { done = r; });
      const runs = createTestRunManager({ engineFor: async () => new ShopEngine({ ...shop(), start: { first: 'home', later: 'home' } }), agent: async () => { throw new Error('없음'); }, emit: (_id, e) => { if (e.type === 'judged') judgedEvents.push(e); if (e.type === 'done') done(e); } });
      await runs.start({ deviceId: 'D', testsDir, file: files, traceDir: path.join(dir, 'traces'), recheck });
      return (await ended).tests;
    };
    const other = { ...graph, app: { ...graph.app, name: '다른 앱' }, screens: graph.screens.slice(1) };
    expect(await run(recheckWith({ graph: other, avoid: [], kept: [], mask: (t) => t }))).toEqual([expect.not.objectContaining({ recheck: expect.anything() })]);
    expect(await run(() => { throw new Error('깨짐'); })).toEqual([expect.objectContaining({ result: 'passed' })]);
    // 화면은 판정이 올 때까지 결과를 말하지 않으니, 판정할 것이 없어도 그렇다고 알린다
    expect(judgedEvents).toEqual([1, 2].map(() => ({ type: 'judged', name: expect.any(String), attemptId: expect.any(String) })));
    let seen: unknown;
    await run((_t, last) => { seen = last; return undefined; });
    expect(JSON.stringify(seen)).toContain('내 정보');
  });
  it('테스트 폴더 밖을 가리키는 링크로는 쓰지 않는다', async () => {
    const testsDir = path.join(dir, 'tests'), out = path.join(dir, 'out');
    fs.mkdirSync(testsDir); fs.mkdirSync(out); fs.symlinkSync(out, path.join(testsDir, 'screens'));
    await expect(writeScreenTests({ graph, name: 'g1', testsDir, screens: [screens[1]!], avoid: [] })).rejects.toThrow('테스트 폴더 밖');
    expect(fs.readdirSync(out)).toEqual([]);
  });
});

it('앱마다 고른 저장소를 기억한다. 파일이 깨졌으면 다시 고른다', async () => {
  const file = path.join(dir, 'user/app-repos.json'), repos = createAppRepos(file);
  expect(await repos.get('android:x')).toBeUndefined();
  await repos.set('android:x', repo); await repos.set('ios:x', dir);
  expect([await createAppRepos(file).get('android:x'), await repos.get('ios:x'), await repos.get('__proto__')]).toEqual([repo, dir, undefined]);
  fs.writeFileSync(file, '{ 깨진');
  expect(await repos.get('android:x')).toBeUndefined();
});
