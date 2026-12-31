// @vitest-environment jsdom
// 지도(ScreenMap)와 그 계산: 처음 간 길로 놓기, 겹치지 않음, 약한 곳, 카드·작은 네모·순서의 세 모습과 누르기.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OUTSIDE_APP, type ScreenGraph } from '@sinclair/protocol';
import { cameBy, crashNode, firstPath, isBigMap, leftOn, nodeOfProblem, problemOf, ScreenMap, weakSpots, type TestState } from '../src/index.ts';
import { firstMoves, placeScreens, type Place } from '../src/screen-graph/map-layout.ts';
import { zoomUnfolding, type Boxes } from '../src/screen-graph/layout.ts';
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

  it('처음 간 길: 순서(history)가 있으면 그대로, 없으면 이동으로 잇는다', () => {
    const path = firstPath(graph, orders.id);
    expect(path[0]!.from).toBe(graph.root);
    expect(path.at(-1)!.to).toBe(orders.id);
    path.slice(1).forEach((m, i) => expect(m.from).toBe(path[i]!.to));
    const s = (id: string) => ({ ...graph.screens[0]!, id }), move = (from: string, to: string) => ({ ...graph.moves[0]!, from, to });
    const plain: ScreenGraph = { ...graph, root: 'a', screens: [s('a'), s('b')], moves: [], history: [] };
    expect([...firstMoves({ ...plain, screens: [s('a'), s('b'), s('c')], history: [], moves: [move('b', 'c'), move('a', 'b')] })].map(([to, m]) => `${m.from}>${to}`)).toEqual(['a>b', 'b>c']);
  });

  it('앱 밖에서 돌아온 화면과 거기서 간 화면들: 시작 쪽에서 눌러 간 적이 있으면 그 이동으로, 없으면 나가기 전 화면에 점선으로 잇고, 앱을 다시 켰으면 모르는 채로 둔다', () => {
    const s = (id: string) => ({ ...graph.screens[0]!, id, actions: [{ id: 'web', tool: 'tap' as const, label: '도움말 사이트' }] });
    const at = (from: string, arrived: string, action = 'x') => ({ from, action, arrived }), out = [at('b', OUTSIDE_APP, 'web'), at(OUTSIDE_APP, OUTSIDE_APP, 'back'), at(OUTSIDE_APP, 'm', 'back')];
    const g = (...history: ScreenGraph['history']): ScreenGraph => ({ ...graph, root: 'a', screens: ['a', 'b', 'm', 'n', 'o'].map(s), problems: [], moves: [], history: [{ launch: true, reset: true, arrived: 'a' }, at('a', 'b'), ...history] });
    const lines = (x: ScreenGraph) => [...firstMoves(x)].map(([to, m]) => `${m.from}${m.outside ? '~' : '>'}${to}`).toSorted();
    const inside = [at('m', 'n'), at('n', 'o')];
    // 뒤에 b 에서 n 을 눌러 갔고 o 에서 m 으로 갔다: 모두 누른 길로 시작까지 이어진다
    const joined = g(...out, ...inside, at('b', 'n'), at('o', 'm'));
    expect(lines(joined)).toEqual(['a>b', 'b>n', 'n>o', 'o>m']);
    expect(firstPath(joined, 'm').map((m) => m.from)).toEqual(['a', 'b', 'n', 'o']);
    // 누른 길이 없다. 뒤로 간 것은 길이 아니다
    const detour = g(...out, ...inside, at('b', 'n', 'back'));
    expect(lines(detour)).toEqual(['a>b', 'b~m', 'm>n', 'n>o']);
    expect([cameBy(detour, 'm'), cameBy(detour, 'n'), firstMoves(detour).get('m')]).toEqual(['outside', undefined, { from: 'b', action: 'web', outside: true }]);
    expect([...placeScreens(detour, { ...SIZE, maxRows: 4 })].filter(([, p]) => p.unpressed).map(([id]) => id)).toEqual(['m']);
    const { container } = render(<ScreenMap graph={detour} imageUrl={() => undefined} onSelect={() => {}} onSelectProblem={() => {}} />);
    expect(container.querySelectorAll('.sm-line-unpressed')).toHaveLength(1);
    expect(screen.getByRole('list', { name: '표시 설명' }).textContent).toMatch(/점선은 앱 밖을 거쳤거나 누른 버튼이 기록되지 않은 이동$/);
    // 앱을 다시 켠 뒤라면 나가기 전 화면에서 온 것이 아니다
    expect(lines(g(out[0]!, { launch: true, reset: false, arrived: OUTSIDE_APP }, out[2]!, ...inside))).toEqual(['a>b', 'm>n', 'n>o']);
  });

  it('앱을 켜거나 앱 밖에서 돌아와 처음 본 화면: 나중에 버튼으로 간 적이 있으면 그 이동으로 잇고, 없으면 어떻게 나왔는지 말한다', () => {
    const s = (id: string) => ({ ...graph.screens[0]!, id, actions: [{ id: 'up', tool: 'tap' as const, label: '뒤로' }] });
    const g: ScreenGraph = { ...graph, root: 'a', screens: ['a', 'b', 'c', 'd', 'e'].map(s), moves: [], history: [
      { launch: true, reset: true, arrived: 'a' }, { launch: true, reset: false, arrived: 'b' }, { from: 'b', action: 'x', arrived: 'c' },
      { from: OUTSIDE_APP, action: 'back', arrived: 'd' }, { from: 'c', action: 'back', arrived: 'd' }, { from: 'c', action: 'up', arrived: 'd' }, { launch: true, reset: false, arrived: 'e' },
      { from: 'c', action: 'x', arrived: 'b' }, // b 에서 온 화면이라 이으면 돈다
      { from: 'a', action: 'y', arrived: 'e' },
    ] };
    expect([...firstMoves(g)].map(([to, m]) => `${m.from}>${to}`)).toEqual(['b>c', 'a>e']);
    expect(['a', 'b', 'c', 'd', 'e'].map((id) => cameBy(g, id))).toEqual([undefined, 'launch', undefined, 'outside', undefined]);
    expect(cameBy({ ...g, history: [] }, 'b')).toBe('unknown');
  });

  it('어떻게 왔는지 모르는 화면에서 누른 것도 선이 되고, 누른 버튼 없이 나온 화면은 앞 화면에 점선으로 잇는다', () => {
    const s = (id: string, after?: string) => ({ ...graph.screens[0]!, id, ...(after ? { after } : {}) });
    const g: ScreenGraph = { ...graph, root: 'a', screens: [s('a'), s('b'), s('c'), s('d', 'c'), s('e'), s('f', 'e')], problems: [], moves: [], history: [
      { launch: true, reset: true, arrived: 'a' }, { from: 'b', action: 'x', arrived: 'c' }, { from: 'd', action: 'y', arrived: 'e' }, { from: 'f', action: 'z', arrived: 'e' },
    ] };
    expect([...firstMoves(g)]).toEqual([['c', { from: 'b', action: 'x' }], ['e', { from: 'd', action: 'y' }], ['d', { from: 'c' }], ['f', { from: 'e' }]]);
    expect(g.screens.map((x) => cameBy(g, x.id))).toEqual([undefined, 'unknown', undefined, 'after', undefined, 'after']);
    const places = placeScreens(g, { ...SIZE, maxRows: 4 });
    expect(['b', 'c', 'd'].map((id) => [places.get(id)!.from, places.get(id)!.unpressed])).toEqual([[undefined, undefined], ['b', undefined], ['c', true]]);
    // 서로가 서로의 앞이면 돌지 않는다. 순서가 없는 옛 기록에서도 시작 화면과 떨어진 이동을 버리지 않는다
    expect(firstMoves({ ...g, screens: [s('a'), s('b', 'c'), s('c', 'b')], history: [] }).size).toBe(1);
    expect([...firstMoves({ ...g, history: [], moves: [{ from: 'b', to: 'c', action: 'x', count: 1 }] })].slice(0, 1)).toEqual([['c', { from: 'b', action: 'x' }]]);
    const { container } = render(<ScreenMap graph={g} imageUrl={() => undefined} onSelect={() => {}} onSelectProblem={() => {}} />);
    expect(container.querySelectorAll('.sm-line-unpressed')).toHaveLength(2);
    expect(screen.getByRole('list', { name: '표시 설명' }).textContent).toMatch(/점선은 누른 버튼이 기록되지 않은 이동선이 없으면 온 길이 기록되지 않은 화면$/);
  });

  it('펼쳐지며 키우기: 가리킨 상자의 같은 곳이 그대로 있고, 줄이면 돌아온다', () => {
    const at = (h: number): Boxes => new Map([0, 1, 2].map((i) => [`s${i}`, { x: 0, y: i * (h + 40), w: 176, h }]));
    const small = at(54), tall = at(200), boxesAt = (k: number): Boxes => (k < 0.6 ? small : tall);
    const v = { x: 10, y: 20, k: 0.5 }, my = 20 + (2 * 94 + 27) * 0.5; // s2 의 가운데
    const next = zoomUnfolding(v, 1.5, 60, my, boxesAt);
    expect(next.y + (2 * 240 + 100) * next.k).toBeCloseTo(my);
    expect(next.x + ((60 - 10) / 0.5) * next.k).toBeCloseTo(60);
    const back = zoomUnfolding(next, 1 / 1.5, 60, my, boxesAt);
    expect([back.x, back.y, back.k].map((n) => +n.toFixed(6))).toEqual([10, 20, 0.5]);
    // 상자 아래의 빈 곳을 가리키면 그 상자에서 떨어진 만큼을 지킨다
    const gap = 20 + (54 + 10) * 0.5, over = zoomUnfolding(v, 1.5, 60, gap, boxesAt);
    expect(over.y + (200 + 10) * over.k).toBeCloseTo(gap);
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
    // 하나는 아무것도 안 눌러 본 화면
    const g: ScreenGraph = { ...graph, screens: graph.screens.map((s) => (s.id === orders.id ? { ...s, tried: [], actions: [{ id: 'tap:a', tool: 'tap', label: '환불 신청' }, ...s.actions] } : s)) }, left = orders;
    show({ graph: g, fresh: new Set([left.id]) });
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
    expect(names.filter((n) => n.includes('시작 화면'))).toHaveLength(1);
    expect(names.find((n) => n.includes('새로 찾음'))).toContain(`안 눌러 본 버튼 ${leftOn(g, left.id).own.length}개`);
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
    expect(screen.getByRole('list', { name: '표시 설명' }).textContent).toContain('×테스트 실패');
  });

  it('큰 지도: 확대하면 네모가 그림 든 카드로 펼쳐지고 줄이면 접힌다. 버튼은 그대로라 초점이 남고, 펼쳐지는 동안에도 겹치지 않는다', () => {
    const copies = [0, 1, 2].flatMap((i) => graph.screens.map((s) => ({ ...s, id: `${s.id}x${i}`, title: `${s.title} ${i}`, titles: [] })));
    const big: ScreenGraph = { ...graph, root: `${graph.root}x0`, screens: copies, moves: [], history: [], problems: [] };
    const { container } = show({ graph: big, imageUrl: (s) => `blob:${s.id}`, weak: [{ node: `${orders.id}x1`, title: '', reasons: [], tone: 'failed', sign: '×', test: 'failed' }] });
    const count = () => [container.querySelectorAll('.sm-tile').length, container.querySelectorAll('.sm-card').length, container.querySelectorAll('.sm-card img').length];
    const zoom = (name: string, n: number) => { for (let i = 0; i < n; i++) fireEvent.click(screen.getByRole('button', { name })); };
    const boxes = () => [...container.querySelectorAll<HTMLElement>('[data-screen]')].map((e) => { const [x, y] = [...e.style.transform.matchAll(/-?[\d.e-]+(?=px)/g)].map(Number); return { x: x!, y: y!, w: parseFloat(e.style.width), h: parseFloat(e.style.height) } as Place; });
    expect(count()).toEqual([30, 0, 0]);
    const one = container.querySelector<HTMLElement>(`[data-screen="${orders.id}x1"]`)!;
    one.focus();
    const heights = new Set<number>();
    for (let i = 0; i < 12; i++) { zoom('확대', 1); const all = boxes(); heights.add(all[0]!.h); expect(all.flatMap((a, n) => all.slice(n + 1).filter((b) => overlaps(a, b)))).toEqual([]); }
    expect(count()).toEqual([0, 30, 30]);
    expect(heights.size).toBeGreaterThan(2);
    expect(document.activeElement).toBe(one);
    expect(one.getAttribute('aria-label')).toContain('테스트가 실패했어요');
    zoom('축소', 12);
    expect(count()).toEqual([30, 0, 0]);
  });

  it('크게 확대하고 멈추면 보이는 카드의 그림만 원본으로 바뀌고, 줄이면 작은 그림으로 돌아온다', async () => {
    const room = [vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000), vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(700)];
    try {
      const { container } = show({ imageUrl: (s) => `blob:small-${s.id}`, sharpUrl: (s) => `blob:sharp-${s.id}`, selected: graph.root });
      const sharp = () => [...container.querySelectorAll<HTMLImageElement>('.sm-card img')].filter((i) => i.src.startsWith('blob:sharp-')).map((i) => i.src.slice('blob:sharp-'.length));
      const zoom = (name: string, n: number) => { for (let i = 0; i < n; i++) fireEvent.click(screen.getByRole('button', { name })); };
      expect(sharp()).toEqual([]);
      zoom('확대', 14);
      expect(sharp()).toEqual([]); // 움직이는 동안은 바꾸지 않는다
      await waitFor(() => expect(sharp()).toContain(graph.root));
      expect(sharp().length).toBeLessThan(graph.screens.length);
      zoom('축소', 6);
      await waitFor(() => expect(sharp()).toEqual([]));
    } finally { for (const r of room) r.mockRestore(); }
  });

  it('화면을 고르면 시작 화면부터 온 길이 이어지고, 나머지는 흐려진다', () => {
    const { container, rerender } = show();
    expect(container.querySelectorAll('.sm-dim')).toHaveLength(0);
    const again = (selected: string) => rerender(<ScreenMap graph={troubled} imageUrl={() => undefined} selected={selected} onSelect={() => {}} onSelectProblem={() => {}} />);
    again(orders.id);
    const way = [graph.root, ...firstPath(graph, orders.id).map((m) => m.to)];
    expect(way.length).toBeGreaterThan(2);
    expect([...container.querySelectorAll('.sm-way')].map((c) => c.getAttribute('data-screen')).sort()).toEqual([...way].sort());
    expect([...container.querySelectorAll('[data-way]')].map((c) => c.getAttribute('data-way')).sort()).toEqual(way.slice(1).sort());
    expect(container.querySelectorAll('.sm-card.sm-dim').length).toBeGreaterThan(0);
    expect(container.querySelector(`[data-screen="${orders.id}"]`)!.className).not.toContain('sm-dim');
    // 앱이 꺼진 곳까지의 길도 같다
    again('!0');
    expect(container.querySelector('[data-way="!0"] .sm-line-bad')).toBeTruthy();
    expect(container.querySelector('[data-way="!0"] text')!.textContent).toBe('주문 내역');
    // 시작 화면에는 온 길이 없다
    again(graph.root);
    expect(container.querySelectorAll('.sm-dim, .sm-way')).toHaveLength(0);
  });

  it('순서: 준 것만 차례로, 누른 것의 이름과 함께. 같은 화면을 두 번 지나도 된다', () => {
    const { container } = show({ flow: [{ node: me.id, acts: [{ label: '알림' }] }, { node: orders.id, acts: [] }, { node: me.id, acts: [{ label: '주문 내역', action: toOrders }] }, { node: '!0', acts: [] }] });
    expect([...container.querySelectorAll('.sm-card')].map((c) => c.getAttribute('aria-label'))).toEqual(['1. 내 정보', '2. 주문 내역', '3. 내 정보', '내 정보에서 앱이 꺼졌어요']);
    expect([...container.querySelectorAll('.sm-acts')].map((a) => a.textContent)).toEqual(['‘알림’', '‘주문 내역’']);
    expect(container.querySelectorAll('.sm-target')).toHaveLength(1);
  });
});
