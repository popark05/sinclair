// @vitest-environment jsdom
// 탐색(spec 0003 티켓 07): Cycle 화면의 탐색 칸(목표·기기·issue/warning 수·끝·평가)과 탐색 상세(발견마다 단계·기대·스크린샷·트리, 끝 평가·사용량).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import type { CycleViewWithWarnings, RunView } from '@sinclair/control-plane';
import { CycleView } from '../src/pages/CycleView.tsx';
import { ExploreView, EXPLORE_REFRESH_MS } from '../src/pages/ExploreView.tsx';
import { RunRedirect } from '../src/pages/RunRedirect.tsx';
import { parseRoute, exploreHref } from '../src/route.ts';
import type { Api } from '../src/api.ts';
import { STUBS } from './stubs.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, '', '/'); });

/** undefined 로 필드를 지울 수 있는 덮어쓰기 */
type Over<T> = { [K in keyof T]?: T[K] | undefined };
const cycle = (over: Over<CycleViewWithWarnings> = {}): CycleViewWithWarnings => ({
  cycleId: 'c1', build: 'bash-1', targets: ['android'], requiredTags: [], createdAt: '2026-11-28T01:00:00.000Z',
  state: 'draft', verdict: 'incomplete', retryLimit: 1, retriesUsed: {}, required: [], matrix: {},
  runs: [{ runId: 'x1', targetId: 'android', state: 'finished', kind: 'explore' }, { runId: 'x2', targetId: 'android', state: 'running', kind: 'explore' }],
  explores: [
    { runId: 'x1', targetId: 'android', goal: '처음 쓰는 사용자처럼 설정을 둘러본다', state: 'finished', deviceId: 'R3CN30ABCDXLZW', endedBy: 'budget-turns', assessment: '디스플레이·소리를 덮음, 계정은 못 봄', issues: 1, warnings: 2 },
    { runId: 'x2', targetId: 'android', goal: '숫자·문구를 본다', state: 'running', issues: 0, warnings: 0 },
  ],
  ...over,
}) as CycleViewWithWarnings;
const run = (over: Over<RunView> = {}): RunView => ({
  runId: 'x1', state: 'finished', cycleId: 'c1', targetId: 'android', deviceId: 'R3CN30ABCDXLZW', attempts: [], kind: 'explore',
  findings: [
    { findingId: 'f1', kind: 'warning', severity: 'low', summary: '버튼 문구가 잘림', expected: '"저장" 이 다 보인다', steps: ['tap button "디스플레이"'] },
    { findingId: 'f2', kind: 'issue', severity: 'high', summary: '밝기 값이 155189248 로 보인다', expected: '0~100 사이 값', steps: ['scroll list down', 'tap button "디스플레이"'], screen: 'com.android.settings', appCrash: '앱이 죽음(com.android.settings): NullPointerException', artifacts: [{ kind: 'screenshot', key: 'f2.screenshot.png' }, { kind: 'screen-tree', key: 'f2.screen-tree.json' }] },
  ],
  explore: { endedBy: 'budget-turns', assessment: '디스플레이·소리를 덮음, 계정은 못 봄', usage: { inputTokens: 12_345, outputTokens: 678 }, actions: ['tap cell "배터리"', 'scroll list down', 'back'] },
  ...over,
}) as RunView;
const apiOf = (c: () => CycleViewWithWarnings, r: () => RunView = () => run()): Api & { runCalls: number } => {
  const api = { runCalls: 0, ...STUBS, cycleSummaries: async () => [], fleet: async () => { throw new Error('x'); }, cycle: async () => c(), run: async () => { api.runCalls++; return r(); } };
  return api as Api & { runCalls: number };
};

describe('CycleView · 탐색 칸', () => {
  it('행마다 목표(상세 링크)·타깃·기기 끝 4자리·상태·끝·issue/warning 수·평가', async () => {
    render(<CycleView api={apiOf(() => cycle())} cycleId="c1" />);
    const table = await screen.findByRole('table', { name: '탐색' });
    const [head, r1, r2] = within(table).getAllByRole('row');
    expect(within(head!).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['목표', '타깃', '기기', '상태', '끝', 'issue', 'warning', '평가']);
    expect(within(r1!).getByRole('link', { name: '처음 쓰는 사용자처럼 설정을 둘러본다' }).getAttribute('href')).toBe('/console/cycles/c1/explores/x1');
    expect(r1!.textContent).toMatch(/android.*…XLZW.*끝남.*턴 예산 다 씀.*1.*2.*계정은 못 봄/);
    expect(r1!.textContent).not.toContain('R3CN30ABCD');
    expect(r1!.querySelector('.explore-issues')!.className).toMatch(/has-issues/);
    expect(r2!.textContent).toMatch(/숫자·문구를 본다.*진행 중/);
  });

  it('탐색이 없으면 칸이 없다', async () => {
    render(<CycleView api={apiOf(() => cycle({ explores: undefined, runs: [] }))} cycleId="c1" />);
    await screen.findByRole('table', { name: 'Run' });
    expect(screen.queryByRole('table', { name: '탐색' })).toBeNull();
  });
});

describe('ExploreView', () => {
  it('머리: 목표·기기·끝·평가·사용량, 발견은 issue 먼저(심각도 순)', async () => {
    render(<ExploreView api={apiOf(() => cycle())} cycleId="c1" runId="x1" />);
    const head = await screen.findByRole('banner', { name: '탐색' });
    expect(head.textContent).toMatch(/처음 쓰는 사용자처럼 설정을 둘러본다/);
    expect(head.textContent).toMatch(/…XLZW/);
    expect(head.textContent).not.toContain('R3CN30ABCD');
    expect(head.textContent).toMatch(/턴 예산 다 씀/);
    expect(screen.getByLabelText('평가').textContent).toMatch(/계정은 못 봄/);
    expect(screen.getByLabelText('사용량').textContent).toMatch(/12,345.*678/);
    const items = screen.getAllByRole('article');
    expect(items.map((a) => a.getAttribute('aria-label'))).toEqual(['발견 f2', '발견 f1']);
  });

  it('발견: 종류·심각도·요약·기대·재현 단계(순서 목록)·화면·스크린샷 그림·트리 링크', async () => {
    render(<ExploreView api={apiOf(() => cycle())} cycleId="c1" runId="x1" />);
    const f2 = await screen.findByRole('article', { name: '발견 f2' });
    expect(f2.textContent).toMatch(/issue.*high.*밝기 값이 155189248 로 보인다/);
    expect(within(f2).getByLabelText('기대').textContent).toMatch(/0~100 사이 값/);
    expect(within(within(f2).getByRole('list', { name: '재현 단계' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['scroll list down', 'tap button "디스플레이"']);
    expect(f2.textContent).toMatch(/com\.android\.settings/);
    expect(within(f2).getByRole('img', { name: '발견 f2 의 화면' }).getAttribute('src')).toBe('/artifacts/x1/f2.screenshot.png');
    expect(within(f2).getByRole('link', { name: 'f2.screen-tree.json' }).getAttribute('href')).toBe('/artifacts/x1/f2.screen-tree.json');
    expect(within(f2).getByText('앱이 죽음(com.android.settings): NullPointerException')).toBeTruthy();
    const f1 = screen.getByRole('article', { name: '발견 f1' });
    expect(within(f1).queryByRole('img')).toBeNull();
  });

  // 감사: 읽기 전용 탐색이 무엇을 건드렸는지(실기 iPhone 설정 탐색)
  it('실행한 액션: 개수와 순서 목록(접힌 상태로)', async () => {
    render(<ExploreView api={apiOf(() => cycle())} cycleId="c1" runId="x1" />);
    const box = await screen.findByRole('group', { name: '실행한 액션' });
    expect(box.textContent).toMatch(/실행한 액션 3개/);
    expect(within(within(box).getByRole('list')).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['tap cell "배터리"', 'scroll list down', 'back']);
  });

  it('발견이 없으면 안내, 끝나지 않았으면 끝 대신 진행 중이고 새로 고친다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: RunView['state'] = 'running';
    const api = apiOf(() => cycle(), () => run({ state, findings: [], ...(state === 'running' ? { explore: undefined } : {}) }));
    render(<ExploreView api={api} cycleId="c1" runId="x1" />);
    expect((await screen.findByRole('banner', { name: '탐색' })).textContent).toMatch(/진행 중/);
    expect(screen.getByText(/아직 발견 없음/)).toBeTruthy();
    expect(api.runCalls).toBe(1);
    state = 'finished';
    await act(async () => { await vi.advanceTimersByTimeAsync(EXPLORE_REFRESH_MS); });
    expect(api.runCalls).toBe(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(EXPLORE_REFRESH_MS * 3); });
    expect(api.runCalls).toBe(2);
  });

  it('탐색 Run 이 아니면 오류 안내', async () => {
    render(<ExploreView api={apiOf(() => cycle(), () => run({ kind: undefined }))} cycleId="c1" runId="x1" />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/탐색 Run 이 아님/);
  });
});

describe('경로', () => {
  it('/console/cycles/:c/explores/:run', () => {
    expect(parseRoute('/console/cycles/c%201/explores/x1')).toEqual({ page: 'explore', cycleId: 'c 1', runId: 'x1' });
    expect(exploreHref('c 1', 'x1')).toBe('/console/cycles/c%201/explores/x1');
  });

  it('/console/runs/:id 는 탐색 Run 이면 탐색 상세로 간다', async () => {
    render(<RunRedirect api={apiOf(() => cycle())} runId="x1" />);
    await vi.waitFor(() => expect(window.location.pathname).toBe('/console/cycles/c1/explores/x1'));
  });
});
