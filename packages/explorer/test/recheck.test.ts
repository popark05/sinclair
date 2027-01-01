// 다시 확인한 화면의 판정(spec 0010): 지어낸 앱을 탐색하고, 앱을 고친 뒤, 만든 테스트를 실제 러너로 돌려 남은 것으로 판정한다.
// fixtures/recheck-cases.json 은 QA Factory 의 verify.py 가 같은 앱, 같은 변경에서 낸 판정이다(가는 길만 쓴 첫 확인. 탐색 전체를 되풀이하는 둘째 확인은 옮기지 않았다).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screenOfTest, SYSTEM_ALERT_TEST_ID, traceFileOfKey, type ScreenGraph, type ScreenRecheck, type SemanticNode } from '@sinclair/protocol';
import { runTests } from '@sinclair/runner';
import { readScreenGraph, restartScreen, screenTests } from '@sinclair/screen-graph';
import { exploreApp, groupCopies, recheckScreen, type Retrace } from '../src/index.ts';
import { button, ButtonApp, DEMO, OUT, ShopApp, StackApp, text, type Buttons } from '../src/testing/apps.ts';
import { FoodTruckApp } from '../src/testing/food-truck.ts';

interface Case { seed: number; base: Buttons; now: Buttons; results: Record<string, { status: string; missing?: string[]; added?: string[]; gone?: string[]; fresh?: string[] }> }
const cases = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/recheck-cases.json'), 'utf8')) as Case[];
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-')); }); // 만든 파일의 '@sinclair/runner' 가 풀리게 리포 안에
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const explore = async (app: StackApp, platform: 'android' | 'ios' = 'android', maxSteps = 400): Promise<ScreenGraph> => (await exploreApp({ engine: app, platform, app: app.appId, settleMs: 0, maxSteps })).graph;
interface Rechecked { got: ScreenRecheck | undefined; ran: Retrace; id: string }
/** 만든 테스트를 바뀐 앱에서 돌려 화면 제목 → 판정과 그때 남은 것 */
const recheck = async (graph: ScreenGraph, ...rest: [now: StackApp, titles?: string[], avoid?: string[]]): Promise<Record<string, Rechecked>> => Object.fromEntries((await recheckAll(graph, ...rest)).map((r) => [graph.screens.find((s) => s.id === r.id)!.title, r]));
async function recheckAll(graph: ScreenGraph, now: StackApp, titles?: string[], avoid: string[] = []): Promise<Rechecked[]> {
  const from = restartScreen(graph), screens = titles && graph.screens.filter((s) => titles.includes(s.title)).map((s) => s.id);
  const files = screenTests(graph, { start: 'restart', from, avoid, ...(screens ? { screens } : {}) }).tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
  const report = await runTests(files, { engine: now, timeoutMs: 40, trace: { dir, mode: 'on' } });
  return report.tests.map((t) => {
    const at = traceFileOfKey(t.artifacts.filter((a) => a.key.endsWith('.tree.json')).at(-1)!.key)!, id = screenOfTest(t.name)!.screen;
    const last = JSON.parse(fs.readFileSync(path.join(dir, report.runId, at.attemptId, at.file), 'utf8')) as { root: SemanticNode; app?: string };
    const ran: Retrace = { result: t.result, errorCode: t.errorCode, ...last, steps: t.steps.map((s, i) => ({ kind: s.kind, failed: t.result === 'failed' && i === t.steps.length - 1 })) };
    return { got: recheckScreen(graph, id, ran, { from, avoid }), ran, id };
  });
}
const edit = (change: (app: Buttons) => void, of: Buttons = DEMO): Buttons => { const app = structuredClone(of); change(app); return app; };
const NONE = { missing: [], added: [], gone: [], fresh: [] };

it('QA Factory 와 같은 판정을 낸다: 지어낸 앱과 변경', async () => {
  const PYTHON = { unsure: 'unreproduced' } as Record<string, string>, seen: Record<string, number> = {};
  for (const c of cases) {
    const all = await recheck(await explore(new ButtonApp(c.base)), new ButtonApp(c.now));
    for (const [title, { got }] of Object.entries(all)) {
      const { status, missing = [], added = [], gone = [], fresh = [] } = c.results[title]!, v = got!.verdict, where = `${c.seed} ${title}`;
      expect(PYTHON[v] ?? v, where).toBe(status);
      seen[v] = (seen[v] ?? 0) + 1;
      if (v === 'changed') expect([[...got!.missing].sort(), [...got!.added].sort()], where).toEqual([missing.sort(), added.sort()]);
      if (v === 'reworded') expect([got!.gone, got!.fresh], where).toEqual([gone, fresh]);
    }
  }
  expect(seen.changed).toBeGreaterThan(8); expect(seen.blocked).toBeGreaterThan(8); expect(seen.reworded).toBeGreaterThan(4); expect(seen.unsure).toBeGreaterThan(3); expect(seen.same).toBeGreaterThan(50);
}, 60_000);

it('예시 상점: 그대로인 앱은 앞서 담아 둔 것이 남아 있어도 모두 같음이고, 글자를 넣어 가는 화면도 어디서 막혔는지 안다', async () => {
  const phone = new ShopApp(), graph = await explore(phone), again = await recheck(graph, phone);
  expect(Object.fromEntries(Object.entries(again).map(([t, r]) => [t, r.got?.verdict]))).toEqual(Object.fromEntries(Object.keys(again).map((t) => [t, 'same'])));
  class Changed extends ShopApp {
    constructor(readonly each: (screen: string, n: SemanticNode) => SemanticNode[]) { super(); this.launch(true); this.launch(false); }
    override nodes(screen: string): SemanticNode[] { return super.nodes(screen).flatMap((n) => this.each?.(screen, n) ?? [n]); }
  }
  const only = async (each: Changed['each']) => { const app = new Changed(each); (app as unknown as { firstRun: boolean }).firstRun = false; return (await recheck(graph, app, ['검색 결과']))['검색 결과']!.got; };
  const words = (n: SemanticNode): string => n.text ?? n.children?.map(words).join() ?? '';
  expect(await only((_s, n) => [words(n) === '찾기' ? { ...n, states: { disabled: true } } : n])).toEqual({ ...NONE, verdict: 'blocked', why: { kind: 'disabled', label: '찾기' } });
  expect(await only((s, n) => (s === 'results' && words(n) === '인기순으로 보기' ? [] : [n]))).toEqual({ ...NONE, verdict: 'changed', missing: ['인기순으로 보기'] });
  expect(await only((s, n) => [s === 'results' && words(n) === '검색 결과' ? { ...n, text: '찾은 상품' } : n])).toMatchObject({ verdict: 'reworded', gone: ['검색 결과'], fresh: ['찾은 상품'] });
});

describe('까닭', () => {
  it.each<[string, (a: Buttons) => void, string, Partial<ScreenRecheck>]>([
    ['가는 길의 버튼이 없어짐', (a) => { a.settings![1].splice(1, 1); }, 'Open source licenses', { verdict: 'blocked', why: { kind: 'gone', label: 'Licenses' } }],
    ['눌러도 그대로', (a) => { a.settings![1][1]![1] = null; }, 'Open source licenses', { verdict: 'blocked', why: { kind: 'stuck', label: 'Licenses' } }],
    ['앱 밖으로 나감', (a) => { a.settings![1][1]![1] = OUT; }, 'Open source licenses', { verdict: 'blocked', why: { kind: 'left', label: 'Licenses' } }],
    ['같은 버튼이 둘이 됨', (a) => { a.settings![1].push(['Licenses', null]); }, 'Open source licenses', { verdict: 'blocked', why: { kind: 'many', label: 'Licenses' } }],
    ['새로 생긴 버튼은 테스트가 통과해도 알린다', (a) => { a.saved![1].push(['Sort', null]); }, 'Saved', { verdict: 'changed', added: ['Sort'] }],
    ['제목만 없어짐', (a) => { a.licenses![0] = ''; }, 'Open source licenses', { verdict: 'reworded', gone: ['Open source licenses'] }],
  ])('%s', async (_n, change, title, want) => {
    const all = await recheck(await explore(new ButtonApp()), new ButtonApp(edit(change)), [title]);
    expect(all[title]!.got).toEqual({ ...NONE, ...want });
  });

  it('기록된 다른 화면이 열리면 변경 탓이라 하지 않는다. 떠나온 화면의 탭 이름만 보고 통과한 것은 같음이 아니다', async () => {
    const graph = await explore(new ButtonApp()), id = (t: string) => graph.screens.find((s) => s.title === t)!.id;
    const other = await recheck(graph, new ButtonApp(edit((a) => { a.home![1][3]![1] = 'search'; })), ['Settings']);
    expect(other.Settings!.got).toEqual({ ...NONE, verdict: 'unsure', why: { kind: 'elsewhere', screen: id('Search'), label: 'Settings' } });
    const tabs = await recheck(graph, new ButtonApp(edit((a) => { a.home![1][1]![1] = null; })), ['Saved']);
    expect(tabs.Saved!.ran.result).toBe('passed');
    expect(tabs.Saved!.got).toEqual({ ...NONE, verdict: 'blocked', why: { kind: 'stuck', label: 'Saved' } });
  });
});

describe('남은 것만으로', () => {
  const root = (children: SemanticNode[]): SemanticNode => ({ ref: '@', role: 'root', rect: { x: 0, y: 0, width: 360, height: 720 }, children });
  const failed = (o: Partial<Retrace>): Retrace => ({ result: 'failed', errorCode: 'assertion', steps: [{ kind: 'locator' }, { kind: 'assert', failed: true }], ...o });
  const setup = async () => { const graph = await explore(new ButtonApp()), app = new ButtonApp(); return { graph, id: graph.screens.find((s) => s.title === 'Saved')!.id, screen: app.nodes('saved'), from: restartScreen(graph) }; };

  it('화면 탓이 아닌 실패에는 판정이 없고, 앱이 죽었거나 창이 가렸거나 불러오는 중이면 그렇게 말한다', async () => {
    const { graph, id, screen } = await setup(), judge = (r: Retrace) => recheckScreen(graph, id, r);
    for (const errorCode of ['device-unavailable', 'test-timeout', 'load-error', 'error']) expect(judge(failed({ errorCode, root: root(screen) }))).toBeUndefined();
    expect(judge({ result: 'blocked', steps: [] })).toBeUndefined();
    expect(judge({ result: 'skipped', steps: [] })).toBeUndefined();
    expect(recheckScreen(graph, 's99', failed({ root: root(screen) }))).toBeUndefined();
    expect(judge(failed({ crashed: true }))).toMatchObject({ verdict: 'blocked', why: { kind: 'crash' } });
    const alert: SemanticNode = { ref: 'a', role: 'dialog', testId: SYSTEM_ALERT_TEST_ID, name: '알림을 보낼까요?', children: [{ ref: 'b', role: 'button', name: '허용' }] };
    expect(judge(failed({ root: root([alert, ...screen]) }))).toMatchObject({ verdict: 'unsure', why: { kind: 'alert', text: expect.stringContaining('알림을 보낼까요?') } });
    expect(judge(failed({ root: root([{ ref: 'l', role: 'text', text: 'Loading…', rect: { x: 0, y: 300, width: 100, height: 20 } }]) }))).toMatchObject({ verdict: 'unsure', why: { kind: 'loading' } });
  });

  it('화면을 못 남겼으면 통과만 같음이다. 고쳐 쓴 테스트는 길을 몰라도 도착한 화면을 견준다', async () => {
    const { graph, id, screen } = await setup();
    expect(recheckScreen(graph, id, { result: 'passed', steps: [] })).toEqual({ ...NONE, verdict: 'same' });
    expect(recheckScreen(graph, id, failed({}))).toBeUndefined();
    const more = [...screen, { ref: 'n', role: 'button', text: 'Sort', rect: { x: 16, y: 500, width: 300, height: 50 } }];
    expect(recheckScreen(graph, id, failed({ edited: true, root: root(more) }))).toEqual({ ...NONE, verdict: 'changed', added: ['Sort'] });
    expect(recheckScreen(graph, id, failed({ edited: true, root: root(screen) }))).toBeUndefined(); // 사람이 더한 확인이 걸린 것이다
    expect(recheckScreen(graph, id, failed({ edited: true, errorCode: 'not-found', steps: [{ kind: 'locator', failed: true }], root: root(new ButtonApp().nodes('home')) }))).toMatchObject({ verdict: 'blocked', why: { kind: 'gone', label: '' } });
  });

  it('남긴 화면에서 가린 개인정보는 달라진 것이 아니다', async () => {
    const app: Buttons = { home: ['Home', [['kim@example.com', null], ['Next', 'next']]], next: ['Next page', []] }, graph = await explore(new ButtonApp(app));
    const mask = (t: string): string => t.replace('kim@example.com', '[이메일]'), hidden = new ButtonApp({ ...app, home: ['Home', [['[이메일]', null], ['Next', 'next']]] }, 'home', false).nodes('home').map((n, i) => (i === 1 ? { ...n, testId: 'btn_kim@example.com' } : i === 2 ? { ...n, testId: 'btn_Next' } : n));
    const ran: Retrace = { result: 'passed', steps: [{ kind: 'assert' }], root: root(hidden) };
    expect(recheckScreen(graph, graph.root, ran, { mask })).toEqual({ ...NONE, verdict: 'same' });
    expect(recheckScreen(graph, graph.root, ran)!.verdict).toBe('changed');
  });

  it('누르면 이름이 바뀌는 버튼(저장 ↔ 저장됨)은 앱에 남은 상태라 달라진 것이 아니다', async () => {
    class Keeper extends StackApp {
      on = new Set<string>();
      constructor() { super('home'); }
      nodes(): SemanticNode[] { return [text('t', 'Tips', 40), ...['one', 'two'].map((id, i) => button(id, this.on.has(id) ? 'Saved' : 'Save', 120 + i * 80, { testId: `keep_${id}` }))]; }
      tapped({ ref }: SemanticNode): void { if (!this.on.delete(ref)) this.on.add(ref); }
    }
    const graph = await explore(new Keeper()), tips = graph.screens[0]!, app = new Keeper();
    expect(tips.fingerprints.length).toBeGreaterThan(1);
    tips.fingerprints.length = 1; // 둘의 조합이 탐색 때 본 적 없는 것이 되게
    app.on.add('one'); app.on.add('two');
    const ran = (nodes: SemanticNode[]): Retrace => failed({ root: root(nodes) });
    expect(recheckScreen(graph, tips.id, ran(app.nodes()))).toEqual({ ...NONE, verdict: 'same' });
    expect(recheckScreen(graph, tips.id, ran(app.nodes().filter((n) => n.ref !== 'two')))).toMatchObject({ verdict: 'changed' });
    expect(recheckScreen(graph, tips.id, { ...ran(app.nodes()), result: 'passed' })).toEqual({ ...NONE, verdict: 'same' });
  });

  it('옛 QA Factory 지도는 요소를 견줄 수 없어 테스트가 본 것으로만 말한다', () => {
    const read = readScreenGraph(fs.readFileSync(new URL('../../screen-graph/test/fixtures/shop-graph.qa-factory.json', import.meta.url), 'utf8'));
    if (!read.ok) throw new Error(read.errors.join());
    const s = read.value.screens.find((x) => x.title === '주문 내역')!;
    expect(recheckScreen(read.value, s.id, { result: 'passed', steps: [], root: root([]) })).toEqual({ ...NONE, verdict: 'same' });
  });
});

describe('앱이 기억하는 고른 값(Food Truck 을 흉내 낸 앱)', () => {
  /** 앱을 다시 켜도 전에 고른 토핑이 남아 있다. change 는 앱을 고친 것 */
  class Kept extends FoodTruckApp {
    constructor(private readonly topping?: string, private readonly change?: (at: string, nodes: SemanticNode[]) => SemanticNode[]) { super(); }
    override launch(reset: boolean): void { super.launch(reset); if (this.topping) for (const d of this.donuts) d.Topping = this.topping; this.setRoot(this.tree()); }
    override nodes(at: string): SemanticNode[] { const all = super.nodes(at); return this.change?.(at, all) ?? all; }
  }
  let graph: ScreenGraph, editor: string, menu: string;
  beforeEach(async () => {
    graph ??= await explore(new FoodTruckApp(), 'ios', 200);
    editor = graph.screens.find((s) => s.actions.some((a) => a.label.startsWith('Topping, ')))!.id;
    menu = graph.screens.find((s) => s.actions.some((a) => a.label === 'Star Sprinkles'))!.id;
  });
  const judged = async (app: StackApp): Promise<Record<string, ScreenRecheck | undefined>> => Object.fromEntries((await recheckAll(graph, app)).map((r) => [r.id, r.got]));
  const without = (...names: string[]) => (_at: string, nodes: SemanticNode[]) => nodes.filter((n) => !names.some((x) => n.name === x || (x.endsWith(', ') && n.name?.startsWith(x))));
  const renamed = (from: string, to: string) => (_at: string, nodes: SemanticNode[]) => nodes.map((n) => (n.name?.startsWith(from) ? { ...n, name: to + n.name.slice(from.length) } : n));

  it.each(['None', 'Chocolate Lattice', 'Lemon Lattice', 'Spicy Sauce Lines', 'Lemon Drizzle'])('토핑을 %s(으)로 골라 둔 앱은 모든 화면이 같음이다', async (topping) => {
    const all = await judged(new Kept(topping));
    expect(Object.keys(all).length).toBeGreaterThan(15);
    expect(Object.entries(all).filter(([, v]) => v?.verdict !== 'same')).toEqual([]);
  }, 30_000);

  it('값이 남아 있어도 정말 바뀐 것은 바뀜이고, 그것만 말한다', async () => {
    const at = async (id: string, change: ConstructorParameters<typeof Kept>[1], topping = 'Chocolate Lattice') => (await judged(new Kept(topping, change)))[id];
    expect(await at(editor, without('Glaze, '))).toEqual({ ...NONE, verdict: 'changed', missing: ['Glaze, Chocolate Glaze'] });
    expect(await at(editor, without('Topping, '))).toEqual({ ...NONE, verdict: 'changed', missing: ['Topping, Sprinkles'] });
    expect(await at(editor, renamed('Topping, ', 'Sprinkling, '))).toEqual({ ...NONE, verdict: 'changed', missing: ['Topping, Sprinkles'], added: ['Sprinkling, Chocolate Lattice'] });
    // 같은 값이 붙는 버튼이 하나 더 생겼다
    expect(await at(editor, (_at, nodes) => nodes.flatMap((n) => (n.name?.startsWith('Topping, ') ? [n, { ...n, ref: `${n.ref}b`, name: 'Topping, None', rect: { ...n.rect!, y: 700 } }] : [n])))).toMatchObject({ verdict: 'changed', added: ['Topping, None'] });
  }, 30_000);

  it('전에 나뉘어 적힌 기록을 묶은 것에서도 같다: 탐색하며 골라 본 값이 남아 있어도 없어진 버튼만 말한다', async () => {
    const old = readScreenGraph(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/food-truck-before-grouping.json'), 'utf8'));
    if (!old.ok) throw new Error(old.errors.join('; '));
    const grouped = groupCopies(old.value)!.graph, editors = grouped.screens.filter((s) => s.actions.some((a) => a.label.startsWith('Topping, '))).map((s) => s.id);
    for (const topping of ['None', 'Sprinkles', 'Powdered Sugar', 'Blueberry Lattice', 'Chocolate Lattice', 'Lemon Lattice']) {
      const all = (await recheckAll(grouped, new Kept(topping, without('Dough, ')))).filter((r) => editors.includes(r.id));
      expect(all.map((r) => r.got), topping).toEqual(all.map(() => ({ ...NONE, verdict: 'changed', missing: ['Dough, Plain'] })));
    }
  }, 30_000);

  it('메뉴는 밀려 열린 끝이 아니라 보이는 가운데에서 없어지거나 생긴 것만 바뀜이다', async () => {
    const at = async (topping: string, change: ConstructorParameters<typeof Kept>[1]) => (await judged(new Kept(topping, change)))[menu];
    expect(await at('Lemon Lattice', without('Strawberry Lattice'))).toEqual({ ...NONE, verdict: 'changed', missing: ['Strawberry Lattice'] });
    expect(await at('Lemon Lattice', renamed('Strawberry Lattice', 'Raspberry Lattice'))).toEqual({ ...NONE, verdict: 'changed', missing: ['Strawberry Lattice'], added: ['Raspberry Lattice'] });
    // 고른 것이 기록과 같으면 같은 곳이 보여야 한다: 끝에서 없어진 것도 바뀐 것이다
    expect(await at('Sprinkles', without('None'))).toEqual({ ...NONE, verdict: 'changed', missing: ['None'] });
  }, 30_000);
});
