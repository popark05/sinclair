// 고른 값이나 넣은 글만 다른 화면을 하나로 아는 것(same-screen.ts)과, 전에 나뉘어 적힌 기록을 묶는 것(group.ts). spec 0008 "고른 값만 다른 화면".
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseScreenGraph, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { runTests } from '@sinclair/runner';
import { countsOf, placesOf, screenTests, ValueButtons } from '@sinclair/screen-graph';
import { exploreApp, groupCopies, type ExploreAppOptions, type ExploreAppResult } from '../src/index.ts';
import { ButtonApp, StackApp } from '../src/testing/apps.ts';
import { CHOICES, FoodTruckApp } from '../src/testing/food-truck.ts';

/** 파일에 썼다 읽은 것처럼 */
const reread = (g: ScreenGraph): ScreenGraph => { const r = parseScreenGraph(JSON.parse(JSON.stringify(g))); if (!r.ok) throw new Error(r.errors.join('; ')); return r.value; };
const SAID = /--> (s\d+) \(|→ (s\d+) \(|지금 (s\d+) \(/;
/** 탐색하며, 화면마다 앱이 실제로 무엇을 보이고 있었는지 적는다 */
async function explored(app: FoodTruckApp, o: Partial<ExploreAppOptions> = {}): Promise<ExploreAppResult & { kinds: Map<string, Set<string>> }> {
  const kinds = new Map<string, Set<string>>();
  const log = (l: string): void => { const id = SAID.exec(l)?.slice(1).find(Boolean); if (id) kinds.set(id, (kinds.get(id) ?? new Set()).add(app.kind())); };
  return { ...(await exploreApp({ engine: app, platform: 'ios', app: app.appId, settleMs: 0, maxSteps: 200, log, ...o })), kinds };
}
const menus = (g: ScreenGraph, part: keyof typeof CHOICES): string[] => g.screens.filter((s) => s.actions.filter((a) => (CHOICES[part] as readonly string[]).includes(a.label)).length >= 5).map((s) => s.id);
const editors = (g: ScreenGraph): string[] => g.screens.filter((s) => s.actions.some((a) => a.label.startsWith('Topping, '))).map((s) => s.id);

/** 화면별 테스트를 실제 실행기로 돌려, 통과하지 못한 것의 이름과 까닭 */
async function failures(g: ScreenGraph): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-same-screen-'));
  try {
    fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
    fs.symlinkSync(fileURLToPath(new URL('../../runner', import.meta.url)), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
    const { tests, skipped } = screenTests(g);
    const files = tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
    const report = await runTests(files, { engine: new FoodTruckApp(), timeoutMs: 150 });
    expect(report.tests).toHaveLength(tests.length);
    return [...skipped.map((s) => `${s.title}: ${s.reason}`), ...report.tests.flatMap((t) => (t.result === 'passed' ? [] : [`${t.name}: ${(t.error as Error | undefined)?.message ?? ''}`]))];
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

describe('고른 값만 다른 화면(Food Truck 을 흉내 낸 앱)', () => {
  it('재료를 바꿔도 편집 화면은 하나고, 무엇을 골라 두었든 메뉴는 하나다. 화면마다 테스트가 있고 모두 통과한다', async () => {
    const { graph, endedBy, kinds } = await explored(new FoodTruckApp()), g = reread(graph);
    expect(endedBy).toBe('done');
    expect([menus(g, 'Dough').length, menus(g, 'Glaze').length, menus(g, 'Topping').length]).toEqual([1, 1, 1]);
    // 뒤로 버튼이 가는 곳이 다른 둘(앱의 메뉴에서 연 것, 도넛 목록에서 연 것)
    expect(editors(g)).toHaveLength(2);
    // 서로 다른 것을 한 화면으로 적지 않았다(같은 모양의 주문 상세는 전부터 하나다)
    const plain = (k: string): string => k.replace(/^(order|title):.*/, '$1');
    expect([...kinds].filter(([, v]) => new Set([...v].map(plain)).size > 1)).toEqual([]);
    expect(groupCopies(g)).toBeUndefined();
    expect(await failures(g)).toEqual([]);
  }, 60_000);

  it('목록의 도넛 이름(‘Daytime, Salty’)은 값이 붙는 버튼으로 알지 않는다', async () => {
    const g = reread((await explored(new FoodTruckApp())).graph), values = ValueButtons.of(g);
    const base = (label: string): string | undefined => values.baseOf(g.screens.flatMap((s) => s.actions).find((a) => a.label === label)!.element!);
    expect(base('Daytime, Salty')).toBeUndefined();
    expect(g.screens.flatMap((s) => s.actions).filter((a) => a.label.startsWith('Topping, ')).map((a) => values.baseOf(a.element!))).toEqual(expect.arrayContaining(['|button|Topping, ']));
  });

  it('지금 화면을 알아볼 때도 무엇이 골라져 있는지로 헷갈리지 않는다', async () => {
    const g = reread((await explored(new FoodTruckApp())).graph), places = placesOf(g), app = new FoodTruckApp();
    app.launch(true);
    for (const topping of ['None', 'Lemon Lattice', 'Lemon Drizzle']) {
      app.donuts[0]!.Topping = topping;
      app.stack = ['menu', 'editor:0', 'pick:Topping:0'];
      expect(places.isAt(app.tree(), menus(g, 'Topping')[0]!), topping).toBe(true);
      app.stack.pop();
      expect(editors(g).some((id) => places.isAt(app.tree(), id)), topping).toBe(true);
    }
  });

  it('나눠서 탐색해도 이어서 할 때 사본이 생기지 않는다', async () => {
    let graph: ScreenGraph | undefined;
    for (let i = 0; i < 12; i++) {
      const r = await explored(new FoodTruckApp(), { maxSteps: 40, ...(graph ? { resume: graph } : {}) });
      graph = reread(r.graph);
      if (r.endedBy === 'done') break;
    }
    expect(editors(graph!).length).toBeLessThanOrEqual(2);
    // 다른 화면에서 연 메뉴는 보이는 것이 겹치지 않으면 그때는 같은 메뉴인지 알 수 없다. 다 돌고 나면 묶을 수 있다
    const whole = groupCopies(graph!)?.graph ?? graph!;
    expect([menus(whole, 'Dough').length, menus(whole, 'Glaze').length, menus(whole, 'Topping').length]).toEqual([1, 1, 1]);
    const names = (g: ScreenGraph): string[] => [...new Set(g.screens.map((s) => s.title))].sort();
    expect(names(whole)).toEqual(names((await explored(new FoodTruckApp())).graph));
  }, 60_000);
});

/** 정렬(값이 붙는 버튼)은 같고 이름만 다른 두 갈래. 갈래마다 다른 상품이 있다 */
class SortedShop extends StackApp {
  sort = 'Popular';
  constructor(readonly same = false) { super('home', 'com.example.sorted-shop'); }
  override launch(reset: boolean): void { this.sort = 'Popular'; super.launch(reset); }
  private rows(at: string): Array<[string, () => void, boolean?]> {
    const go = (to: string) => () => { this.stack.push(to); };
    if (at === 'home') return ['Shoes', 'Hats', 'Coats'].map((n): [string, () => void] => [n, go(n)]);
    if (at === 'sort') return ['Popular', 'Newest', 'Cheapest', 'Nearest'].map((n): [string, () => void, boolean] => [n, () => { this.sort = n; this.stack.pop(); }, n === this.sort]);
    if (at.startsWith('item')) return [['Buy', () => {}]];
    return [[`Sort, ${this.sort}`, go('sort')], ['Cart', () => {}], ...(this.same ? [] : [[`${at} one`, go(`item ${at}`)] as [string, () => void]])];
  }
  nodes(at: string): SemanticNode[] {
    return [...(at === 'sort' ? [] : [{ ref: 't', role: 'heading', name: at, rect: { x: 16, y: 40, width: 300, height: 40 } } as SemanticNode]), ...this.rows(at).map(([name, , on], i): SemanticNode => ({ ref: `b${i}`, role: 'button', name, rect: { x: 16, y: 120 + i * 60, width: 328, height: 50 }, ...(on ? { states: { selected: true } } : {}) }))];
  }
  tapped(n: SemanticNode): void { this.rows(this.at!)[Number(n.ref.slice(1))]?.[1](); }
}
const shop = async (same: boolean): Promise<ScreenGraph> => reread((await exploreApp({ engine: new SortedShop(same), platform: 'ios', app: 'com.example.sorted-shop', settleMs: 0, maxSteps: 200 })).graph);

describe('다른 화면은 묶지 않는다', () => {
  it.each([['상품이 다른', false], ['버튼까지 모두 같은', true]])('%s 갈래들은 이름이 다르면 따로다. 정렬 메뉴는 하나다', async (_what, same) => {
    const g = await shop(same);
    for (const t of ['Shoes', 'Hats', 'Coats']) expect(g.screens.filter((s) => s.title === t), t).toHaveLength(1);
    expect(g.screens.filter((s) => s.actions.some((a) => a.label === 'Cheapest'))).toHaveLength(1);
    expect(groupCopies(g)).toBeUndefined();
  });

  it('값이 붙는 버튼이 없는 앱의 기록은 묶을 것이 없다', async () => {
    const { graph } = await exploreApp({ engine: new ButtonApp(), platform: 'android', app: 'com.example.app', settleMs: 0, maxSteps: 200 });
    expect(groupCopies(reread(graph))).toBeUndefined();
  });

  it('빈 칸에 찾을 말을 넣어 열린 결과는, 제목이 그 말이어도 찾는 화면과 다르다', async () => {
    class Search extends StackApp {
      term = '';
      constructor() { super('search', 'com.example.search'); }
      override launch(reset: boolean): void { this.term = ''; super.launch(reset); }
      nodes(at: string): SemanticNode[] {
        const field: SemanticNode = { ref: 'f', role: 'textbox', name: 'Find', ...(this.term ? { value: this.term } : {}), rect: { x: 16, y: 100, width: 328, height: 44 } };
        return [{ ref: 't', role: 'heading', name: at === 'search' ? 'Find a place' : this.term, rect: { x: 16, y: 40, width: 300, height: 40 } }, field,
          ...(at === 'search' ? ['Near me', 'Recent'] : ['Map', 'Filter', 'First place', 'Second place']).map((name, i): SemanticNode => ({ ref: `b${i}`, role: 'button', name, rect: { x: 16, y: 160 + i * 60, width: 328, height: 50 } }))];
      }
      tapped(): void {}
      override async perform(...[ref, action, arg]: Parameters<StackApp['perform']>): Promise<void> { await super.perform(ref, action, arg); if (action === 'type') { this.term = arg ?? ''; this.keyboardShown = false; this.stack.push('results'); this.setRoot(this.tree()); } }
    }
    const { graph } = await exploreApp({ engine: new Search(), platform: 'android', app: 'com.example.search', settleMs: 0, maxSteps: 20 });
    expect(graph.screens).toHaveLength(2);
  });
});

describe('전에 나뉘어 적힌 기록 묶기', () => {
  /** 이 규칙이 생기기 전의 탐색기로 FoodTruckApp 을 120번 조작한 기록 */
  const before = reread(JSON.parse(fs.readFileSync(new URL('fixtures/food-truck-before-grouping.json', import.meta.url), 'utf8')) as ScreenGraph);

  it('도넛 편집과 메뉴의 사본을 처음 본 화면으로 묶고, 받은 기록은 고치지 않는다', async () => {
    const was = JSON.stringify(before), { graph, into } = groupCopies(before)!, g = reread(graph);
    expect(JSON.stringify(before)).toBe(was);
    expect([before.screens.length, g.screens.length]).toEqual([26, 19]);
    expect([editors(g).length, menus(g, 'Topping').length]).toEqual([2, 1]);
    expect(before.screens.filter((s) => !g.screens.some((x) => x.id === s.id)).map((s) => s.id).sort()).toEqual([...into.keys()].sort());
    // 다녀간 수와 순서는 잃지 않는다
    const visits = (x: ScreenGraph): number => x.screens.reduce((n, s) => n + s.visits, 0);
    expect([visits(g), g.history.length, g.steps]).toEqual([visits(before), before.history.length, before.steps]);
    expect(countsOf(g).untried).toBeLessThan(countsOf(before).untried / 2);
    expect(groupCopies(g)).toBeUndefined();
    expect(await failures(g)).toEqual([]);
  }, 60_000);

  it('오류와 시작 화면이 가리키던 것도 묶인 화면으로 옮긴다', () => {
    const { into } = groupCopies(before)!, [gone, kept] = [...into].find(([id]) => before.moves.some((m) => m.from === id))!;
    const action = before.moves.find((m) => m.from === gone)!.action;
    const { graph } = groupCopies({ ...before, root: gone, problems: [{ kind: 'crash', by: 'record', from: gone, action, summary: '지어낸 오류', count: 1 }, { kind: 'error-screen', by: 'words', screen: gone, summary: '지어낸 화면', count: 1 }] })!, g = reread(graph);
    expect(g.root).toBe(kept);
    expect(g.problems).toMatchObject([{ from: kept }, { screen: kept }]);
    expect(g.screens.find((s) => s.id === kept)!.actions.some((a) => a.id === g.problems![0]!.action)).toBe(true);
  });

  it('묶은 것에서 이어서 탐색해도 사본이 다시 생기지 않는다', async () => {
    const { graph, endedBy } = await explored(new FoodTruckApp(), { resume: reread(groupCopies(before)!.graph) }), g = reread(graph);
    expect(endedBy).toBe('done');
    expect(new Set(g.screens.map((s) => s.id)).size).toBe(g.screens.length);
    expect([editors(g).length, menus(g, 'Topping').length]).toEqual([2, 1]);
  }, 60_000);

  /** 어느 화면이든 앱의 이름으로 보던 때의 기록: 처음 연 글레이즈 메뉴가 앱과 이름이 같은 'Food Truck' 화면에 적혀, 앱의 메뉴와 글레이즈가 한 화면에 섞여 있다(실기 iPhone) */
  function mixedMenu(): { graph: ScreenGraph; app: string; glaze: string } {
    const g = structuredClone(before), app = g.screens.find((s) => s.title === 'Food Truck')!, glaze = g.screens.find((s) => s.id === menus(g, 'Glaze')[0])!;
    const at = g.history.findIndex((e) => e.arrived === glaze.id), [into, out] = [g.history[at]!, g.history[at + 1]!];
    if ('launch' in into || 'launch' in out) throw new Error('메뉴를 열고 고른 기록이 없음');
    const move = (from: string, action: string, to: string, by: number): void => {
      const had = g.moves.find((m) => m.from === from && m.action === action && m.to === to);
      if (had) had.count += by; else g.moves.push({ from, action, to, count: by });
      g.moves = g.moves.filter((m) => m.count > 0);
    };
    move(into.from, into.action, glaze.id, -1); move(glaze.id, out.action, out.arrived, -1);
    move(into.from, into.action, app.id, 1); move(app.id, out.action, out.arrived, 1);
    into.arrived = app.id; out.from = app.id;
    app.actions.push(...glaze.actions.filter((a) => !app.actions.some((x) => x.id === a.id)));
    app.tried.push(out.action);
    app.selections!.push(glaze.selections![0]!);
    app.titles!.push('screen');
    return { graph: reread(g), app: app.id, glaze: glaze.id };
  }

  it('고르는 메뉴가 잘못 섞여 적힌 화면은 메뉴로 보지 않는다: 다른 메뉴까지 묶지 않는다', () => {
    const { graph: old, app, glaze } = mixedMenu(), { graph, into } = groupCopies(old)!, g = reread(graph);
    expect(into.get(glaze)).toBeUndefined();
    expect([...into.values()]).not.toContain(app);
    expect(menus(g, 'Glaze').sort()).toEqual([app, glaze].sort());
    expect(g.screens).toHaveLength(groupCopies(before)!.graph.screens.length);
    const open = new FoodTruckApp();
    open.launch(true);
    expect([placesOf(old).isAt(open.tree(), app), placesOf(g).isAt(open.tree(), app)]).toEqual([false, false]);
    open.stack = ['menu'];
    expect([placesOf(old).isAt(open.tree(), app), placesOf(g).isAt(open.tree(), app)]).toEqual([true, true]);
  });

  it.each([['나뉘어 적힌 기록', () => before], ['메뉴가 섞여 적힌 기록', () => mixedMenu().graph], ['묶은 기록', () => groupCopies(before)!.graph]])('%s에서, 가는 길이 적힌 화면은 모두 테스트가 만들어진다(고르고 돌아온 길뿐이어도)', (_what, make) => {
    const g = make();
    expect(screenTests(g).skipped.map((s) => s.title)).toEqual([]);
  });

  it('처음 본 모습에 버튼이 덜 적혔거나 막대의 이름이 없어도, 칸에 담긴 글이 제목인 것을 본 편집 화면은 연 곳마다 하나로 묶는다', () => {
    const g = structuredClone(before), [side] = editors(g).filter((id) => g.moves.some((m) => m.from === 's2' && m.to === id)), s = g.screens.find((x) => x.id === side)!;
    // 실기에서는 이름을 바꿀 때의 처음 모습에 재료 버튼이 아직 없었다
    const first = g.screens.find((x) => x.actions.some((a) => a.tool === 'type' && a.element?.includes('Donut Name') && x.tried.includes(a.id)))!;
    first.elements = first.elements.filter((e) => !/Dough|Glaze|Topping/.test(e.key));
    const out = groupCopies(reread(g))!;
    expect(editors(out.graph)).toHaveLength(2);
    expect(editors(out.graph)).toContain(s.id);
  });

  /** 목록의 항목마다 이름 칸과 정렬 버튼이 있는 화면이 열리는 기록. typed 면 이름 칸에 넣은 글이 제목이 된 것을 봤다 */
  function items(typed: boolean): ScreenGraph {
    type Screen = ScreenGraph['screens'][number];
    const el = (role: string, name: string, does: 'tap' | 'type', selected = false) => ({ key: `|${role}|${name}`, role, name, does: [does], find: { role, name, exact: true }, ...(selected ? { states: { selected: true } } : {}) });
    const screen = (id: string, title: string, names: string[], field = false, on?: string): Screen => {
      const elements = [...names.map((n) => el('button', n, 'tap', n === on)), ...(field ? [el('textbox', 'Name', 'type')] : [])] as Screen['elements'];
      const actions = elements.map((e) => (e.role === 'textbox' ? { id: `type:${e.key}`, tool: 'type' as const, label: "'test' 입력: Name", element: e.key, text: 'test', find: e.find! } : { id: `tap:${e.key}`, tool: 'tap' as const, label: e.name!, element: e.key, find: e.find! }));
      return { id, title, titles: [title], depth: 1, visits: 1, fingerprints: [`f-${id}`], elements, selections: [on ? [on] : []], actions, tried: [] };
    };
    const body = ['List', 'Size, Big', 'Color, Red'], tap = (from: string, name: string, to: string) => ({ from, to, action: `tap:|button|${name}`, count: 1 });
    const moves = [tap('s1', 'Alpha', 's2'), tap('s2', 'Size, Big', 's5'), tap('s5', 'Small', 's2'), tap('s1', 'Beta', 's3'), { from: 's3', to: 's4', action: 'type:|textbox|Name', count: 1 }];
    return {
      schema: 'sg-1', app: { platform: 'ios', id: 'com.example.items' }, root: 's1', steps: moves.length, moves,
      history: [{ launch: true, reset: false, arrived: 's1' }, ...moves.map((m) => ({ from: m.from, action: m.action, arrived: m.to }))],
      screens: [screen('s1', 'List', ['Alpha', 'Beta']), screen('s2', 'Alpha', [...body, 'Alpha'], true), screen('s3', 'Beta', [...body, 'Beta'], true), screen('s4', typed ? 'test' : 'Sent', typed ? [...body, 'test'] : [...body, 'Beta'], true), screen('s5', 'screen', ['Big', 'Small', 'Medium'], false, 'Big'),
        // 막대의 이름이 사라진 모습. 오는 길은 적히지 않았다
        screen('s6', 'Item', body, true)],
    };
  }
  it('칸에 넣은 글이 제목이 된 것을 봤으면, 이름을 단 버튼만 다른 화면은 하나다', () => {
    const { graph } = groupCopies(reread(items(true)))!;
    expect(reread(graph).screens.map((s) => s.id)).toEqual(['s1', 's2', 's5']);
  });
  it('넣은 글이 제목이 된 적이 없으면(댓글 칸) 이름이 다른 화면은 버튼이 모두 같아도 따로다', () => {
    const made = groupCopies(reread(items(false)))?.graph ?? items(false);
    expect(made.screens.map((s) => s.title)).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Item']));
  });
});
