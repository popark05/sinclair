// 고른 값이 이름에 붙는 버튼과 고르는 화면(values.ts): 기록에서 알아보고, 길과 확인에서 값에 매이지 않는다.
import { describe, expect, it } from 'vitest';
import type { GraphElement, GraphMove, GraphScreen, ScreenGraph } from '@sinclair/protocol';
import { choosersIn, pathTo, screenTests, ValueButtons } from '../src/index.ts';

const row = (i: number) => ({ x: 0, y: 40 + i * 50, width: 300, height: 44 });
const btn = (name: string, i: number, selected = false): GraphElement => ({ key: `|button|${name}`, role: 'button', name, does: ['tap'], rect: row(i), find: { role: 'button', name, exact: true }, ...(selected ? { states: { selected: true } } : {}) });
const screen = (id: string, title: string, names: string[], on?: string): GraphScreen => {
  const elements = [...(title ? [{ key: `|heading|${title}`, role: 'heading', name: title, rect: row(0), find: { role: 'heading', name: title, exact: true } }] : []), ...names.map((n, i) => btn(n, i + 1, n === on))];
  return { id, title: title || 'screen', depth: 1, visits: 1, fingerprints: [id], elements, selections: [on ? [on] : []], tried: [], actions: names.map((n) => ({ id: `tap:|button|${n}`, tool: 'tap', label: n, element: `|button|${n}`, find: { role: 'button', name: n, exact: true } })) };
};
const move = (from: string, name: string, to: string): GraphMove => ({ from, to, action: `tap:|button|${name}`, count: 1 });
const graph = (screens: GraphScreen[], moves: GraphMove[]): ScreenGraph => ({ schema: 'sg-1', app: { platform: 'ios', id: 'com.example.list' }, root: 's1', steps: moves.length, screens, moves, history: [{ launch: true, reset: false, arrived: 's1' }, ...moves.map((m) => ({ from: m.from, action: m.action, arrived: m.to }))] });
const SORTS = ['Popular', 'Newest', 'Cheapest', 'Nearest'];

describe('값이 붙는 버튼', () => {
  const home = screen('s1', 'Shoes', ['Sort, Popular', 'Boots, Brown', 'Cart']), sort = screen('s2', '', SORTS, 'Popular');
  const g = graph([home, sort, screen('s3', 'Brown boots', ['Buy'])], [move('s1', 'Sort, Popular', 's2'), move('s2', 'Newest', 's1'), move('s1', 'Boots, Brown', 's3')]);

  it('열린 화면에 그 값이 골라져 있고, 다른 것을 고르니 돌아왔을 때만이다', () => {
    const values = ValueButtons.of(g);
    expect([values.baseOf('|button|Sort, Newest'), values.baseOf('|button|Boots, Brown'), values.baseOf('|button|Cart')]).toEqual(['|button|Sort, ', undefined, undefined]);
    expect(values.same('|button|Sort, Newest', '|button|Sort, Cheapest')).toBe(true);
    expect(values.same('|button|Sort, Newest', '|link|Sort, Newest')).toBe(false);
    expect([...choosersIn(g).opened.keys()]).toEqual(['s2']);
    // 고르고 돌아온 것을 본 적이 없거나, 돌아가기로 돌아왔을 뿐이면 모른다
    expect(ValueButtons.of({ ...g, moves: g.moves.filter((m) => m.from !== 's2') }).size).toBe(0);
    expect(ValueButtons.of(graph([home, screen('s2', '', [...SORTS, 'Back'], 'Popular')], [move('s1', 'Sort, Popular', 's2'), move('s2', 'Back', 's1')])).size).toBe(0);
    expect(ValueButtons.of(graph([home, screen('s2', '', SORTS)], [move('s1', 'Sort, Popular', 's2'), move('s2', 'Newest', 's1')])).size).toBe(0);
  });

  it('고르고 돌아간 이동은 다른 길이 없을 때만 쓰고, 그때는 메뉴를 연 그 화면으로 간다', () => {
    const hats = screen('s1', 'Hats', ['Sort, Popular', 'Shoes', 'Cart']), shoes = { ...home, id: 's4' }, sale = screen('s5', 'On sale', ['Sort, Cheapest']);
    // 모자에서도 같은 메뉴를 연다. 세일은 신발에서 메뉴를 열어 골랐을 때만 봤다
    const two = graph([hats, sort, shoes, sale], [move('s1', 'Sort, Popular', 's2'), move('s2', 'Newest', 's1'), move('s1', 'Shoes', 's4'), move('s4', 'Sort, Popular', 's2'), move('s2', 'Nearest', 's4'), move('s4', 'Sort, Popular', 's2'), move('s2', 'Cheapest', 's5'), move('s5', 'Sort, Cheapest', 's2')]);
    const labels = (to: string): string[] => { const r = pathTo(two, to); return r.ok ? r.path.steps.map((s) => s.label) : [r.reason]; };
    expect(labels('s4')).toEqual(['Shoes']);
    expect(labels('s5')).toEqual(['Shoes', 'Sort, Popular', 'Cheapest']);
  });

  it('다른 버튼으로도 오는 화면은 고르는 화면이 아니다', () => {
    const more = (name: string) => graph([{ ...home, elements: [...home.elements, btn(name, 5)], actions: [...home.actions, { ...home.actions[0]!, id: `tap:|button|${name}`, label: name, element: `|button|${name}` }] }, sort], [...g.moves.slice(0, 2), move('s1', name, 's2')]);
    expect([...choosersIn(more('Menu')).opened.keys()]).toEqual([]);
    expect([...choosersIn(more('Back')).opened.keys()]).toEqual(['s2']);
  });

  it('값이 붙는 버튼은 값 없이 찾는다', () => {
    const menu = pathTo(g, 's2');
    expect(menu.ok && menu.path.steps.map((s) => [s.label, s.find])).toEqual([['Sort, Popular', { role: 'button', name: 'Sort, ' }]]);
    const code = screenTests(g).tests.find((t) => t.screen === 's1')!.code;
    expect(code).not.toContain('Sort, Popular');
    expect(code).toContain('Sort, ');
  });
});
