// @vitest-environment jsdom
// 화면 그래프(spec 0009): 목록과 한 그래프. 올리기부터 화면까지는 graph-e2e.test.tsx.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ScreenResult } from '@sinclair/control-plane';
import { readScreenGraph } from '@sinclair/screen-graph';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';
import { App } from '../src/App.tsx';
import { ApiError, type Api } from '../src/api.ts';
import { GraphPage, RESULTS_REFRESH_MS, resultMark } from '../src/pages/GraphPage.tsx';
import { graphHref, parseRoute } from '../src/route.ts';
import { STUBS } from './stubs.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, '', '/'); });
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('\n'));
const graph = read.value, orders = graph.screens.find((s) => s.title === '주문 내역')!.id;
const ID = '0123456789ab';
const summary = { graphId: ID, app: graph.app, screens: graph.screens.length, moves: graph.moves.length, steps: graph.steps, uploadedAt: '2026-12-30T00:00:00.000Z' };
const cell = (targetId: string, verdict: ScreenResult['verdict']) => ({ cycleId: 'c1', build: '1.2', createdAt: '', targetId, verdict });
const apiWith = (over: Partial<Api> = {}): Api => ({ ...STUBS, graphs: async () => [summary], graph: async () => ({ summary, graph, shots: [orders] }), ...over }) as unknown as Api;
const failedCards = () => [...document.querySelectorAll('.sg-result-failed')].map((c) => c.getAttribute('data-screen'));

describe('화면 그래프 화면', () => {
  it('목록: 앱·화면 수·이동 수, 누르면 그 그래프. 없으면 올리는 방법', async () => {
    window.history.replaceState({}, '', '/console/graphs');
    render(<App api={apiWith()} />);
    const row = within(await screen.findByRole('table', { name: '화면 그래프' })).getAllByRole('row')[1]!;
    expect(row.textContent).toContain(`${graph.screens.length}${graph.moves.length}${graph.steps}`);
    fireEvent.click(within(row).getByRole('link'));
    expect(window.location.pathname).toBe(`/console/graphs/${ID}`);
    expect((await screen.findByRole('toolbar')).textContent).toContain(`화면 ${graph.screens.length}개 · 이동 ${graph.moves.length}개`);
    cleanup();
    window.history.replaceState({}, '', '/console/graphs');
    render(<App api={apiWith({ graphs: async () => [] })} />);
    expect(await screen.findByText(/graph-upload/)).toBeTruthy();
  });

  it('실패한 화면을 글과 카드로 알리고, 누르면 그 화면의 상세와 결과 링크. 주소에 고른 화면이 남는다', async () => {
    const testId = `화면 주문 내역 @screen-${orders} @graph-${ID}`;
    render(<GraphPage graphId={ID} api={apiWith({ graphResults: async () => ({ [orders]: { verdict: 'failed', testId, cells: [cell('pixel', 'passed'), cell('fold', 'failed')] }, [graph.root]: { verdict: 'passed', testId: 'x', cells: [cell('pixel', 'passed')] } }) })} />);
    fireEvent.click(within(await screen.findByLabelText('실패한 화면')).getByRole('button', { name: '주문 내역' }));
    expect(failedCards()).toEqual([orders]);
    expect(document.querySelectorAll('.sg-result-passed')).toHaveLength(1);
    const panel = screen.getByRole('complementary');
    expect(panel.textContent).toContain('1.2 · fold (타깃 2개 중 1개)');
    expect(within(panel).getByRole('link', { name: '결과 보기' }).getAttribute('href')).toBe(`/console/cycles/c1/cases/${encodeURIComponent(testId)}/fold`);
    expect(within(panel).getByRole('img').getAttribute('src')).toBe(`/graphs/${ID}/screens/${orders}`);
    expect(window.location.pathname + window.location.search).toBe(graphHref(ID, orders));
    expect(parseRoute(window.location.pathname, window.location.search)).toEqual({ page: 'graph', graphId: ID, screen: orders });
  });

  it('링크로 온 화면은 고른 채로 열고, 그림은 있는 화면에만', async () => {
    window.history.replaceState({}, '', graphHref(ID, graph.root));
    render(<App api={apiWith()} />);
    expect((await screen.findByRole('complementary')).textContent).toContain(graph.screens.find((s) => s.id === graph.root)!.title);
    expect(document.querySelectorAll('.sg-card img')).toHaveLength(1);
    expect(screen.getByText(/아직 이 그래프로 만든 테스트의 결과가 없음/)).toBeTruthy();
  });

  it('돌지 못한 화면은 실패도 통과도 아니다', () => {
    const r = resultMark({ verdict: 'blocked', testId: 't', cells: [cell('a', 'blocked')] });
    expect(r).toMatchObject({ state: 'none', label: '막힘', detail: '1.2 · a' });
  });

  it('결과를 다시 읽어도 옮긴 카드는 그대로이고, 결과를 못 읽어도 그래프는 보인다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let results: Record<string, ScreenResult> = {};
    render(<GraphPage graphId={ID} api={apiWith({ graphResults: async () => results })} />);
    await screen.findByText(/결과가 없음/);
    const c = document.querySelector<HTMLElement>(`[data-screen="${orders}"]`)!;
    fireEvent.keyDown(c, { key: 'ArrowDown', shiftKey: true });
    const moved = c.style.transform;
    results = { [orders]: { verdict: 'failed', testId: 't', cells: [cell('a', 'failed')] } };
    await act(async () => { await vi.advanceTimersByTimeAsync(RESULTS_REFRESH_MS); });
    expect(failedCards()).toEqual([orders]);
    expect(c.style.transform).toBe(moved);
    cleanup();
    render(<GraphPage graphId={ID} api={apiWith({ graphResults: async () => { throw new ApiError('500 x', 500); } })} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/테스트 결과를 불러오지 못함/);
    expect(screen.getByRole('toolbar')).toBeTruthy();
  });
});
