// 판정을 화면으로 보이기 위한 것(spec 0010): 가는 길의 어느 화면에서 멈췄고, 기대한 화면과 나온 화면의 어디가 다른가. 지어낸 앱을 고친 뒤 만든 테스트를 실제 러너로 돌려 본다.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screenOfTest, traceFileOfKey, type RecheckScenes, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { runTests } from '@sinclair/runner';
import { restartScreen, screenTests } from '@sinclair/screen-graph';
import { exploreApp, recheckTest, type RecheckedTest, type Retrace } from '../src/index.ts';
import { ButtonApp, DEMO, OUT, ShopApp, StackApp, type Buttons } from '../src/testing/apps.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const explore = async (app: StackApp): Promise<ScreenGraph> => (await exploreApp({ engine: app, platform: 'android', app: app.appId, settleMs: 0, maxSteps: 400 })).graph;
const edit = (change: (app: Buttons) => void): Buttons => { const app = structuredClone(DEMO); change(app); return app; };
interface Ran extends RecheckedTest { /** 스텝마다 남긴 화면의 글자 */ seen: string[]; ran: Retrace; title: (screen: string) => string }
/** 만든 테스트 하나를 바뀐 앱에서 */
async function one(graph: ScreenGraph, title: string, now: StackApp, change: (r: Retrace) => Retrace = (r) => r): Promise<Ran> {
  const from = restartScreen(graph), id = graph.screens.find((s) => s.title === title)!.id, t = screenTests(graph, { start: 'restart', from, screens: [id] }).tests[0]!;
  const file = path.join(dir, t.file);
  fs.writeFileSync(file, t.code);
  const report = await runTests([file], { engine: now, timeoutMs: 40, trace: { dir, mode: 'on' } }), r = report.tests[0]!;
  const trees = r.artifacts.flatMap((a) => { const at = traceFileOfKey(a.key)!; return at.file.endsWith('.tree.json') ? [JSON.parse(fs.readFileSync(path.join(dir, report.runId, at.attemptId, at.file), 'utf8')) as { root: SemanticNode; app?: string }] : []; });
  const words = (n: SemanticNode): string => [n.name ?? n.text, ...(n.children ?? []).map(words)].filter(Boolean).join(' ');
  const ran = change({ result: r.result, errorCode: r.errorCode, ...trees.at(-1)!, steps: r.steps.map((s, i) => ({ kind: s.kind, failed: r.result === 'failed' && i === r.steps.length - 1 })) });
  expect(screenOfTest(r.name)!.screen).toBe(id);
  return { ...recheckTest(graph, id, ran, { from }), ran, seen: trees.map((x) => words(x.root)), title: (s) => graph.screens.find((x) => x.id === s)!.title };
}
/** 가는 길을 `화면(누를 것)` 으로. 멈춘 자리는 [ ] */
const road = ({ stops, at }: RecheckScenes, title: (s: string) => string): string => stops.map((s, i) => { const t = `${title(s.screen)}${s.press ? `(${s.press})` : ''}`; return i === at ? `[${t}]` : t; }).join(' → ');
/** ButtonApp 은 360×720, 제목은 y 40, i 번째 버튼은 y 120 + 72i. 자리는 너비를 1 로 본다 */
const title = { x: 16 / 360, y: 40 / 360, width: 328 / 360, height: 40 / 360 };
const nth = (i: number) => ({ x: 16 / 360, y: (120 + i * 72) / 360, width: 328 / 360, height: 56 / 360 });
const near = (box: object) => Object.fromEntries(Object.entries(box).map(([k, v]) => [k, expect.closeTo(v as number, 5)]));

describe('다른 곳', () => {
  it('없어진 버튼은 기대한 화면에, 새로 생긴 버튼은 나온 화면에 그 자리와 함께 짚는다', async () => {
    const got = await one(await explore(new ButtonApp()), 'Settings', new ButtonApp(edit((a) => { a.settings![1][0]![0] = 'Theme'; })));
    expect(got.recheck).toMatchObject({ verdict: 'changed', missing: ['Dark theme'], added: ['Theme'] });
    expect(road(got.scenes!, got.title)).toBe('For you(Settings) → [Settings]');
    expect(got.scenes!.marks).toEqual([
      { on: 'expected', kind: 'missing', label: 'Dark theme', role: 'button', box: near(nth(0)) },
      { on: 'actual', kind: 'added', label: 'Theme', role: 'button', box: near(nth(0)) },
    ]);
  });
  it('바뀐 문구도 두 화면에 짚는다', async () => {
    const got = await one(await explore(new ButtonApp()), 'Open source licenses', new ButtonApp(edit((a) => { a.licenses![0] = 'Licenses we use'; })));
    expect(got.recheck).toMatchObject({ verdict: 'reworded' });
    expect(got.scenes!.marks).toEqual([
      { on: 'expected', kind: 'gone', label: 'Open source licenses', role: 'text', box: near(title) },
      { on: 'actual', kind: 'fresh', label: 'Licenses we use', role: 'text', box: near(title) },
    ]);
  });
  it('화면 밖으로 나간 것은 자리 없이 이름만 말하고, 걸친 것은 화면 안의 부분만 짚는다', async () => {
    const graph = await explore(new ButtonApp()), id = graph.screens.find((s) => s.title === 'Saved')!.id;
    const at = (y: number): SemanticNode => ({ ref: 'n', role: 'button', text: 'Sort', rect: { x: 300, y, width: 120, height: 40 } });
    const marks = (y: number) => recheckTest(graph, id, { result: 'passed', steps: [{ kind: 'assert' }], root: { ref: '@', role: 'root', rect: { x: 0, y: 0, width: 360, height: 720 }, children: [...new ButtonApp().nodes('saved'), at(y)] } }).scenes!.marks;
    expect(marks(700)).toEqual([{ on: 'actual', kind: 'added', label: 'Sort', role: 'button', box: near({ x: 300 / 360, y: 700 / 360, width: 60 / 360, height: 20 / 360 }) }]);
    expect(marks(400)[0]!.box).toEqual(near({ x: 300 / 360, y: 400 / 360, width: 60 / 360, height: 40 / 360 }));
  });
  it('앞에 뜬 작은 창의 트리는 그 창의 크기만 안다: 자리는 화면 전체에서 센다. 탐색한 폰보다 작은 폰이면 그 폰의 크기로', async () => {
    const graph = await explore(new ButtonApp()), id = graph.screens.find((s) => s.title === 'Saved')!.id;
    const marks = (rect: { x: number; y: number; width: number; height: number }) => recheckTest(graph, id, { result: 'passed', steps: [{ kind: 'assert' }], root: { ref: '@', role: 'root', rect, children: [...new ButtonApp().nodes('saved'), { ref: 'n', role: 'button', text: 'Sort', rect: { x: 60, y: 300, width: 90, height: 40 } }] } }).scenes!.marks.find((m) => m.label === 'Sort')!.box;
    expect(marks({ x: 40, y: 250, width: 280, height: 200 })).toEqual(near({ x: 60 / 360, y: 300 / 360, width: 90 / 360, height: 40 / 360 }));
    expect(marks({ x: 0, y: 0, width: 300, height: 600 })).toEqual(near({ x: 60 / 300, y: 300 / 300, width: 90 / 300, height: 40 / 300 }));
  });
  it('같으면 짚을 것이 없고, 가는 길은 그대로 보인다', async () => {
    const got = await one(await explore(new ButtonApp()), 'Open source licenses', new ButtonApp());
    expect(got.recheck).toMatchObject({ verdict: 'same' });
    expect(road(got.scenes!, got.title)).toBe('For you(Settings) → Settings(Licenses) → [Open source licenses]');
    expect(got.scenes!.marks).toEqual([]);
  });
});

describe('가는 길과 멈춘 곳', () => {
  it.each<[string, (a: Buttons) => void, string, object[]]>([
    ['버튼이 없어지면 그 버튼이 있던 화면에서 멈추고, 있던 자리를 기대한 화면에 짚는다', (a) => { a.settings![1].splice(1, 1); }, 'For you(Settings) → [Settings(Licenses)] → Open source licenses', [{ on: 'expected', kind: 'missing', label: 'Licenses', role: 'button', box: near(nth(1)) }]],
    ['눌러도 그대로면 누른 버튼을 나온 화면에 짚는다', (a) => { a.settings![1][1]![1] = null; }, 'For you(Settings) → [Settings(Licenses)] → Open source licenses', [{ on: 'actual', kind: 'pressed', label: 'Licenses', role: 'button', box: near(nth(1)) }]],
    ['가는 길의 앞쪽에서 눌러도 그대로', (a) => { a.home![1][3]![1] = null; }, '[For you(Settings)] → Settings(Licenses) → Open source licenses', [{ on: 'actual', kind: 'pressed', label: 'Settings', role: 'button', box: near(nth(3)) }]],
    ['같은 버튼이 둘이면 둘 다 짚는다', (a) => { a.settings![1].push(['Licenses', null]); }, 'For you(Settings) → [Settings(Licenses)] → Open source licenses', [1, 3].map((i) => ({ on: 'actual', kind: 'many', label: 'Licenses', role: 'button', box: near(nth(i)) }))],
    ['앱 밖으로 나가면 열려야 했던 화면에서 멈춘 것이다', (a) => { a.settings![1][1]![1] = OUT; }, 'For you(Settings) → Settings(Licenses) → [Open source licenses]', []],
    ['다른 화면이 열려도 열려야 했던 화면에서 멈춘 것이다', (a) => { a.home![1][3]![1] = 'search'; }, 'For you(Settings) → [Settings(Licenses)] → Open source licenses', []],
  ])('%s', async (_n, change, want, marks) => {
    const got = await one(await explore(new ButtonApp()), 'Open source licenses', new ButtonApp(edit(change)));
    expect(got.recheck!.verdict).not.toBe('same');
    expect(road(got.scenes!, got.title)).toBe(want);
    expect(got.scenes!.marks).toEqual(marks);
    // 멈춘 자리는 마지막으로 남긴 화면, 가지 못한 화면에는 그림이 없다
    const { stops, at } = got.scenes!;
    expect(stops[at]!.step).toBe(got.ran.steps.length - 1);
    expect(stops.slice(at + 1).every((s) => s.step === undefined)).toBe(true);
  });

  it('지나온 화면의 스텝은 그 화면을 남긴 것이고, 앱을 켜고 처음 본 화면에는 없다. 글자를 넣어 가는 길도 센다', async () => {
    const phone = new ShopApp(), graph = await explore(phone), got = await one(graph, '검색 결과', phone), { stops, at } = got.scenes!;
    expect(got.recheck).toMatchObject({ verdict: 'same' });
    expect(at).toBe(stops.length - 1);
    expect(stops[0]!.step).toBeUndefined();
    for (const s of stops.slice(1)) expect(got.seen[s.step!]).toContain(got.title(s.screen).split(' ')[0]);
  });

  it('화면 탓이 아닌 실패에도 어디까지 갔는지는 보인다. 기기를 못 쓴 것과 돌지 않은 것에는 없다', async () => {
    const graph = await explore(new ButtonApp()), late = await one(graph, 'Open source licenses', new ButtonApp(edit((a) => { a.settings![1].splice(1, 1); })), (r) => ({ ...r, errorCode: 'test-timeout' }));
    expect(late.recheck).toBeUndefined();
    expect(road(late.scenes!, late.title)).toBe('For you(Settings) → [Settings(Licenses)] → Open source licenses');
    expect(late.scenes!.marks).toEqual([]);
    for (const result of ['blocked', 'skipped'] as const) expect(recheckTest(graph, graph.root, { result, steps: [{ kind: 'locator' }] })).toEqual({});
    expect(recheckTest(graph, graph.root, { result: 'failed', errorCode: 'load-error', steps: [] })).toEqual({});
  });

  it('고쳐 쓴 테스트는 길을 몰라 도착한 화면 하나만 보인다', async () => {
    const graph = await explore(new ButtonApp()), got = await one(graph, 'Settings', new ButtonApp(edit((a) => { a.settings![1].push(['Sort', null]); })), (r) => ({ ...r, edited: true }));
    expect(road(got.scenes!, got.title)).toBe('[Settings]');
    expect(got.scenes!.marks).toMatchObject([{ kind: 'added', label: 'Sort' }]);
  });
});
