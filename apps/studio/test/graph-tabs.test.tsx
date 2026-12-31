// @vitest-environment jsdom
// 탐색·그래프 탭(studio-graph 03·04): 시작 조건, 진행·중지·끝, 끝난 탐색을 그래프 탭에서 열기, 폴더 열기, 앱마다 기억하는 '누르지 않을 버튼'.
import './jsdom-polyfills.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readScreenGraph } from '@sinclair/screen-graph';
import { ExplorePanel, avoidList, DEFAULT_AVOID } from '../src/renderer/src/ExplorePanel.tsx';
import { GraphPanel } from '../src/renderer/src/GraphPanel.tsx';
import { Workspace } from '../src/renderer/src/Workspace.tsx';
import type { ExploreEvent, GraphLoad, GraphSummaryView, StudioApi, StudioEvent } from '../src/shared/studio-ipc.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

vi.setConfig({ testTimeout: 20_000 });
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('; '));
const graph = read.value;
const summary = (id: string, app = '예시 상점'): GraphSummaryView => ({ id, app, platform: 'android', screens: graph.screens.length, moves: graph.moves.length, steps: graph.steps, at: '2026-12-30T04:00:00.000Z' });

beforeEach(() => { localStorage.clear(); Object.assign(URL, { createObjectURL: () => 'blob:그림', revokeObjectURL: () => {} }); });
afterEach(cleanup);

function fake(over: Partial<NonNullable<StudioApi['graphs']>> = {}) {
  const calls: unknown[] = [];
  const listeners = new Set<(e: StudioEvent) => void>();
  const graphs: NonNullable<StudioApi['graphs']> = {
    explore: async (input) => { calls.push(['explore', input]); return { exploreId: 'e1' }; },
    stop: async (id) => { calls.push(['stop', id]); },
    list: async () => [summary('g2'), summary('g1', '다른 앱')],
    load: async (id) => { calls.push(['load', id]); return { handle: `h-${id}`, graph }; },
    openDir: async () => ({ handle: 'h-dir', graph }),
    log: async (_h, n) => `기록 ${n}`,
    shot: async (_h, s) => { calls.push(['shot', s]); return { type: 'image/png', data: btoa('x') }; },
    ...over,
  };
  const api = { graphs, onEvent: (cb: (e: StudioEvent) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } } as unknown as StudioApi;
  const emit = (payload: ExploreEvent, exploreId = 'e1') => act(async () => { for (const l of listeners) l({ kind: 'explore', exploreId, payload }); });
  return { api, calls, emit };
}
const explore = (api: StudioApi, over: Partial<Parameters<typeof ExplorePanel>[0]> = {}) => <ExplorePanel api={api} deviceId="D" deviceLabel="기기 (…0001)" appId="com.example.shop" onOpenGraph={() => {}} {...over} />;
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const isOff = (name: string): boolean => { const b = screen.getByRole('button', { name }) as HTMLButtonElement; return b.disabled || b.getAttribute('aria-disabled') === 'true'; };

describe('ExplorePanel', () => {
  it('기기·앱이 없거나 앱 id 가 틀리거나 데몬이 쓰는 중이면 시작할 수 없고 사유를 보인다', () => {
    const { api } = fake();
    const view = render(explore(api, { deviceId: '' }));
    for (const [props, why] of [[{ deviceId: '' }, /기기를 고르면/], [{ appId: '' }, /앱.*를 넣으면/], [{ appId: 'rm -rf' }, /올바르지 않아요/], [{ deviceInUse: true }, /다른 테스트 실행이/]] as const) {
      view.rerender(explore(api, props));
      expect(screen.getByLabelText('탐색 대상').textContent).toMatch(why);
      expect(isOff('탐색 시작')).toBe(true);
    }
    view.rerender(explore(api));
    expect(screen.getByLabelText('탐색 대상').textContent).toBe('기기 (…0001) · com.example.shop');
    expect(isOff('탐색 시작')).toBe(false);
  });

  it('시작 → 찾은 수와 한 일 → 중지 → 끝, 그래프 보기', async () => {
    const { api, calls, emit } = fake();
    const busy: boolean[] = [], opened: string[] = [];
    render(explore(api, { onBusyChange: (b) => busy.push(b), onOpenGraph: (id) => opened.push(id) }));
    fireEvent.change(screen.getByLabelText('누르지 않을 버튼'), { target: { value: ' 로그아웃 \n\n결제하기\n로그아웃' } });
    await press('탐색 시작');
    expect(calls).toEqual([['explore', { deviceId: 'D', app: 'com.example.shop', steps: 60, avoid: ['로그아웃', '결제하기'] }]]);
    const status = () => screen.getByRole('status', { name: '탐색 상태' }).textContent;
    expect(status()).toBe('앱을 켜고 있어요');
    await emit({ type: 'log', line: '[1] s1 --장바구니--> s2 (장바구니)' });
    await emit({ type: 'progress', steps: 1, screens: 2, moves: 1 });
    await emit({ type: 'progress', steps: 9, screens: 9, moves: 9 }, '다른-탐색');
    expect(status()).toBe('탐색하고 있어요 · 화면 2개 · 이동 1개');
    expect(within(screen.getByRole('list', { name: '한 일' })).getByText(/장바구니--> s2/)).toBeTruthy();
    await press('중지');
    expect(calls.at(-1)).toEqual(['stop', 'e1']);
    expect(status()).toMatch(/누르는 것까지만 하고 중지해요/);
    expect(isOff('중지')).toBe(true);
    await emit({ type: 'done', endedBy: 'stopped', steps: 2, screens: 3, moves: 2 });
    expect(status()).toBe('중지했어요 · 화면 3개 · 이동 2개');
    expect(screen.queryByRole('button', { name: '중지' })).toBeNull();
    expect(busy).toEqual([false, true, false]);
    await press('그래프 보기');
    expect(opened).toEqual(['e1']);
  });

  it('같은 앱을 탐색한 지도가 있으면 가장 최근 것에 이어서 하는 것이 기본이고, 처음부터도 고를 수 있다', async () => {
    const map = (id: string, at: string, appId = 'com.example.shop', untried = 12, outOfReach = 2): GraphSummaryView => ({ ...summary(id), at, resume: { appId, untried, outOfReach } });
    let maps = [map('old', '2026-12-29T00:00:00.000Z'), map('new', '2026-12-30T00:00:00.000Z'), map('other', '2026-12-31T00:00:00.000Z', 'com.example.other'), summary('no-resume')];
    const { api, calls, emit } = fake({ list: async () => maps, explore: async (input) => { calls.push(['explore', input]); return { exploreId: (input as { resume?: string }).resume ?? 'e1' }; } });
    const view = render(explore(api));
    expect((await screen.findByRole('radio', { name: /앞의 지도에 이어서/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/화면 10개 · 안 눌러 본 버튼 10개/)).toBeTruthy();
    await press('이어서 탐색');
    expect(calls.at(-1)).toEqual(['explore', expect.objectContaining({ app: 'com.example.shop', resume: 'new' })]);
    maps = maps.map((m) => (m.id === 'new' ? map('new', '2026-12-31T00:00:00.000Z', undefined, 3, 3) : m));
    await emit({ type: 'progress', steps: 1, screens: 11, moves: 4, untried: 9, problems: 1 }, 'new');
    expect(screen.getByRole('status', { name: '탐색 상태' }).textContent).toBe('탐색하고 있어요 · 화면 11개 · 이동 4개 · 오류 1개');
    await emit({ type: 'done', endedBy: 'done', steps: 9, screens: 12, moves: 5, untried: 3, problems: 1 }, 'new');
    expect(screen.getByRole('status', { name: '탐색 상태' }).textContent).toBe('갈 수 있는 곳을 다 돌았어요 · 화면 12개 · 이동 5개 · 오류 1개 · 안 눌러 본 버튼 3개는 지금 누를 수 없어요');
    expect(await screen.findByText(/남은 버튼 3개는 지난번에 누를 수 없었어요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /처음부터 새 지도로/ }));
    await press('탐색 시작');
    expect(calls.at(-1)).toEqual(['explore', expect.not.objectContaining({ resume: expect.anything() })]);
    await emit({ type: 'done', endedBy: 'budget', steps: 60, screens: 9, moves: 9, untried: 40 });
    expect(screen.getByRole('status', { name: '탐색 상태' }).textContent).toMatch(/정한 만큼 눌렀어요 .* 안 눌러 본 버튼 40개 남음/);
    view.rerender(explore(api, { appId: 'com.example.none' }));
    expect(screen.queryByRole('radio')).toBeNull();
    expect(isOff('탐색 시작')).toBe(false);
  });

  it('누르지 않을 버튼을 비우고 시작하면 한 번 더 묻는다', async () => {
    const { api, calls } = fake();
    render(explore(api));
    fireEvent.change(screen.getByLabelText('누르지 않을 버튼'), { target: { value: ' ' } });
    await press('탐색 시작');
    expect(calls).toEqual([]);
    expect(screen.getByRole('alertdialog').textContent).toMatch(/누르지 않을 버튼이 비어 있어요/);
    await press('그래도 시작');
    expect(calls).toEqual([['explore', { deviceId: 'D', app: 'com.example.shop', steps: 60, avoid: [] }]]);
  });

  it('시작 응답보다 먼저 온 이벤트를 잃지 않는다', async () => {
    let answer!: (v: { exploreId: string }) => void;
    const { api, emit } = fake({ explore: () => new Promise((r) => { answer = r; }) });
    render(explore(api));
    await press('탐색 시작');
    await emit({ type: 'progress', steps: 1, screens: 2, moves: 1 });
    await emit({ type: 'done', endedBy: 'done', steps: 1, screens: 2, moves: 1 });
    await act(async () => { answer({ exploreId: 'e1' }); });
    expect(screen.getByRole('status', { name: '탐색 상태' }).textContent).toBe('갈 수 있는 곳을 다 돌았어요 · 화면 2개 · 이동 1개');
  });

  it('시작하지 못하면 사유, 남은 그래프가 없으면 그래프 보기도 없다', async () => {
    const { api } = fake({ explore: async () => { throw new Error("Error invoking remote method 'studio:request': Error: 세션·테스트 실행이 도는 중 — 끝난 뒤 탐색"); } });
    render(explore(api));
    await press('탐색 시작');
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join('')).toMatch(/탐색하지 못했어요.*이 기기에서 다른 일이 실행되고 있어요/);
    expect(screen.queryByRole('button', { name: '그래프 보기' })).toBeNull();
    expect(isOff('탐색 시작')).toBe(false);
  });

  it('누르지 않을 버튼은 앱마다 기억한다', () => {
    const { api } = fake();
    const view = render(explore(api));
    const box = () => screen.getByLabelText('누르지 않을 버튼') as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: '로그아웃' } });
    view.rerender(explore(api, { appId: 'com.example.other' }));
    expect(box().value).toBe(DEFAULT_AVOID); // 처음 여는 앱은 흔한 위험 버튼이 실제 값으로
    view.rerender(explore(api));
    expect(box().value).toBe('로그아웃');
    expect(avoidList('a\r\n b \n\na')).toEqual(['a', 'b']);
  });
});

describe('GraphPanel', () => {
  it('목록에서 고르면 지도와 그림, 카드를 누르면 상세', async () => {
    const { api, calls } = fake();
    render(<GraphPanel api={api} active />);
    const combo = await screen.findByRole('combobox', { name: '탐색한 그래프' });
    await waitFor(() => expect((combo as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(combo); });
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /다른 앱 · 화면 10개/ })); });
    expect(calls[0]).toEqual(['load', 'g1']);
    await waitFor(() => expect(calls.filter((c) => (c as string[])[0] === 'shot')).toHaveLength(graph.screens.filter((s) => s.screenshot).length));
    const orders = graph.screens.find((s) => s.title === '주문 내역')!;
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${orders.id} 주문 내역`) }));
    expect(screen.getByRole('complementary').textContent).toContain('이 화면에서 나가는 이동');
  });

  it('폴더 열기: 취소하면 그대로, 못 열면 사유', async () => {
    const answers: Array<() => Promise<GraphLoad | null>> = [async () => null, async () => { throw new Error('그래프가 없음: /x/graph.json'); }, async () => ({ handle: 'h', graph })];
    const { api } = fake({ openDir: () => answers.shift()!() });
    render(<GraphPanel api={api} active />);
    await press('폴더 열기');
    expect(screen.getByText('그래프를 골라 주세요')).toBeTruthy();
    await press('폴더 열기');
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join('')).toMatch(/그래프를 열지 못했어요.*그래프가 없음: \/x\/graph\.json/);
    await press('폴더 열기');
    expect(screen.getByRole('toolbar', { name: '그래프 보기' })).toBeTruthy();
    expect(screen.queryByText('그래프를 열지 못했어요')).toBeNull();
  });

  it('늦게 온 앞의 답이 나중에 고른 것을 덮지 않는다', async () => {
    const waiting = new Map<string, (g: GraphLoad) => void>();
    const { api } = fake({ load: (id) => new Promise((r) => { waiting.set(id, r); }) });
    const view = render(<GraphPanel api={api} active openRequest={{ id: 'a', nonce: 1 }} />);
    view.rerender(<GraphPanel api={api} active openRequest={{ id: 'b', nonce: 2 }} />);
    await act(async () => { waiting.get('b')!({ handle: 'b', graph }); });
    await act(async () => { waiting.get('a')!({ handle: 'a', graph: { ...graph, screens: graph.screens.slice(0, 1), moves: [] } }); });
    expect(screen.getByText(/^화면 10개/)).toBeTruthy();
  });
});

describe('Workspace 의 두 탭', () => {
  const rest = { getWorkerStatus: async () => ({ state: 'ready' }), onWorkerStatus: () => () => {}, connection: async () => ({ mode: 'own', detail: '' }), foregroundApp: async () => 'com.example.shop', agentStatus: async () => ({ ready: false }),
    listDevices: async () => [{ id: 'DEVICE0001', platform: 'android', model: '예시폰', osVersion: '16', state: 'device' }], snapshot: async () => { throw new Error('없음'); } };
  it('탐색을 끝내고 그래프 보기를 누르면 그래프 탭이 그 그래프를 연다', async () => {
    const { api, calls, emit } = fake();
    render(<Workspace api={{ ...rest, ...api } as unknown as StudioApi} />);
    await screen.findAllByText(/예시폰/);
    await press('현재 앱');
    fireEvent.click(screen.getAllByText('탐색')[0]!); // 탭
    await press('탐색 시작');
    expect(calls).toContainEqual(['explore', { deviceId: 'DEVICE0001', app: 'com.example.shop', steps: 60, avoid: avoidList(DEFAULT_AVOID) }]);
    await emit({ type: 'done', endedBy: 'budget', steps: 60, screens: 10, moves: 20 });
    await press('그래프 보기');
    expect(calls).toContainEqual(['load', 'e1']);
    expect(await screen.findByRole('toolbar', { name: '그래프 보기' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Inspector' })).toBeNull(); // 지도는 넓게
  });

  it('그래프에서 화면을 고르고 여기서 세션 시작 → 세션 탭에서 목표를 적어 실행하면 그 화면에서 시작한다', async () => {
    const { api, calls, emit } = fake();
    localStorage.setItem(`sinclair.explore.avoid.${graph.app.id}`, '로그아웃');
    const started: unknown[] = [];
    let push!: (e: StudioEvent) => void;
    const onEvent = (cb: (e: StudioEvent) => void) => { const off = api.onEvent(cb); const before = push; push = (e) => { before?.(e); cb(e); }; return off; };
    render(<Workspace api={{ ...rest, ...api, onEvent, agentStatus: async () => ({ ready: true, model: 'm' }), startSession: async (...a: unknown[]) => { started.push(a); return { sessionId: 'S1' }; } } as unknown as StudioApi} />);
    await screen.findAllByText(/예시폰/);
    await press('현재 앱');
    fireEvent.click(screen.getAllByText('탐색')[0]!);
    await press('탐색 시작');
    await emit({ type: 'done', endedBy: 'done', steps: 60, screens: 10, moves: 20 });
    await press('그래프 보기');
    await screen.findByRole('toolbar', { name: '그래프 보기' });
    const card = (title: string) => { const s = graph.screens.find((x) => x.title === title)!; fireEvent.click(screen.getByRole('button', { name: (n) => n.startsWith(`${s.id} ${title}`) || n.startsWith(`${s.id} 시작 화면 ${title}`) || (s.id === graph.root && n.includes(title)) })); return s; };
    // 다시 띄우면 볼 수 없는 첫 실행 안내에서는 시작할 수 없다
    card('관심사 고르기');
    expect(isOff('여기서 세션 시작')).toBe(true);
    expect(screen.getByText(/^여기서는 시작할 수 없어요: /)).toBeTruthy();
    const orders = card('주문 내역');
    await press('여기서 세션 시작');
    const start = screen.getByRole('region', { name: '시작할 화면' });
    expect(start.textContent).toMatch(/주문 내역.*내 정보 → 주문 내역 순서로 눌러/);
    expect(screen.queryByRole('checkbox', { name: '앱 처음부터 시작' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '목표' }), { target: { value: '최근 주문을 본다' } });
    await press('실행');
    expect(started).toEqual([['DEVICE0001', '최근 주문을 본다', { from: { handle: 'h-e1', screen: orders.id, avoid: ['로그아웃'] } }]]);
    await act(async () => { push({ kind: 'session', sessionId: 'S1', payload: { type: 'walk', step: 1, total: 2, label: '내 정보' } }); });
    expect(screen.getAllByText(/시작할 화면으로 가고 있어요\(1\/2\) · 내 정보/).length).toBeTruthy();
    await act(async () => { push({ kind: 'session', sessionId: 'S1', payload: { type: 'done', result: { ok: false, reason: "'주문 내역' 화면에 도착하지 못함", turns: 0, modelCalls: 0 } } }); });
    expect(screen.getByRole('status', { name: '세션 결과' }).textContent).toMatch(/실패했어요.*'주문 내역' 화면에 도착하지 못함/);
    await press('시작할 화면 빼기');
    fireEvent.click(screen.getByRole('button', { name: /^옵션 · 앱 처음부터 시작/ }));
    expect(await screen.findByRole('checkbox', { name: '앱 처음부터 시작' })).toBeTruthy();
    expect(calls).toContainEqual(['load', 'e1']);
  });

  it('graphs 가 없으면 두 탭이 없다', async () => {
    render(<Workspace api={{ ...rest, onEvent: () => () => {} } as unknown as StudioApi} />);
    await screen.findByRole('region', { name: '세션' });
    expect(screen.queryByRole('region', { name: '탐색' })).toBeNull();
    expect(screen.queryByRole('region', { name: '그래프' })).toBeNull();
  });
});
