// 자리와 선. 같은 그래프를 열면 지금 QA Factory 캔버스와 화면 수·이동 수가 같다(spec 0009 의 끝난 것으로 보는 기준).
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { cardHeight, curve, fitView, layoutGraph, linesOf, MAX_ZOOM, MIN_ZOOM, narrow, reveal, zoomAt } from '../src/screen-graph/layout.ts';
import { screenName, untried } from '../src/screen-graph/model.ts';
import { oldGraph, shopGraph } from './graph.ts';

const box = (x: number, y: number, h = 100) => ({ x, y, w: 180, h });
const scr = (id: string, depth: number, extra: Partial<GraphScreen> = {}): GraphScreen => ({ id, title: id, depth, visits: 1, size: { width: 100, height: 200 }, fingerprints: [], elements: [], actions: [], tried: [], ...extra });
const graph = (screens: GraphScreen[], moves: ScreenGraph['moves'] = []): ScreenGraph => ({ schema: 'sg-1', app: { platform: 'fake' }, root: screens[0]!.id, steps: 0, screens, moves, history: [] });

describe('QA Factory 캔버스와 같은 그래프', () => {
  const old = oldGraph(), g = shopGraph(), oldScreens = old.nodes.filter((n) => n.id !== 'external');

  it('카드 수: 화면 + 앱 밖', () => {
    const boxes = layoutGraph(g);
    expect(boxes.size).toBe(old.nodes.length);
    expect(boxes.size - Number(boxes.has(OUTSIDE_APP))).toBe(oldScreens.length);
    expect(boxes.has(OUTSIDE_APP)).toBe(old.nodes.some((n) => n.id === 'external'));
  });

  it('이동 수: 모두 켜면 전부, 끄면 뒤로 가기만 빠진다', () => {
    const boxes = layoutGraph(g);
    expect(linesOf(g, boxes, { showBack: true })).toHaveLength(old.edges.length);
    const forward = old.edges.filter((e) => e.action.type !== 'back').length;
    expect(forward).toBeLessThan(old.edges.length); // 이 기록에 뒤로 가기가 있어야 뜻이 있다
    expect(linesOf(g, boxes, { showBack: false })).toHaveLength(forward);
  });

  it('해 보지 않은 조작 수도 화면마다 같다', () => {
    expect(Object.fromEntries(g.screens.map((s) => [s.id, untried(s).length]))).toEqual(Object.fromEntries(oldScreens.map((n) => [n.id, n.actions.filter((a) => !n.tried.includes(`${a.type}:${a.target}`)).length])));
  });
});

describe('자리', () => {
  it('시작에서 먼 순서로 열을 나누고, 셋을 넘으면 옆 열로, 앱 밖은 맨 오른쪽', () => {
    const g = graph([scr('a', 0, { actions: [{ id: 'back', tool: 'back', label: 'back' }] }), ...['b', 'c', 'd', 'e'].map((id) => scr(id, 1)), scr('f', 2)], [{ from: 'a', to: OUTSIDE_APP, action: 'back', count: 1 }]);
    const b = layoutGraph(g);
    const columns = new Map<number, string[]>();
    for (const [id, at] of b) columns.set(at.x, [...(columns.get(at.x) ?? []), id]);
    expect([...columns.values()]).toEqual([['a'], ['b', 'c', 'd'], ['e'], ['f'], [OUTSIDE_APP]]);
    expect(b.get('c')!.y).toBe(b.get('b')!.h + 48);
  });

  it('카드 높이는 화면 비율을 따르되, 끝까지 이어 찍은 긴 그림은 자른다. 크기를 모르면 글자만', () => {
    expect(cardHeight(scr('a', 0))).toBe(164 * 2 + 68);
    expect(cardHeight(scr('a', 0, { size: { width: 100, height: 9000 } }))).toBe(410 + 68);
    const { size: _size, ...unknown } = scr('a', 0);
    expect(cardHeight(unknown)).toBe(68);
  });

  it('선: 앞으로는 오른쪽 변에서 왼쪽 변, 되돌아가면 왼쪽 변에서 오른쪽 변, 같은 열과 자기 자신은 오른쪽으로 돈다', () => {
    expect(curve(box(0, 0), box(320, 0)).d).toBe('M180,50C250,50 250,50 320,50');
    expect(curve(box(320, 0), box(0, 0)).d).toMatch(/^M320,74C.* 180,74$/);
    expect(curve(box(0, 0), box(0, 200)).mid[0]).toBeGreaterThan(180);
    const own = box(0, 0);
    expect(curve(own, own).d).toMatch(/^M180,36C24\d.* 180,64$/);
  });

  it('고른 화면에 닿는 이동은 뒤로 가기라도 그리고, 같은 두 화면의 이동은 글자를 나란히 둔다', () => {
    const act = (id: string, tool: 'tap' | 'back') => ({ id, tool, label: id });
    const g = graph([scr('a', 0, { actions: [act('x', 'tap'), act('y', 'tap')] }), scr('b', 1, { actions: [act('back', 'back')] })], [{ from: 'a', to: 'b', action: 'x', count: 1 }, { from: 'a', to: 'b', action: 'y', count: 1 }, { from: 'b', to: 'a', action: 'back', count: 1 }]);
    const b = layoutGraph(g);
    const off = linesOf(g, b, { showBack: false });
    expect(off.map((l) => l.action.id)).toEqual(['x', 'y']);
    expect(off[1]!.label[1] - off[0]!.label[1]).toBe(14);
    const on = linesOf(g, b, { showBack: false, selected: 'b' });
    expect(on.map((l) => [l.action.id, l.on, l.back])).toEqual([['x', true, false], ['y', true, false], ['back', true, true]]);
  });
});

describe('보기', () => {
  it('전체 보기는 모든 카드를 담고, 커도 1.2배', () => {
    const boxes = new Map([['a', box(-100, -50)], ['b', box(900, 700)]]);
    const v = fitView(boxes, 800, 600);
    for (const b of boxes.values()) {
      expect(v.x + b.x * v.k).toBeGreaterThanOrEqual(0); expect(v.x + (b.x + b.w) * v.k).toBeLessThanOrEqual(800);
      expect(v.y + b.y * v.k).toBeGreaterThanOrEqual(0); expect(v.y + (b.y + b.h) * v.k).toBeLessThanOrEqual(600);
    }
    expect(fitView(new Map([['a', box(0, 0)]]), 2000, 2000).k).toBe(1.2);
    expect(fitView(new Map(), 0, 0).k).toBe(MIN_ZOOM);
  });

  it('확대는 가리킨 곳을 지키고 한계를 넘지 않는다', () => {
    const v = zoomAt({ x: 10, y: 20, k: 1 }, 2, 110, 220);
    expect(v).toEqual({ x: -90, y: -180, k: 2 });
    expect(zoomAt(v, 100, 0, 0).k).toBe(MAX_ZOOM);
  });

  it('상세가 열려 좁아지면: 모두 보이던 카드는 계속 모두 보이고, 일부만 보고 있었거나 가려지지 않으면 그대로', () => {
    const boxes = new Map([['a', box(0, 0)], ['b', box(320, 0)], ['c', box(640, 0)]]), wide = [1000, 600] as const, less = [660, 600] as const;
    const all = fitView(boxes, ...wide), v = narrow(all, boxes, wide, less);
    expect(all.x + 820 * all.k).toBeGreaterThan(660); // 그대로 두면 마지막 카드가 가려진다
    expect(v.k).toBeLessThan(all.k);
    expect(v.x + 820 * v.k).toBeLessThanOrEqual(660);
    const some = { x: -400, y: 0, k: 1 }, small = { x: 0, y: 0, k: 0.5 }, right = { x: 580, y: 0, k: 0.5 };
    expect(narrow(some, boxes, wide, less)).toBe(some);
    expect(narrow(small, boxes, wide, less)).toBe(small);
    expect(narrow(right, boxes, wide, less).k).toBe(0.5); // 줄여 둔 것을 키우지는 않는다
  });

  it('밖에 있는 카드만 보이게 옮긴다', () => {
    const v = { x: 0, y: 0, k: 1 };
    expect(reveal(v, box(100, 100), 800, 600)).toBe(v);
    expect(reveal(v, box(900, 100), 800, 600)).toEqual({ x: -304, y: 0, k: 1 });
    expect(reveal(v, box(-50, 100, 900), 800, 600)).toEqual({ x: 74, y: -76, k: 1 }); // 다 담을 수 없으면 위부터
  });
});

it('여러 항목을 묶은 화면은 몇 개인지 붙인다', () => { expect(screenName(scr('a', 0, { title: '린넨 셔츠', titles: ['린넨 셔츠', '머그컵', '가방'] }))).toBe('린넨 셔츠 외 2개'); });
