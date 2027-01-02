// @vitest-environment jsdom
// 지도 탭(studio-graph 03·04·08): 지도 열기, 탐색의 시작 조건·진행·중지·끝, 화면과 오류의 상세, 순서만 보기, 약한 곳, 여기서 세션 시작, 앱마다 기억하는 '누르지 않을 버튼'.
import './jsdom-polyfills.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readScreenGraph } from '@sinclair/screen-graph';
import type { ScreenGraph } from '@sinclair/protocol';
import { avoidList, DEFAULT_AVOID } from '../src/renderer/src/explore-prefs.ts';
import { MapTab, type MapTabProps } from '../src/renderer/src/MapTab.tsx';
import { Workspace } from '../src/renderer/src/Workspace.tsx';
import type { ExploreEvent, GraphLoad, GraphSummaryView, StudioApi, StudioEvent } from '../src/shared/studio-ipc.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

vi.setConfig({ testTimeout: 20_000 });
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('; '));
const graph = read.value;
const GRAPH_ID = 'aaaaaaaaaaaa';
const summary = (id: string, app = '예시 상점'): GraphSummaryView => ({ id, graphId: GRAPH_ID, app, platform: 'android', screens: graph.screens.length, moves: graph.moves.length, steps: graph.steps, at: '2026-12-30T04:00:00.000Z', resume: { appId: app === '예시 상점' ? 'com.example.shop' : 'com.example.other', untried: 2, outOfReach: 0 } });

beforeEach(() => { localStorage.clear(); Object.assign(URL, { createObjectURL: () => 'blob:그림', revokeObjectURL: () => {} }); });
afterEach(cleanup);

function fake(over: Partial<NonNullable<StudioApi['graphs']>> = {}) {
  const calls: unknown[] = [];
  const listeners = new Set<(e: StudioEvent) => void>();
  const graphs: NonNullable<StudioApi['graphs']> = {
    explore: async (input) => { calls.push(['explore', input]); return { exploreId: 'e1' }; },
    stop: async (id) => { calls.push(['stop', id]); },
    list: async () => [summary('g2'), { ...summary('g1', '다른 앱'), at: '2026-12-31T04:00:00.000Z' }],
    load: async (id) => { calls.push(['load', id]); return { handle: `h-${id}`, graphId: GRAPH_ID, graph }; },
    group: async (id) => { calls.push(['group', id]); return { id: 'g3' }; },
    openDir: async () => ({ handle: 'h-dir', graphId: GRAPH_ID, graph }),
    log: async (_h, n) => `기록 ${n}`,
    shot: async (_h, s) => { calls.push(['shot', s]); return { type: 'image/png', data: btoa('x') }; },
    ...over,
  };
  const api = { graphs, onEvent: (cb: (e: StudioEvent) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } } as unknown as StudioApi;
  const emit = (payload: ExploreEvent, exploreId = 'e1') => act(async () => { for (const l of listeners) l({ kind: 'explore', exploreId, payload }); });
  return { api, calls, emit };
}
const map = (api: StudioApi, over: Partial<MapTabProps> = {}) => (
  <MapTab api={{ agentStatus: async () => ({ ready: true, model: 'm' }), getSettings: async () => ({ controlPlane: '', testsDir: '' }), ...(api as object) } as unknown as StudioApi} active deviceId="D" deviceLabel="기기 (…0001)" appId="com.example.shop" deviceInUse={false} isDeviceBusy={false} isSessionRunning={false}
    onExploreBusy={() => {}} onChecking={() => {}} onExploreActivity={() => {}} onOpenSettings={() => {}} onOpenTrace={() => {}} results={{}} session={{}} {...over} />
);
const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const isOff = (name: string): boolean => { const b = screen.getByRole('button', { name }) as HTMLButtonElement; return b.disabled || b.getAttribute('aria-disabled') === 'true'; };
const side = () => screen.getByLabelText('화면 흐름 옆 칸');
const drawn = () => screen.findByRole('group', { name: /^화면 흐름/ });
/** 지도의 카드 */
const card = (title: string) => act(async () => { fireEvent.click(within(screen.getByRole('group', { name: /^화면 흐름/ })).getByRole('button', { name: new RegExp(`^${title}(,|$)`) })); });
const by = (title: string) => graph.screens.find((s) => s.title === title)!;
const leftHere = (g: ScreenGraph, id: string): number => { const s = g.screens.find((x) => x.id === id)!; return s.actions.filter((a) => !s.tried.includes(a.id)).length; };
/** 지어낸 오류 둘: 버튼을 누르다 죽은 것과 오류로 보이는 화면 */
const [me, orders] = [by('내 정보'), by('주문 내역')], toOrders = graph.moves.find((m) => m.from === me.id && m.to === orders.id)!.action;
const troubled: ScreenGraph = { ...graph, problems: [
  { kind: 'error-screen', by: 'words', from: me.id, action: toOrders, screen: orders.id, summary: '문제가 발생했습니다', count: 1 },
  { kind: 'crash', by: 'record', from: me.id, action: toOrders, summary: 'java.lang.IllegalStateException: 빈 주문', log: 'logs/p1.txt', count: 2 },
] };
/** 상점을 세 벌 이어 붙인 큰 지도(화면 30개) */
const big: ScreenGraph = (() => {
  const copy = (id: string, i: number): string => (graph.screens.some((s) => s.id === id) ? `${id}x${i}` : id);
  const parts = [0, 1, 2].map((i) => ({
    screens: graph.screens.map((s) => ({ ...s, id: copy(s.id, i), title: `${s.title}${i ? ` ${i + 1}` : ''}`, titles: [], ...(i === 2 && s.id === me.id ? { actions: s.actions.map((a) => (a.tool === 'back' ? a : { ...a, label: `${a.label} 셋째` })), tried: [] } : {}) })),
    moves: graph.moves.map((m) => ({ ...m, from: copy(m.from, i), to: copy(m.to, i) })),
  }));
  const links = [1, 2].map((i) => ({ ...graph.moves[0]!, from: copy(graph.root, i - 1), action: graph.screens.find((s) => s.id === graph.root)!.actions[i]!.id, to: copy(graph.root, i) }));
  return { ...graph, root: copy(graph.root, 0), screens: parts.flatMap((p) => p.screens), moves: [...parts.flatMap((p) => p.moves), ...links], history: [], problems: [{ ...troubled.problems![1]!, from: copy(me.id, 1) }] };
})();

describe('지도 열기', () => {
  it('앱의 가장 최근 지도를 저절로 열고, 앱이 바뀌면 그 앱의 지도로 바꾼다. 고를 앱이 없으면 가장 최근 지도', async () => {
    const { api, calls } = fake();
    const loads = () => calls.filter((c) => (c as string[])[0] === 'load').map((c) => (c as string[])[1]);
    const view = render(map(api));
    await drawn();
    expect(loads()).toEqual(['g2']);
    await waitFor(() => expect(calls.filter((c) => (c as string[])[0] === 'shot')).toHaveLength(graph.screens.filter((s) => s.screenshot).length));
    view.rerender(map(api, { appId: 'com.example.other' }));
    await waitFor(() => expect(loads()).toEqual(['g2', 'g1']));
    view.rerender(map(api, { appId: 'com.example.none' })); // 지도가 없는 앱: 보던 것을 둔다
    expect(isOff('탐색 시작')).toBe(false);
    cleanup();
    render(map(api, { appId: '' }));
    await drawn();
    expect(loads()).toEqual(['g2', 'g1', 'g1']);
  });

  it('고른 값만 다른 화면이 나뉘어 있으면, 묶은 사본을 만들어 연다. 묶을 것이 없으면 그 메뉴가 없고, 못 묶으면 까닭을 말한다', async () => {
    let made = false;
    const open = () => press(/^(예시 상점|화면 흐름 고르기)/);
    const item = () => screen.queryByRole('menuitem', { name: /비슷한 화면 묶기/, hidden: true });
    const over = { list: async () => [...(made ? [{ ...summary('g3'), at: '2026-12-31T05:00:00.000Z' }] : []), { ...summary('g2'), grouped: 7 }] };
    const f = fake({ ...over, group: async (id) => { f.calls.push(['group', id]); made = true; return { id: 'g3' }; } });
    render(map(f.api));
    await drawn();
    await open();
    expect(item()!.textContent).toContain('화면 10개를 7개로 묶은 사본을 만들어요. 지금 것은 그대로 남아요');
    await act(async () => { fireEvent.click(item()!); });
    await waitFor(() => expect(f.calls).toContainEqual(['load', 'g3']));
    expect(f.calls).toContainEqual(['group', 'g2']);
    await open();
    expect(item()).toBeNull();
    cleanup();
    made = false;
    render(map(fake({ ...over, group: async () => { throw new Error('묶을 비슷한 화면이 없어요'); } }).api));
    await drawn();
    await open();
    await act(async () => { fireEvent.click(item()!); });
    expect(await screen.findByText(/비슷한 화면을 묶지 못했어요/)).toBeTruthy();
  });

  it('폴더 열기: 취소하면 그대로, 못 열면 사유', async () => {
    const answers: Array<() => Promise<GraphLoad | null>> = [async () => null, async () => { throw new Error('그래프가 없음: /x/graph.json'); }, async () => ({ handle: 'h', graphId: GRAPH_ID, graph })];
    const { api } = fake({ list: async () => [], openDir: () => answers.shift()!() });
    render(map(api));
    await screen.findByText('아직 화면 흐름이 없어요');
    const openFolder = async () => { await press(/^화면 흐름 열기/); await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /폴더 열기/ })); }); };
    await openFolder();
    expect(screen.getByText('아직 화면 흐름이 없어요')).toBeTruthy();
    await openFolder();
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join('')).toMatch(/화면 흐름을 열지 못했어요.*그래프가 없음: \/x\/graph\.json/);
    await openFolder();
    await drawn();
    expect(screen.queryByText('화면 흐름을 열지 못했어요')).toBeNull();
  });

  it('늦게 온 앞의 답이 나중에 고른 것을 덮지 않는다', async () => {
    const waiting = new Map<string, (g: GraphLoad) => void>();
    const { api } = fake({ load: (id) => new Promise((r) => { waiting.set(id, r); }) });
    const view = render(map(api));
    await waitFor(() => expect(waiting.has('g2')).toBe(true));
    view.rerender(map(api, { appId: 'com.example.other' }));
    await waitFor(() => expect(waiting.has('g1')).toBe(true));
    await act(async () => { waiting.get('g1')!({ handle: 'g1', graphId: GRAPH_ID, graph }); });
    await act(async () => { waiting.get('g2')!({ handle: 'g2', graphId: GRAPH_ID, graph: { ...graph, screens: graph.screens.slice(0, 1), moves: [] } }); });
    expect(side().textContent).toMatch(/화면 10개/);
  });
});

describe('탐색', () => {
  it('기기·앱이 없거나 앱 id 가 틀리거나 다른 일이 기기를 쓰면 시작할 수 없고 사유를 보인다', async () => {
    const { api } = fake({ list: async () => [] });
    const view = render(map(api));
    await press('탐색 설정');
    expect(screen.getByLabelText('탐색 대상').textContent).toBe('기기 (…0001) · com.example.shop');
    expect(isOff('탐색 시작')).toBe(false);
    for (const [props, why] of [[{ deviceId: '' }, /기기를 고르면/], [{ appId: '' }, /앱.*를 넣으면/], [{ appId: 'rm -rf' }, /올바르지 않아요/], [{ deviceInUse: true }, /다른 테스트 실행이/], [{ isDeviceBusy: true }, /테스트나 재생이/], [{ isSessionRunning: true }, /세션이/]] as const) {
      view.rerender(map(api, props));
      expect(screen.getByLabelText('탐색 대상').textContent).toMatch(why);
      expect(isOff('탐색 시작')).toBe(true);
    }
  });

  it('처음부터 새로: 지도가 그 자리에서 자라고, 방금 한 일이 옆에 쌓이고, 중지하면 끝난 까닭이 남는다', async () => {
    let size = 0;
    const part = (): ScreenGraph => { const ids = new Set(graph.screens.slice(0, size).map((s) => s.id)); return { ...graph, screens: graph.screens.filter((s) => ids.has(s.id)), moves: graph.moves.filter((m) => ids.has(m.from) && ids.has(m.to)), history: graph.history.filter((e) => !('from' in e) || (ids.has(e.from) && (!e.arrived || ids.has(e.arrived)))) }; };
    const { api, calls, emit } = fake({ load: async (id) => ({ handle: `h-${id}`, graphId: GRAPH_ID, graph: id === 'e1' ? part() : graph }) });
    const busy: boolean[] = [], said: Array<string | undefined> = [];
    render(map(api, { onExploreBusy: (b) => busy.push(b), onExploreActivity: (a) => said.push(a?.text) }));
    await drawn();
    await press('탐색 설정');
    fireEvent.change(screen.getByLabelText('누르지 않을 버튼'), { target: { value: ' 로그아웃 \n\n결제하기\n로그아웃' } });
    await press('처음부터 새로 탐색');
    expect(calls.at(-1)).toEqual(['explore', { deviceId: 'D', app: 'com.example.shop', steps: 60, avoid: ['로그아웃', '결제하기'] }]);
    expect(within(side()).getByRole('heading', { name: '앱을 켜고 있어요' })).toBeTruthy();
    expect(side().textContent).toContain('누르지 않는 버튼 2개');
    size = 3;
    await emit({ type: 'progress', steps: 4, screens: 3, moves: 2, untried: 7 });
    await emit({ type: 'progress', steps: 9, screens: 9, moves: 9 }, '다른-탐색');
    await drawn();
    expect(within(side()).getByRole('heading', { name: '탐색하고 있어요' })).toBeTruthy();
    expect(side().textContent).toMatch(/버튼 4번 눌렀어요 · 최대 60번.*3찾은 화면7안 눌러 본 버튼/);
    expect(within(screen.getByRole('list', { name: '방금 한 일' })).getAllByRole('listitem').length).toBeGreaterThan(1);
    expect(said.at(-1)).toBe('탐색하고 있어요 · 화면 3개 · 이동 2개');
    // 도는 동안 화면을 골랐다가 닫으면 진행으로 돌아온다
    await card(graph.screens[1]!.title);
    expect(within(side()).queryByRole('heading', { name: '탐색하고 있어요' })).toBeNull();
    await act(async () => { fireEvent.click(within(side()).getByRole('button', { name: '닫기' })); });
    expect(within(side()).getByRole('heading', { name: '탐색하고 있어요' })).toBeTruthy();
    await press('탐색 중지');
    expect(calls.at(-1)).toEqual(['stop', 'e1']);
    expect(isOff('탐색 중지')).toBe(true);
    await emit({ type: 'done', endedBy: 'stopped', steps: 5, screens: 3, moves: 2, untried: 6 });
    expect(within(side()).getByRole('heading', { name: '탐색을 멈췄어요' })).toBeTruthy();
    expect(side().textContent).toContain('중지했어요. 이어서 탐색할 수 있어요');
    expect(busy).toEqual([false, true, false]);
  });

  it('이어서 탐색이 기본이고, 새로 찾은 화면만 센다. 고른 화면에서만 이어서 할 수도 있다', async () => {
    const { api, calls, emit } = fake({ explore: async (input) => { calls.push(['explore', input]); return { exploreId: input.resume ?? 'e1' }; } });
    render(map(api));
    await drawn();
    await press('이어서 탐색');
    expect(calls.at(-1)).toEqual(['explore', expect.objectContaining({ app: 'com.example.shop', resume: 'g2', avoid: avoidList(DEFAULT_AVOID) })]);
    await emit({ type: 'progress', steps: 1, screens: 12, moves: 32, untried: 9 }, 'g2');
    expect(side().textContent).toContain('+2새 화면');
    await emit({ type: 'done', endedBy: 'done', steps: 9, screens: 12, moves: 35, untried: 3 }, 'g2');
    expect(side().textContent).toContain('갈 수 있는 곳을 다 돌았어요. 남은 버튼 3개는 지금 누를 수 없어요');
    await act(async () => { fireEvent.click(within(side()).getByRole('button', { name: '닫기' })); });
    await card('검색 결과');
    await press('여기부터 탐색');
    expect(calls.at(-1)).toEqual(['explore', expect.objectContaining({ resume: 'g2', only: by('검색 결과').id })]);
    // 가는 동안은 탐색으로 보이지 않는다
    expect(side().textContent).toContain('고른 화면으로 가고 있어요‘검색 결과’까지 · 앱을 다시 켜고 있어요');
    await emit({ type: 'going', at: { step: 2, total: 3, label: '검색' } }, 'g2');
    await emit({ type: 'log', line: '…' }, 'g2');
    expect(side().textContent).toContain('고른 화면으로 가고 있어요‘검색 결과’까지 · 3단계 중 2번째 · ‘검색’');
    await emit({ type: 'arrived' }, 'g2');
    expect(side().textContent).toContain('탐색하고 있어요‘검색 결과’에서 안 눌러 본 버튼을 눌러요');
    await emit({ type: 'done', endedBy: 'done', steps: 1, screens: 10, moves: 35, untried: 1 }, 'g2');
    const left = by('검색 결과').actions.filter((a) => !by('검색 결과').tried.includes(a.id)).length;
    expect(side().textContent).toContain(left ? `고른 화면에 남은 버튼 ${left}개는 지금 보이지 않거나 눌러지지 않아요` : '고른 화면의 버튼을 다 눌러 봤어요');
  });

  it('고른 화면에 가지 못하면 어디서 막혔는지 말하고, 그 화면을 다시 볼 수 있다', async () => {
    const said: Array<string | undefined> = [];
    const { api, emit } = fake({ explore: async () => ({ exploreId: 'g2' }) });
    render(map(api, { onExploreActivity: (a) => said.push(a?.state) }));
    await drawn();
    await card('검색 결과');
    await press('여기부터 탐색');
    await emit({ type: 'done', endedBy: 'unreached', detail: '3단계 중 2번째인 ‘검색’에서 멈췄어요. 이 버튼이 화면에 없어요. 지금은 ‘홈’ 화면이에요', steps: 0, screens: 10, moves: 35, untried: 1 }, 'g2');
    expect(within(side()).getByRole('heading', { name: '고른 화면에 가지 못했어요' })).toBeTruthy();
    expect(side().textContent).toContain('이 버튼이 화면에 없어요. 지금은 ‘홈’ 화면이에요. 다른 화면은 탐색하지 않았어요');
    expect(side().textContent).toContain('기기에서 그 화면을 직접 열어 두고 ‘여기부터 탐색’을 다시 누르면, 거기서 바로 시작해요');
    expect(said.at(-1)).toBe('fail');
    await press('검색 결과 화면 보기');
    expect(isOff('여기부터 탐색')).toBe(false);
  });

  it('갈 수 없는 화면에서는 탐색도 시작할 수 없고 까닭을 보인다', async () => {
    localStorage.clear();
    const { api } = fake();
    render(map(api));
    await drawn();
    await press('탐색 설정');
    fireEvent.change(screen.getByLabelText('누르지 않을 버튼'), { target: { value: '내 정보' } });
    await card('주문 내역');
    expect(side().textContent).toContain('누르지 않을 버튼을 눌러야만 갈 수 있음');
    const explore = screen.queryByRole('button', { name: '여기부터 탐색' });
    if (explore) expect(isOff('여기부터 탐색')).toBe(true);
    expect(isOff('여기서 세션 시작')).toBe(true);
  });

  it('누르지 않을 버튼을 비우고 시작하면 한 번 더 묻는다', async () => {
    const { api, calls } = fake({ list: async () => [] });
    render(map(api));
    await press('탐색 설정');
    fireEvent.change(screen.getByLabelText('누르지 않을 버튼'), { target: { value: ' ' } });
    await press('탐색 시작');
    expect(calls).toEqual([]);
    expect(screen.getByRole('alertdialog').textContent).toMatch(/누르지 않을 버튼이 비어 있어요/);
    await press('그래도 시작');
    expect(calls).toEqual([['explore', { deviceId: 'D', app: 'com.example.shop', steps: 60, avoid: [] }]]);
  });

  it('시작 응답보다 먼저 온 이벤트를 잃지 않는다', async () => {
    let answer!: (v: { exploreId: string }) => void;
    const { api, emit } = fake({ list: async () => [], explore: () => new Promise((r) => { answer = r; }) });
    render(map(api));
    await press('탐색 시작');
    await emit({ type: 'progress', steps: 1, screens: 2, moves: 1 });
    await emit({ type: 'done', endedBy: 'done', steps: 1, screens: 2, moves: 1 });
    await act(async () => { answer({ exploreId: 'e1' }); });
    expect(side().textContent).toContain('갈 수 있는 곳을 다 돌았어요');
  });

  it('시작하지 못하면 사유를 보이고, 보던 지도로 돌아간다', async () => {
    const { api } = fake({ explore: async () => { throw new Error("Error invoking remote method 'studio:request': Error: 세션·테스트 실행이 도는 중 — 끝난 뒤 탐색"); } });
    render(map(api));
    await drawn();
    await press('탐색 설정');
    await press('처음부터 새로 탐색');
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join('')).toMatch(/탐색하지 못했어요.*이 기기에서 다른 일이 실행되고 있어요/);
    await drawn();
  });

  it('누르지 않을 버튼은 앱마다 기억한다', async () => {
    const { api } = fake({ list: async () => [] });
    const view = render(map(api));
    await press('탐색 설정');
    const box = () => screen.getByLabelText('누르지 않을 버튼') as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: '로그아웃' } });
    view.rerender(map(api, { appId: 'com.example.other' }));
    expect(box().value).toBe(DEFAULT_AVOID); // 처음 여는 앱은 흔한 위험 버튼이 실제 값으로
    view.rerender(map(api));
    expect(box().value).toBe('로그아웃');
    expect(avoidList('a\r\n b \n\na')).toEqual(['a', 'b']);
  });
});

describe('고른 것', () => {
  it('화면: 남은 버튼과 이동, 여기까지 순서만 보기, 전체 지도로', async () => {
    const { api } = fake();
    render(map(api));
    await drawn();
    await card('주문 내역');
    expect(within(side()).getByRole('heading', { name: '주문 내역' })).toBeTruthy();
    await press('여기까지 순서만 보기');
    expect(screen.getByText(/에서 주문 내역까지$/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^\d+\. / }).map((b) => b.getAttribute('aria-label'))).toEqual(['1. 오늘의 상품', '2. 내 정보', '3. 주문 내역']);
    await press('← 전체 흐름으로');
    expect(screen.getByRole('button', { name: /^내 정보/ })).toBeTruthy();
    expect(within(side()).queryByRole('heading', { name: '주문 내역' })).toBeNull();
  });

  it('화면: 온 길을 거슬러 가고, 이 화면의 버튼과 여러 화면에 있는 버튼을 나눠 보인다. 이름은 보이는 것만 바뀐다', async () => {
    const odd: ScreenGraph = { ...graph, screens: graph.screens.map((s) => (s.id === orders.id ? { ...s, title: '본문 바로가기', titles: ['본문 바로가기'], tried: [] } : s)) };
    const { api, calls } = fake({ load: async (id) => ({ handle: `h-${id}`, graphId: GRAPH_ID, graph: odd }) });
    render(map(api));
    await drawn();
    await card('주문 내역'); // 눌러서 온 버튼의 이름
    expect(within(side()).getByRole('heading', { name: '주문 내역' })).toBeTruthy();
    expect(side().textContent).not.toContain('본문 바로가기');
    expect(within(side()).queryByRole('list', { name: '안 눌러 본 버튼' })?.textContent ?? '').not.toContain('뒤로');
    await press(/^다른 화면에도 있는 버튼 \d+개/);
    expect(within(side()).getByRole('list', { name: '다른 화면에도 있는 버튼' }).textContent).toContain('뒤로');
    await press('여기부터 탐색');
    expect(calls).toContainEqual(['explore', expect.objectContaining({ only: orders.id })]); // 화면은 id 로 넘긴다
    await card('주문 내역');
    const way = within(side()).getByRole('navigation', { name: '온 길' });
    expect(within(way).getAllByRole('button').map((b) => b.textContent)).toEqual(['관심사 고르기', '오늘의 상품', '내 정보']);
    await act(async () => { fireEvent.click(within(way).getByRole('button', { name: '내 정보' })); });
    expect(within(side()).getByRole('heading', { name: '내 정보' })).toBeTruthy();
  });

  it('화면: 앱 밖을 거쳐 온 길은 그렇다고 하고, 시작까지 이어지지 않으면 몇 번 누르면 나온다고 하지 않는다', async () => {
    const cut = (relaunched: boolean): ScreenGraph => {
      const i = graph.history.findIndex((e) => e.arrived === me.id), e = graph.history[i] as { from: string; action: string };
      const history: ScreenGraph['history'] = [...graph.history.slice(0, i), { ...e, arrived: 'outside' }, ...(relaunched ? [{ launch: true as const, reset: false, arrived: me.id }] : [{ from: 'outside', action: 'back', arrived: me.id }]), ...graph.history.slice(i + 1).filter((x) => x.arrived !== me.id)];
      return { ...graph, history, moves: graph.moves.filter((m) => m.to !== me.id) };
    };
    const look = async (g: ScreenGraph) => { const { api } = fake({ load: async (id) => ({ handle: `h-${id}`, graphId: GRAPH_ID, graph: g }) }), { unmount } = render(map(api)); await drawn(); await card('주문 내역'); const text = side().textContent!, way = within(side()).getByRole('navigation', { name: '온 길' }).textContent!; unmount(); return { text, way }; };
    const detour = await look(cut(false));
    expect(detour.way).toBe('관심사 고르기›오늘의 상품› 앱 밖 ›내 정보');
    expect(detour.text).toMatch(/시작에서 3번 누르고 앱 밖을 거쳐 나왔어요/);
    const lost = await look(cut(true));
    expect(lost.way).toBe('여기까지 오는 길은 기록에 없어요 ›내 정보');
    expect(lost.text).not.toContain('번 누르면 나와요');
  });

  it('오른쪽 버튼 메뉴: 그 자리에서 할 수 있는 일만, 할 수 없는 것은 까닭과 함께', async () => {
    const { api, calls } = fake({ load: async (id) => ({ handle: `h-${id}`, graphId: GRAPH_ID, graph: troubled }) });
    render(map(api));
    await drawn();
    const flow = () => screen.getByRole('group', { name: /^화면 흐름/ });
    const at = (name: RegExp) => within(flow()).getByRole('button', { name });
    const open = (el: Element) => act(async () => { fireEvent.contextMenu(el, { button: 2, clientX: 30, clientY: 30 }); });
    // jsdom 은 popover 를 숨은 것으로 본다
    const items = () => within(screen.getByRole('menu', { name: '화면 흐름 메뉴', hidden: true })).getAllByRole('menuitem', { hidden: true });
    const texts = () => items().map((i) => i.textContent);
    const choose = (name: string) => act(async () => { fireEvent.click(items().find((i) => i.textContent!.startsWith(name))!); });
    await open(at(/^주문 내역,/));
    expect(within(side()).getByRole('heading', { name: '주문 내역' })).toBeTruthy(); // 고르기도 한다
    expect(texts()).toEqual([expect.stringMatching(/^여기서 세션 시작/), expect.stringMatching(/^여기부터 탐색/), '여기까지 순서만 보기']);
    await choose('여기까지 순서만 보기');
    expect(screen.getByText(/에서 주문 내역까지$/)).toBeTruthy();
    await open(flow());
    expect(texts()).toEqual(['전체 흐름으로', '새 세션', '이어서 탐색', '전체 보기']);
    await choose('전체 흐름으로');
    // 시작 화면까지의 순서는 없다: 눌러도 그대로
    await open(at(/시작 화면/));
    const no = items().find((i) => i.textContent!.startsWith('여기까지 순서만 보기'))!;
    expect([no.textContent, no.getAttribute('aria-disabled')]).toEqual(['여기까지 순서만 보기시작 화면이에요', 'true']);
    await act(async () => { fireEvent.click(no); });
    expect(screen.queryByText(/까지$/)).toBeNull();
    // 앱이 꺼진 곳
    await open(at(/^내 정보에서 앱이 꺼졌어요/));
    expect(texts()).toEqual(['로그 보기', '여기까지 순서만 보기', '내 정보 화면 보기']);
    await choose('로그 보기');
    expect(await screen.findByRole('region', { name: '그 순간의 로그' })).toBeTruthy();
    // 키보드: Mac 은 Shift+F10 으로 저절로 열리지 않는다
    const me_ = at(/^내 정보(,|$)/);
    await act(async () => { me_.focus(); fireEvent.keyDown(me_, { key: 'F10', shiftKey: true }); });
    expect(texts()[0]).toMatch(/^여기서 세션 시작/);
    await choose('여기부터 탐색');
    expect(calls.filter((c) => (c as string[])[0] === 'explore').length).toBe(leftHere(troubled, me.id) ? 1 : 0);
  });

  it('오류: 확실한 것부터. 어디서 무엇을 눌렀는지와 로그 전체가 지도 아래에 열린다', async () => {
    const { api } = fake({ load: async (id) => ({ handle: id, graphId: GRAPH_ID, graph: troubled }), log: async (_h, n) => `기록 ${n}\n\tat com.example.shop.Orders.open(Orders.kt:42)` });
    render(map(api));
    await drawn();
    const rows = within(within(side()).getByRole('region', { name: '확인할 오류' })).getAllByRole('listitem').map((r) => r.textContent);
    expect(rows[0]).toMatch(/앱이 꺼졌어요.*내 정보에서 ‘주문 내역’ · 2번/);
    expect(rows[1]).toMatch(/오류 화면 같아요/);
    await press(/^내 정보에서 앱이 꺼졌어요/);
    expect(side().textContent).toMatch(/확실한 오류.*빈 주문/);
    await press('로그 전체 보기');
    const sheet = await screen.findByRole('region', { name: '그 순간의 로그' });
    expect(sheet.textContent).toMatch(/기록 1.*Orders\.kt:42/);
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: '로그 닫기' })); });
    expect(screen.queryByRole('region', { name: '그 순간의 로그' })).toBeNull();
  });

  it('큰 지도: 약한 곳을 거르고, 고르면 거기까지의 순서만 보인다', async () => {
    const { api } = fake({ load: async (id) => ({ handle: id, graphId: GRAPH_ID, graph: big }) });
    render(map(api));
    await drawn();
    const list = () => within(side()).getByRole('list', { name: '약한 곳' });
    expect(within(list()).getAllByRole('listitem').map((r) => r.textContent)).toEqual([expect.stringMatching(/^내 정보 2앱이 꺼졌어요/), expect.stringMatching(/^내 정보 3안 눌러 본 버튼/)]);
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: /^덜 탐색된 곳 1/ })); });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(1);
    await act(async () => { fireEvent.click(within(list()).getByRole('button', { name: /내 정보 3/ })); });
    expect(screen.getByText(/내 정보 3까지$/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^\d+\. / }).length).toBeLessThan(8);
  });

  it('화면별 테스트: 이 지도로 만든 것이 있을 때만 없는 화면과 실패한 화면을 말하고, 실패하면 트레이스로 간다', async () => {
    const { api } = fake(), opened: string[] = [], name = `주문 @screen-${orders.id} @graph-${GRAPH_ID}`;
    const tests = { list: async () => ({ dir: '/t', files: ['a.sinclair.ts'] }), read: async () => `test('${name}', async () => {})` };
    const withTests = { ...api, tests } as unknown as StudioApi;
    const view = render(map(withTests, { onOpenTrace: (r) => opened.push(r), results: { [name]: { passed: false, runId: 'r1' } } }));
    await drawn();
    await card('주문 내역');
    expect(await within(side()).findByText('이 화면의 테스트가 실패했어요')).toBeTruthy();
    await press('트레이스 보기');
    expect(opened).toEqual(['r1']);
    await card('내 정보');
    expect(within(side()).getByText('이 화면의 테스트가 없어요')).toBeTruthy();
    view.rerender(map(api));
    // 테스트 탭의 '지도에서 보기'
    view.rerender(map(withTests, { openRequest: { graphId: GRAPH_ID, screen: orders.id, nonce: 1 } }));
    expect(await screen.findByText(/에서 주문 내역까지$/)).toBeTruthy();
    view.rerender(map(withTests, { openRequest: { graphId: 'bbbbbbbbbbbb', screen: orders.id, nonce: 2 } }));
    expect(await screen.findByText(/화면 흐름을 찾지 못했어요/)).toBeTruthy();
  });

  it('새 세션을 누르면 옆 칸이 접혀 있어도, 화면을 고른 채여도 세션이 바로 보인다', async () => {
    const { api } = fake();
    render(map(api));
    await drawn();
    const goal = () => screen.queryByRole('textbox', { name: '목표' });
    expect(goal()).toBeNull();
    await card('주문 내역');
    await press('새 세션');
    expect(goal()).toBeTruthy();
    await act(async () => { fireEvent.click(within(side()).getByRole('button', { name: '닫기' })); });
    expect(goal()).toBeNull();
    await act(async () => { fireEvent.doubleClick(screen.getByRole('separator', { name: '옆 칸 크기 조절' })); });
    expect(side().style.display).toBe('none');
    await press('새 세션');
    expect(goal()).toBeTruthy();
    expect(side().style.display).not.toBe('none');
  });
});

describe('Workspace 의 지도 탭', () => {
  const rest = { getWorkerStatus: async () => ({ state: 'ready' }), onWorkerStatus: () => () => {}, connection: async () => ({ mode: 'own', detail: '' }), foregroundApp: async () => 'com.example.shop', agentStatus: async () => ({ ready: false }),
    listDevices: async () => [{ id: 'DEVICE0001', platform: 'android', model: '예시폰', osVersion: '16', state: 'device' }], snapshot: async () => { throw new Error('없음'); } };
  it('지도에서 화면을 고르고 여기서 세션 시작 → 목표를 적어 실행하면 그 화면에서 시작한다', async () => {
    const { api, calls } = fake();
    localStorage.setItem(`sinclair.explore.avoid.${graph.app.id}`, '로그아웃');
    const started: unknown[] = [];
    let push!: (e: StudioEvent) => void;
    const onEvent = (cb: (e: StudioEvent) => void) => { const off = api.onEvent(cb); const before = push; push = (e) => { before?.(e); cb(e); }; return off; };
    render(<Workspace api={{ ...rest, ...api, onEvent, agentStatus: async () => ({ ready: true, model: 'm' }), startSession: async (...a: unknown[]) => { started.push(a); return { sessionId: 'S1' }; } } as unknown as StudioApi} />);
    await screen.findAllByText(/예시폰/);
    await press('현재 앱');
    await waitFor(() => expect(calls).toContainEqual(['load', 'g2']));
    await drawn();
    // 다시 띄우면 볼 수 없는 첫 실행 안내에서는 시작할 수 없다
    await card('관심사 고르기');
    expect(isOff('여기서 세션 시작')).toBe(true);
    expect(screen.getByText(/^여기서는 시작할 수 없어요: /)).toBeTruthy();
    await card('주문 내역');
    await press('여기서 세션 시작');
    const start = screen.getByRole('region', { name: '시작할 화면' });
    expect(start.textContent).toMatch(/주문 내역.*내 정보 → 주문 내역 순서로 눌러/);
    expect(screen.queryByRole('checkbox', { name: '앱 처음부터 시작' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '목표' }), { target: { value: '최근 주문을 본다' } });
    await press('실행');
    expect(started).toEqual([['DEVICE0001', '최근 주문을 본다', { from: { handle: 'h-g2', screen: orders.id, avoid: ['로그아웃'] } }]]);
    await act(async () => { push({ kind: 'session', sessionId: 'S1', payload: { type: 'walk', step: 1, total: 2, label: '내 정보' } }); });
    expect(screen.getAllByText(/시작할 화면으로 가고 있어요\(1\/2\) · 내 정보/).length).toBeTruthy();
    // 도는 동안 다른 화면을 봐도 되고, '세션 보기' 로 돌아온다
    await card('내 정보');
    expect(isOff('이어서 탐색')).toBe(true);
    await press('세션 보기');
    await act(async () => { push({ kind: 'session', sessionId: 'S1', payload: { type: 'done', result: { ok: false, reason: "'주문 내역' 화면에 도착하지 못함", turns: 0, modelCalls: 0 } } }); });
    expect(screen.getByRole('status', { name: '세션 결과' }).textContent).toMatch(/실패했어요.*'주문 내역' 화면에 도착하지 못함/);
    await press('시작할 화면 빼기');
    fireEvent.click(screen.getByRole('button', { name: /^옵션 · 앱 처음부터 시작/ }));
    expect(await screen.findByRole('checkbox', { name: '앱 처음부터 시작' })).toBeTruthy();
  });

  it('세션이 끝나면 보던 지도가 이어진 것으로 바뀌고, 이 순서만 보기로 세션이 간 순서만 본다', async () => {
    let now: ScreenGraph = graph, handles = 0;
    const { api, calls } = fake({ load: async (id) => { calls.push(['load', id]); return { handle: `h${++handles}`, graphId: GRAPH_ID, graph: now }; } });
    let push!: (e: StudioEvent) => void;
    const onEvent = (cb: (e: StudioEvent) => void) => { const off = api.onEvent(cb); const before = push; push = (e) => { before?.(e); cb(e); }; return off; };
    render(<Workspace api={{ ...rest, ...api, onEvent, agentStatus: async () => ({ ready: true, model: 'm' }), startSession: async () => ({ sessionId: 'S1' }) } as unknown as StudioApi} />);
    await screen.findAllByText(/예시폰/);
    await press('현재 앱');
    await waitFor(() => expect(calls).toContainEqual(['load', 'g2']));
    await drawn();
    calls.length = 0;
    await press('새 세션');
    fireEvent.change(screen.getByRole('textbox', { name: '목표' }), { target: { value: '최근 주문을 본다' } });
    await press('실행');
    // 글자를 넣어 넘어간 곳(내 정보)에는 누른 것이 없다. 마지막은 앱이 꺼졌다
    const search = by('검색 결과'), n = graph.history.length;
    now = { ...graph, problems: [{ kind: 'crash', by: 'record', from: me.id, action: toOrders, summary: 'E', count: 1 }], history: [...graph.history, { launch: true, reset: false, arrived: search.id }, { from: me.id, action: toOrders, arrived: '' }] };
    await act(async () => { push({ kind: 'session', sessionId: 'S1', payload: { type: 'done', result: { ok: true, turns: 2, modelCalls: 2, map: { graph: 'g2', isNew: false, passed: 2, screens: 0, moves: 0, problems: 1, path: [n, n + 2] } } } }); });
    expect(calls).toContainEqual(['load', 'g2']); // 다시 읽었다
    expect(await screen.findByRole('button', { name: '내 정보에서 앱이 꺼졌어요' })).toBeTruthy();
    await press('이 순서만 보기');
    expect(screen.getByText('세션이 간 순서')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: /^화면 흐름/ })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['1. 검색 결과', '2. 내 정보', '내 정보에서 앱이 꺼졌어요']);
    expect(screen.getByRole('textbox', { name: '목표' })).toBeTruthy(); // 세션은 옆에 그대로
  });

  it('graphs 가 없으면 지도 탭에 세션만 있다', async () => {
    render(<Workspace api={{ ...rest, onEvent: () => () => {} } as unknown as StudioApi} />);
    expect(await screen.findByRole('textbox', { name: '목표' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '탐색 시작' })).toBeNull();
  });
});
