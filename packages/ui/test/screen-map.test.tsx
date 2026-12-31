// @vitest-environment jsdom
// 지도(ScreenMap)와 그 계산: 처음 간 길로 놓기, 겹치지 않음, 약한 곳, 카드·작은 네모·순서의 세 모습과 누르기.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OUTSIDE_APP, type ScreenGraph } from '@sinclair/protocol';
import { crashNode, firstPath, isBigMap, nodeOfProblem, problemOf, ScreenMap, weakSpots, type TestState } from '../src/index.ts';
import { firstMoves, placeScreens, type Place } from '../src/screen-graph/map-layout.ts';
import { untried } from '../src/screen-graph/model.ts';
import { shopGraph } from './graph.ts';

afterEach(cleanup);
const graph = shopGraph(), by = (title: string) => graph.screens.find((s) => s.title === title)!;
const me = by('내 정보'), orders = by('주문 내역'), toOrders = graph.moves.find((m) => m.from === me.id && m.to === orders.id)!.action;
const troubled: ScreenGraph = { ...graph, problems: [
  { kind: 'crash', by: 'record', from: me.id, action: toOrders, summary: 'E', count: 1 },
  { kind: 'error-screen', by: 'words', from: me.id, action: toOrders, screen: orders.id, summary: '문제가 발생했습니다', count: 1 },
  { kind: 'anr', by: 'dialog', summary: '모르는 곳', count: 1 },
] };
const overlaps = (a: Place, b: Place): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const SIZE = { width: 100, height: 120, crashHeight: 50, colGap: 60, rowGap: 20 };

describe('자리', () => {
  it('모든 화면과 앱이 꺼진 곳이 처음 간 앞자리의 옆 열에, 겹치지 않게 놓인다', () => {
    for (const maxRows of [0, 2, 50]) {
      const places = placeScreens(troubled, { ...SIZE, maxRows });
      expect([...places.keys()].sort()).toEqual([...graph.screens.map((s) => s.id), crashNode(0)].sort());
      const all = [...places.values()];
      expect(all.flatMap((a, i) => all.slice(i + 1).filter((b) => overlaps(a, b)))).toEqual([]);
      for (const [id, p] of places) if (p.from) expect(Math.abs(p.x - places.get(p.from)!.x), id).toBe(160);
      expect(places.get(graph.root)!.from).toBeUndefined();
      expect(places.get(crashNode(0))!.from).toBe(me.id);
    }
  });

  it('한 열이 길어지면 시작 화면의 양쪽으로 나눈다', () => {
    const wide: ScreenGraph = { ...graph, history: [], screens: [...Array(9)].map((_, i) => ({ ...graph.screens[0]!, id: `w${i}` })), root: 'w0', moves: [...Array(8)].map((_, i) => ({ ...graph.moves[0]!, from: 'w0', to: `w${i + 1}` })) };
    const sides = (maxRows: number) => [...placeScreens(wide, { ...SIZE, maxRows }).values()].filter((p) => p.left).length;
    expect(sides(8)).toBe(0);
    expect(sides(4)).toBe(4);
  });

  it('처음 간 길: 순서(history)가 있으면 그대로, 없으면 이동으로 잇는다. 앱 밖을 거쳐 온 것은 어디서 왔는지 모른다', () => {
    const path = firstPath(graph, orders.id);
    expect(path[0]!.from).toBe(graph.root);
    expect(path.at(-1)!.to).toBe(orders.id);
    path.slice(1).forEach((m, i) => expect(m.from).toBe(path[i]!.to));
    const s = (id: string) => ({ ...graph.screens[0]!, id }), move = (from: string, to: string) => ({ ...graph.moves[0]!, from, to });
    const through: ScreenGraph = { ...graph, root: 'a', screens: [s('a'), s('b')], moves: [], history: [{ launch: true, reset: true, arrived: 'a' }, { from: 'a', action: 'x', arrived: OUTSIDE_APP }, { from: OUTSIDE_APP, action: 'y', arrived: 'b' }] };
    expect(firstMoves(through).size).toBe(0);
    expect([...firstMoves({ ...through, screens: [s('a'), s('b'), s('c')], history: [], moves: [move('b', 'c'), move('a', 'b')] })].map(([to, m]) => `${m.from}>${to}`)).toEqual(['a>b', 'b>c']);
  });

  it('오류의 자리: 꺼진 것은 따로 한 자리, 나머지는 그 화면, 모르면 없다', () => {
    expect([0, 1, 2].map((i) => nodeOfProblem(troubled, i))).toEqual(['!0', orders.id, undefined]);
    expect([problemOf('!12'), problemOf('s1')]).toEqual([12, undefined]);
  });
});

describe('약한 곳', () => {
  const full: ScreenGraph = { ...troubled, screens: troubled.screens.map((s) => ({ ...s, tried: s.actions.map((a) => a.id) })) };
  it('확실한 오류, 테스트 실패, 추측, 버튼 많이 남음, 테스트 없음 순서. 한 화면의 까닭은 모두 말한다', () => {
    const many = full.screens.reduce((a, b) => (b.actions.length > a.actions.length ? b : a));
    const g: ScreenGraph = { ...full, screens: full.screens.map((s) => (s.id === many.id ? { ...s, tried: s.actions.slice(4).map((a) => a.id) } : s)) };
    const tests: Record<string, TestState> = { ...Object.fromEntries(g.screens.map((s) => [s.id, 'passed' as const])), [orders.id]: 'failed', [me.id]: 'none', [graph.root]: 'unknown' };
    expect(weakSpots(g, tests).map((w) => [w.node, w.tone, w.reasons.map((r) => r.text)])).toEqual([
      [orders.id, 'failed', ['테스트가 실패했어요', '오류 화면 같아요']], ['!0', 'sure', ['앱이 꺼졌어요']], [many.id, 'untried', ['안 눌러 본 버튼 4개']], [me.id, 'untested', ['테스트가 없어요']],
    ]);
  });
  it('테스트를 주지 않으면 테스트는 따지지 않고, 버튼이 셋 남은 화면은 약하지 않다', () => {
    const g: ScreenGraph = { ...full, problems: [], screens: full.screens.map((s) => ({ ...s, tried: s.actions.slice(3).map((a) => a.id) })) };
    expect(weakSpots(g)).toEqual([]);
  });
});

it('빈 화면과 로그에만 남은 오류도 짐작이다: 그 화면에 물음표로', () => {
  const g: ScreenGraph = { ...graph, screens: graph.screens.map((s) => ({ ...s, tried: s.actions.map((a) => a.id) })), problems: [
    { kind: 'blank', by: 'empty', from: me.id, action: toOrders, screen: orders.id, summary: '빈 화면', count: 1 }, { kind: 'log-error', by: 'log', from: me.id, action: toOrders, summary: 'HTTP 500', count: 1 },
  ] };
  expect(weakSpots(g).map((w) => [w.node, w.tone, w.sign, w.reasons.map((r) => r.text)])).toEqual([[me.id, 'guess', '?', ['로그에 오류가 남았어요']], [orders.id, 'guess', '?', ['빈 화면 같아요']]].sort((a, b) => graph.screens.findIndex((s) => s.id === a[0]) - graph.screens.findIndex((s) => s.id === b[0])));
});

describe('ScreenMap', () => {
  const show = (over: Partial<Parameters<typeof ScreenMap>[0]> = {}) => { const onSelect = vi.fn(), onSelectProblem = vi.fn(); const view = render(<ScreenMap graph={troubled} imageUrl={() => undefined} onSelect={onSelect} onSelectProblem={onSelectProblem} {...over} />); return { ...view, onSelect, onSelectProblem }; };
  const press = (el: HTMLElement) => { fireEvent.pointerDown(el, { button: 0, clientX: 5, clientY: 5 }); fireEvent.pointerUp(el, { clientX: 5, clientY: 5 }); fireEvent.click(el, { detail: 1 }); };

  it('카드: 화면과 앱이 꺼진 곳을 누르고, 오류 표시는 따로 눌리고, Escape 로 닫는다', () => {
    const { container, onSelect, onSelectProblem, rerender } = show();
    expect(container.querySelectorAll('.sm-card')).toHaveLength(graph.screens.length + 1);
    press(screen.getByRole('button', { name: /^주문 내역(,|$)/ }));
    expect(onSelect.mock.calls).toEqual([[orders.id]]);
    press(screen.getByRole('button', { name: '내 정보에서 앱이 꺼졌어요' }));
    expect(onSelect).toHaveBeenLastCalledWith('!0');
    fireEvent.click(screen.getByRole('button', { name: '주문 내역: 오류 화면 같아요' }));
    expect(onSelectProblem.mock.calls).toEqual([[1]]);
    rerender(<ScreenMap graph={troubled} imageUrl={() => undefined} selected={orders.id} onSelect={onSelect} onSelectProblem={onSelectProblem} />);
    expect(screen.getByRole('button', { name: /^주문 내역(,|$)/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(undefined);
  });

  it('카드의 말: 시작 화면, 새로 찾음, 안 눌러 본 버튼 수', () => {
    const left = graph.screens.find((s) => untried(s).length)!;
    show({ fresh: new Set([left.id]) });
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
    expect(names.filter((n) => n.includes('시작 화면'))).toHaveLength(1);
    expect(names.find((n) => n.includes('새로 찾음'))).toContain(`안 눌러 본 버튼 ${untried(left).length}개`);
  });

  it('화면이 많으면 작은 네모로, 약한 곳만 이름이 붙는다', () => {
    const copies = [0, 1, 2].flatMap((i) => graph.screens.map((s) => ({ ...s, id: `${s.id}x${i}`, title: `${s.title} ${i}`, titles: [] })));
    const big: ScreenGraph = { ...graph, root: `${graph.root}x0`, screens: copies, moves: [], history: [], problems: [] };
    expect([isBigMap(graph), isBigMap(big)]).toEqual([false, true]);
    const weak = [{ node: `${orders.id}x1`, title: '주문 내역 1', reasons: [{ kind: 'test' as const, text: '테스트가 실패했어요' }], tone: 'failed' as const, sign: '×' }];
    const { container, onSelect } = show({ graph: big, weak });
    expect(container.querySelectorAll('.sm-tile')).toHaveLength(30);
    press(screen.getByRole('button', { name: '주문 내역 1, 테스트가 실패했어요' }));
    expect(onSelect).toHaveBeenLastCalledWith(`${orders.id}x1`);
    expect(screen.getByRole('list', { name: '표시 설명' }).textContent).toBe('×테스트 실패');
  });

  it('순서: 준 것만 차례로, 누른 것의 이름과 함께. 같은 화면을 두 번 지나도 된다', () => {
    const { container } = show({ flow: [{ node: me.id, acts: [{ label: '알림' }] }, { node: orders.id, acts: [] }, { node: me.id, acts: [{ label: '주문 내역', action: toOrders }] }, { node: '!0', acts: [] }] });
    expect([...container.querySelectorAll('.sm-card')].map((c) => c.getAttribute('aria-label'))).toEqual(['1. 내 정보', '2. 주문 내역', '3. 내 정보', '내 정보에서 앱이 꺼졌어요']);
    expect([...container.querySelectorAll('.sm-acts')].map((a) => a.textContent)).toEqual(['‘알림’', '‘주문 내역’']);
    expect(container.querySelectorAll('.sm-target')).toHaveLength(1);
  });
});
