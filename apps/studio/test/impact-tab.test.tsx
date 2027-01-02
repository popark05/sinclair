// @vitest-environment jsdom
// 변경 영향 탭(spec 0010): 저장소 고르기, 견줄 커밋의 처음 값, 확인할 화면의 순서와 까닭, 고른 화면만 테스트, 결과, 늦은 답.
import './jsdom-polyfills.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { watchText } from './watch-text.ts';
import { screenTestTags, type AttemptResult, type ChangeImpact, type ImpactedScreen, type RecheckMark, type RecheckWhy, type ScreenRecheck } from '@sinclair/protocol';
import { readScreenGraph } from '@sinclair/screen-graph';
import { ImpactTab, type ImpactTabProps } from '../src/renderer/src/ImpactTab.tsx';
import { baseOptions, firstBase, headline, markText, reasonText, recheckLines, recheckSummary, whyText } from '../src/renderer/src/impact-model.ts';
import type { GraphSummaryView, ImpactRepoView, ImpactView, StudioApi, StudioEvent, TestRunEvent } from '../src/shared/studio-ipc.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

vi.setConfig({ testTimeout: 20_000 });
const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join());
const graph = read.value, GRAPH_ID = 'aaaaaaaaaaaa';
const by = (title: string) => graph.screens.find((s) => s.title === title)!;
const [me, orders, other] = [by('내 정보'), by('주문 내역'), graph.screens.find((s) => !['내 정보', '주문 내역'].includes(s.title))!];
const summary = (id: string, over: Partial<GraphSummaryView> = {}): GraphSummaryView => ({ id, graphId: GRAPH_ID, app: '예시 상점', platform: 'android', screens: 10, moves: 9, steps: 20, at: '2026-12-30T04:00:00.000Z', resume: { appId: 'com.example.shop', untried: 2, outOfReach: 0 }, ...over });
const commit = (id: string, subject: string) => ({ id: id.repeat(40).slice(0, 40), subject, at: '2026-12-29T04:00:00+09:00' });
const [c1, c2, c3] = [commit('1', '지금 커밋'), commit('2', '주문 문구'), commit('3', '탐색한 빌드')];
const repo: ImpactRepoView = { dir: '/code/shop', branch: 'main', head: c1, commits: [c1, c2, c3], before: c3, dirty: false };
const hit = (s: typeof me, level: ImpactedScreen['level'], file: string): ImpactedScreen => ({ id: s.id, title: s.title, level, path: s === me ? ['내 정보'] : ['내 정보', '주문 내역'], reachable: true, reasons: [{ file, module: 'orders', level, evidence: ['주문 내역'] }] });
const impact: ChangeImpact = { schema: 'ci-1', base: c3.id, head: 'HEAD', changed: ['orders/Orders.kt', 'orders/Old.kt', 'README.md'], screens: [hit(orders, 'high', 'orders/Orders.kt'), hit(me, 'medium', 'orders/Orders.kt')], unmapped: ['orders/Old.kt'], ignored: ['README.md'], wholeApp: [] };
const view: ImpactView = { graphId: GRAPH_ID, graph, impact, check: [{ id: orders.id, level: 'high' }, { id: me.id, level: 'medium' }] };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function fake(over: Partial<NonNullable<StudioApi['impact']>> = {}, maps: GraphSummaryView[] = [summary('g1')]) {
  const calls: unknown[][] = [], listeners = new Set<(e: StudioEvent) => void>();
  const impactApi: NonNullable<StudioApi['impact']> = {
    repo: async (...a) => { calls.push(['repo', ...a]); return repo; },
    chooseRepo: async (...a) => { calls.push(['choose', ...a]); return repo; },
    analyze: async (i) => { calls.push(['analyze', i]); return view; },
    run: async (i) => { calls.push(['run', i]); return { runId: 'r1', kept: [] }; },
    ...over,
  };
  const api = { impact: impactApi, graphs: { list: async () => maps }, testRun: { stop: async (id: string) => { calls.push(['stop', id]); } }, onEvent: (cb: (e: StudioEvent) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } } as unknown as StudioApi;
  const emitRaw = (payload: TestRunEvent): void => { for (const l of listeners) l({ kind: 'test-run', runId: 'r1', payload }); };
  const emit = (payload: TestRunEvent) => act(async () => emitRaw(payload));
  return { api, calls, emit, emitRaw, of: (name: string) => calls.filter((c) => c[0] === name).map((c) => c.slice(1)) };
}
const seen = { map: vi.fn(), trace: vi.fn(), results: vi.fn(), busy: vi.fn() };
beforeEach(() => { for (const f of Object.values(seen)) f.mockClear(); });
const tab = (api: StudioApi, over: Partial<ImpactTabProps> = {}) => <ImpactTab api={api} active deviceId="D" deviceLabel="예시폰" appId="com.example.shop" isDeviceBusy={false} onBusyChange={seen.busy} onActivity={() => {}} onResults={seen.results} onShowOnMap={seen.map} onOpenTrace={seen.trace} onOpenSettings={() => {}} {...over} />;
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const isOff = (name: string | RegExp): boolean => button(name).disabled || button(name).getAttribute('aria-disabled') === 'true';
const press = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const ready = async (): Promise<void> => { await waitFor(() => expect(isOff('확인할 화면 고르기')).toBe(false)); await press('확인할 화면 고르기'); };
const started = (id: string, no = 1) => ({ type: 'event', event: { type: 'attempt.started', eventId: `e-${id}-${no}`, attemptId: `a-${id}-${no}`, testId: `화면 x ${screenTestTags(GRAPH_ID, id)}`, attemptNo: no } }) as unknown as TestRunEvent;
const finished = (id: string, result: AttemptResult, errorCode?: string, no = 1) => ({ type: 'event', event: { type: 'attempt.finished', eventId: `f-${id}-${no}`, attemptId: `a-${id}-${no}`, result, ...(errorCode ? { errorCode } : {}), artifacts: [] } }) as unknown as TestRunEvent;
/** 시도가 끝나면 판정이 늘 뒤따라온다. 판정할 것이 없으면 비어 온다 */
const judged = (id: string, over: object = {}) => ({ type: 'judged', name: `화면 x ${screenTestTags(GRAPH_ID, id)}`, attemptId: `a-${id}-1`, ...over }) as unknown as TestRunEvent;
const ended = (id: string, result: 'passed' | 'failed', error?: string) => ({ name: `화면 x ${screenTestTags(GRAPH_ID, id)}`, result, attempts: 1, durationMs: 1, ...(error ? { error, errorCode: 'assertion' } : {}) });

describe('변경 영향 탭', () => {
  it('저장소를 고르고, 탐색한 때의 커밋부터 견줘, 확인할 화면을 순서와 까닭과 함께 보인다', async () => {
    localStorage.setItem('sinclair.explore.avoid.com.example.shop', '결제하기');
    let chosen: ImpactRepoView | null = null;
    const { api, of } = fake({ repo: async () => null, chooseRepo: async () => chosen });
    render(tab(api));
    await screen.findByText(/git 저장소 폴더를 한 번만 골라/);
    expect(screen.queryByRole('button', { name: '확인할 화면 고르기' })).toBeNull();
    await press('폴더 고르기'); // 취소
    expect(screen.queryByRole('button', { name: '확인할 화면 고르기' })).toBeNull();
    chosen = repo;
    await press('폴더 고르기');
    expect(screen.getByLabelText('앱 저장소').textContent).toMatch(/\/code\/shop.*main: 지금 커밋/);
    await press('확인할 화면 고르기');
    expect(of('analyze')).toEqual([[{ app: 'android:com.example.shop', graph: 'g1', base: c3.id, avoid: ['결제하기'] }]]);
    expect(await screen.findByRole('heading', { name: '파일 3개가 바뀌었어요. 확인할 화면은 2개예요' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['꼭 볼 화면 1개', '볼 화면 1개']);
    const top = screen.getByRole('list', { name: '꼭 볼 화면' });
    expect(top.textContent).toMatch(/주문 내역.*바뀐 파일의 글자가 여기에 있어요: ‘주문 내역’.*가는 길: 내 정보 → 주문 내역/);
    expect(screen.getByText('화면을 찾지 못한 코드 1개. 직접 봐 주세요')).toBeTruthy();
    await press('주문 내역: 화면 흐름에서 보기');
    expect(seen.map).toHaveBeenCalledWith(GRAPH_ID, orders.id);
  });

  it('고른 화면만 순서대로 테스트하고, 도는 것과 결과와 까닭을 그 줄에 보인다. 끝나면 트레이스', async () => {
    const { api, of, emit } = fake();
    render(tab(api));
    await ready();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: '내 정보 테스트하기' })); });
    expect(button('고른 화면 1개 테스트')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: '내 정보 테스트하기' })); });
    await press('고른 화면 2개 테스트');
    expect(of('run')).toEqual([[{ deviceId: 'D', graph: 'g1', screens: [orders.id, me.id], avoid: expect.any(Array) }]]);
    expect(seen.busy).toHaveBeenLastCalledWith(true);
    const line = (list: string) => screen.getByRole('list', { name: list }).textContent;
    await emit(started(orders.id));
    expect(line('꼭 볼 화면')).toContain('테스트 중');
    await emit(finished(orders.id, 'passed'));
    await emit(judged(orders.id));
    await emit(started(me.id));
    expect([line('꼭 볼 화면'), line('볼 화면')]).toEqual([expect.stringContaining('통과'), expect.stringContaining('테스트 중')]);
    await press('중지');
    expect(of('stop')).toEqual([['r1']]);
    const tests = [ended(orders.id, 'failed', '보이지 않음: 주문 내역\n스택'), ended(me.id, 'passed')];
    await emit({ type: 'done', tests, summary: { passed: 1, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    expect(line('꼭 볼 화면')).toMatch(/기대한 화면과 달라요\. 보이지 않음: 주문 내역(?!.*스택).*실패/);
    expect(line('볼 화면')).toContain('통과');
    expect(screen.getByRole('status', { name: '테스트 상태' }).textContent).toBe('끝났어요: 통과 1 · 실패 1');
    expect(seen.results).toHaveBeenCalledWith('r1', tests);
    expect(seen.busy).toHaveBeenLastCalledWith(false);
    await press('트레이스 보기');
    expect(seen.trace).toHaveBeenCalledWith('r1');
    await press('확인할 화면 고르기'); // 다시 고르면 앞의 결과는 지운다
    expect(line('볼 화면')).not.toContain('통과');
  });

  it('도는 동안에도 끝난 화면은 실제 결과와 까닭을 보인다: 한 단계도 못 하고 막힌 것은 통과가 아니다', async () => {
    const { api, emit } = fake({ analyze: async () => ({ ...view, check: [...view.check, { id: other.id, level: 'low' as const }] }) });
    render(tab(api));
    await ready();
    await press('고른 화면 3개 테스트');
    const line = (list: string) => screen.getByRole('list', { name: list }).textContent;
    await emit(started(orders.id));
    await emit(finished(orders.id, 'blocked', 'device-unavailable'));
    await emit(judged(orders.id));
    expect(line('꼭 볼 화면')).toMatch(/기기를 쓸 수 없어요.*막힘/); // 다음 테스트가 시작하기 전에도
    await emit(started(me.id));
    expect(line('꼭 볼 화면')).toMatch(/기기를 쓸 수 없어요.*막힘/);
    expect(line('꼭 볼 화면')).not.toContain('통과');
    expect(line('볼 화면')).toContain('테스트 중');
    await emit(finished(me.id, 'skipped', 'stopped')); // 중지해서 돌지 않은 것은 결과가 아니다
    await emit(finished(other.id, 'skipped', 'cancelled'));
    expect([line('볼 화면'), line('여유가 있으면 볼 화면')].join()).not.toMatch(/테스트 중|건너뜀|통과/);
  });

  it('실행이 끝나는 순간에도 이미 보이던 결과가 비지 않는다', async () => {
    const { api, emit, emitRaw } = fake();
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    await emit(started(orders.id));
    await emit(finished(orders.id, 'blocked', 'device-unavailable'));
    await emit(judged(orders.id));
    await emit(started(me.id));
    const seenTexts = await watchText(screen.getByRole('region', { name: '확인할 화면' }), () => screen.getByRole('list', { name: '꼭 볼 화면' }).textContent!, () => emitRaw({ type: 'done', tests: [{ ...ended(orders.id, 'failed', '연결할 수 없음'), result: 'blocked', errorCode: 'device-unavailable' }, { ...ended(me.id, 'passed'), result: 'skipped', errorCode: 'stopped' }], summary: { passed: 0, failed: 0, blocked: 1, skipped: 1 }, cancelled: true }));
    expect(seenTexts.length).toBeGreaterThan(0);
    expect(seenTexts.filter((t) => !/기기를 쓸 수 없어요.*막힘/.test(t))).toEqual([]);
  });

  it('끝나면 화면마다 판정과 달라진 것을 보인다. 판정이 없는 실패는 오류를 그대로 말한다', async () => {
    const { api, emit } = fake({ analyze: async () => ({ ...view, check: [...view.check, { id: other.id, level: 'low' as const }] }) });
    render(tab(api));
    await ready();
    await press('고른 화면 3개 테스트');
    const none = { missing: [], added: [], gone: [], fresh: [] };
    const tests = [{ ...ended(orders.id, 'failed', '보이지 않음: 주문 내역'), recheck: { ...none, verdict: 'changed' as const, missing: ['주문 내역'], added: ['주문 기록', '정렬'] } }, { ...ended(me.id, 'passed'), recheck: { ...none, verdict: 'same' as const } }, { ...ended(other.id, 'failed', '기기가 끊김'), errorCode: 'test-timeout' }];
    await emit({ type: 'done', tests, summary: { passed: 1, failed: 2, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    const line = (list: string) => screen.getByRole('list', { name: list }).textContent;
    expect(line('꼭 볼 화면')).toMatch(/없어진 것: ‘주문 내역’.*새로 생긴 것: ‘주문 기록’, ‘정렬’.*화면이 달라요/);
    expect(line('꼭 볼 화면')).not.toMatch(/보이지 않음|실패/);
    expect(line('볼 화면')).toMatch(/같아요/);
    expect(line('여유가 있으면 볼 화면')).toMatch(/제한 시간을 넘겼어요\. 기기가 끊김.*실패/);
    expect(screen.getByRole('status', { name: '테스트 상태' }).textContent).toBe('끝났어요: 다름 1 · 확실하지 않음 1 · 같음 1. 바꾼 대로인지 봐 주세요');
  });

  it('테스트를 만들 수 없는 화면은 고를 수 없고 까닭을 말한다. 빌드 설정이 바뀌었으면 나머지 화면도 보인다', async () => {
    const { api, of } = fake({ analyze: async () => ({ ...view, impact: { ...impact, wholeApp: ['app/build.gradle.kts'] }, check: [{ id: orders.id, level: 'high', noTest: '누르지 않을 버튼을 눌러야만 갈 수 있음' }, { id: other.id }] }) });
    render(tab(api));
    await ready();
    expect(screen.getByText('빌드 설정이 바뀌어 모든 화면을 확인해요')).toBeTruthy();
    const box = screen.getByRole('checkbox', { name: '주문 내역 테스트하기' });
    expect((box as HTMLInputElement).disabled || box.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByRole('list', { name: '꼭 볼 화면' }).textContent).toContain('직접 봐 주세요. 테스트를 만들 수 없어요: 누르지 않을 버튼을 눌러야만 갈 수 있음');
    await press('고른 화면 1개 테스트');
    expect(of('run')[0]![0]).toMatchObject({ screens: [other.id] });
  });

  it('기기가 없거나 쓰는 중이면 테스트할 수 없고, 바뀐 것이 없거나 실패하면 그렇게 말한다', async () => {
    let answer: () => Promise<ImpactView> = async () => view;
    const { api } = fake({ analyze: () => answer() });
    const r = render(tab(api, { deviceId: '' }));
    await ready();
    expect(isOff('고른 화면 2개 테스트')).toBe(true);
    expect(screen.getByText('위에서 기기를 고르면 테스트할 수 있어요')).toBeTruthy();
    r.rerender(tab(api, { isDeviceBusy: true }));
    expect(isOff('고른 화면 2개 테스트')).toBe(true);
    answer = async () => ({ ...view, impact: { ...impact, changed: [], screens: [], unmapped: [], ignored: [] }, check: [] });
    await press('확인할 화면 고르기');
    expect(screen.getByRole('heading', { name: '두 커밋 사이에 바뀐 파일이 없어요' })).toBeTruthy();
    answer = async () => { throw new Error("Error invoking remote method 'studio:request': Error: 저장소에 없는 커밋: v9"); };
    await press('확인할 화면 고르기');
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent).join('')).toMatch(/확인할 화면을 고르지 못했어요.*앱 저장소에 ‘v9’ 커밋이 없어요/);
    expect(screen.queryByRole('region', { name: '확인할 화면' })).toBeNull();
  });

  it('늦게 온 앞의 답이 나중에 고른 화면 흐름을 덮지 않는다. 웹은 아직 안 된다고 말한다', async () => {
    let late!: (v: ImpactView) => void;
    const { api } = fake({ analyze: () => new Promise((r) => { late = r; }) }, [summary('g1'), summary('w1', { platform: 'web', app: '웹 상점' })]);
    render(tab(api));
    await ready();
    await act(async () => { fireEvent.click(screen.getByRole('combobox', { name: '화면 흐름' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /웹 상점/ })); });
    await act(async () => late(view));
    expect(screen.getByText('웹 화면은 아직 안 돼요')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '확인할 화면' })).toBeNull();
  });

  it('화면 흐름이 없으면 먼저 탐색하라고 말한다', async () => {
    render(tab(fake({}, []).api));
    expect(await screen.findByText('아직 화면 흐름이 없어요')).toBeTruthy();
  });
});

/** 지어낸 화면 셋을 지나는 길: 첫 화면(사진 없음) → 내 정보 → 주문 내역 */
const mark = (over: Partial<RecheckMark> = {}): RecheckMark => ({ on: 'expected', kind: 'missing', label: '주문 내역', role: 'text', box: { x: 0.1, y: 0.1, width: 0.5, height: 0.05 }, ...over });
const scenesOf = (id: string, at: number, marks: RecheckMark[]) => ({ attemptId: `a-${id}-1`, at, marks, stops: [{ screen: other.id, press: '내 정보' }, { screen: me.id, press: '주문 내역', step: 0 }, { screen: orders.id, ...(at === 2 ? { step: 4 } : {}) }] });
const NONE = { missing: [], added: [], gone: [], fresh: [] };

describe('화면으로 보기', () => {
  /** 그림의 주소를 세고, 무엇을 물었는지 남긴다 */
  function withShots(answers: { expected?: (s: string) => unknown; actual?: (step: number) => unknown } = {}) {
    const f = fake(), asked: string[] = [], urls = new Set<string>();
    let n = 0;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => { const u = `blob:${++n}`; urls.add(u); return u; }, revokeObjectURL: (u: string) => { urls.delete(u); } }));
    const shot = { type: 'image/png', data: btoa('x') };
    Object.assign(f.api.graphs!, { load: async (id: string) => { asked.push(`열기 ${id}`); return { handle: 'h1', graphId: GRAPH_ID, graph }; }, shot: async (h: string, s: string) => { asked.push(`${h} ${s}`); return answers.expected ? answers.expected(s) : shot; } });
    Object.assign(f.api, { trace: { shot: async (...a: unknown[]) => { asked.push(a.join(' ')); return answers.actual ? answers.actual(a[2] as number) : shot; } } });
    return { ...f, asked, urls };
  }
  afterEach(() => { vi.unstubAllGlobals(); });
  const failedOrders = { recheck: { ...NONE, verdict: 'changed' as const, missing: ['주문 내역'], added: ['주문 기록'] }, scenes: scenesOf(orders.id, 2, [mark(), mark({ on: 'actual', kind: 'added', label: '주문 기록' })]) };
  const panel = () => screen.queryByRole('listitem', { name: '주문 내역: 화면으로 보기' });
  const picture = (name: RegExp) => within(panel()!).queryByRole('img', { name });

  it('도는 동안에도 끝난 화면을 바로 열어 두 화면을 견주고, 실행이 끝나도 열린 채로 그림을 다시 받지 않는다', async () => {
    const { api, emit, asked, urls } = withShots();
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    await emit(started(orders.id));
    await emit(finished(orders.id, 'failed', 'assertion'));
    expect(screen.queryByRole('button', { name: '주문 내역: 화면으로 보기' })).toBeNull(); // 판정이 오기 전
    await emit(judged(orders.id, failedOrders));
    await emit(started(me.id));
    const line = () => screen.getByRole('list', { name: '꼭 볼 화면' }).textContent;
    expect(line()).toMatch(/‘주문 내역’ 자리에 ‘주문 기록’ 글자가 보여요/);
    expect(line()).toContain('화면이 달라요');
    expect(panel()).toBeNull(); // 도는 동안에는 스스로 펼치지 않는다
    await press('주문 내역: 화면으로 보기');
    await waitFor(() => expect(urls.size).toBe(5));
    expect(asked).toEqual(['열기 g1', `h1 ${orders.id}`, `r1 a-${orders.id}-1 4`, `h1 ${other.id}`, `h1 ${me.id}`, `r1 a-${orders.id}-1 0`]);
    expect([picture(/^기대한 화면: 주문 내역/), picture(/^나온 화면: 주문 내역/)].every(Boolean)).toBe(true);
    expect(within(panel()!).getByRole('list', { name: '다른 곳' }).textContent).toMatch(/^1.*안 보여요2.*새로 보여요$/);
    await emit({ type: 'done', tests: [{ ...ended(orders.id, 'failed', '보이지 않음'), ...failedOrders }, ended(me.id, 'passed')], summary: { passed: 1, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    expect(panel()).toBeTruthy();
    expect(asked).toHaveLength(6);
    await press('주문 내역: 화면 닫기');
    expect(panel()).toBeNull();
    expect(urls.size).toBe(0); // 닫으면 그림을 놓는다
  });

  it('판정이 오기 전에는 실패라고 하지 않는다: 그대로인 화면도 판정 직전에 실패로 스쳤다', async () => {
    const { api, emit } = withShots();
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    const line = () => screen.getByRole('list', { name: '꼭 볼 화면' }).textContent;
    await emit(started(orders.id));
    await emit(finished(orders.id, 'failed', 'assertion'));
    const waiting = /테스트 중(?!.*(실패|달라요))/;
    expect(line()).toMatch(waiting);
    await emit(started(me.id)); // 다음 테스트가 먼저 시작해도
    expect(line()).toMatch(waiting);
    await emit(judged(orders.id, { recheck: { ...NONE, verdict: 'same' }, scenes: scenesOf(orders.id, 2, []) }));
    expect(line()).toContain('같아요');
    expect(line()).not.toMatch(/테스트 중|실패|달라요/);
  });

  it('끝나면 봐야 할 첫 화면을 펼치고, 멈춘 곳과 아직 못 간 화면을 가는 길에 보인다. 지나온 화면도 눌러 본다', async () => {
    const { api, emit } = withShots();
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    await emit({ type: 'done', tests: [{ ...ended(orders.id, 'failed', '찾지 못함'), recheck: { ...NONE, verdict: 'blocked', why: { kind: 'gone', label: '주문 내역' } }, scenes: scenesOf(orders.id, 1, [mark({ role: 'button' })]) }, { ...ended(me.id, 'passed'), recheck: { ...NONE, verdict: 'same' }, scenes: scenesOf(me.id, 1, []) }], summary: { passed: 1, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    const at = within(await waitFor(() => { expect(panel()).toBeTruthy(); return panel()!; }));
    expect(screen.getByRole('list', { name: '꼭 볼 화면' }).textContent).toContain('‘주문 내역’ 버튼이 없어서 가지 못했어요');
    const way = at.getByRole('list', { name: '가는 길' }), stops = within(way).getAllByRole('button');
    expect(stops.map((b) => /지나감|여기서 멈춤|못 감|도착/.exec(b.textContent!)?.[0])).toEqual(['지나감', '여기서 멈춤', '못 감']);
    expect(stops.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    // 이 실행이 남긴 사진이 없어 탐색할 때의 것으로 채운 자리는 그렇다고 적는다
    await waitFor(() => expect(stops.map((b) => b.textContent!.includes('탐색할 때 사진'))).toEqual([true, false, true]));
    await waitFor(() => expect(picture(/^나온 화면: 내 정보/)).toBeTruthy());
    expect(panel()!.textContent).toContain('‘주문 내역’ 화면은 아직 보지 못했어요');
    await act(async () => { fireEvent.click(stops[2]!); });
    expect(panel()!.textContent).toMatch(/여기까지 못 갔어요.*이 화면이 그대로인지는 아직 몰라요/);
    expect(at.queryByRole('list', { name: '다른 곳' })).toBeNull();
    await act(async () => { fireEvent.click(stops[0]!); });
    expect(panel()!.textContent).toContain('앱을 켜고 바로 지나간 화면이라 사진을 남기지 않았어요');
  });

  it('사진이 없거나 읽지 못하면 그렇게 말하고, 다른 곳은 글로 남는다', async () => {
    const { api, emit, asked } = withShots({ expected: () => null, actual: () => { throw new Error('깨짐'); } });
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    await emit({ type: 'done', tests: [{ ...ended(orders.id, 'failed', '보이지 않음'), ...failedOrders }], summary: { passed: 0, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    await waitFor(() => expect(panel()!.textContent).toMatch(/탐색할 때의 사진이 없어요.*사진을 읽지 못했어요/));
    expect(within(panel()!).getByRole('list', { name: '다른 곳' }).children).toHaveLength(2);
    expect(asked.filter((a) => a.startsWith('열기'))).toEqual(['열기 g1']);
  });

  it('기기를 못 써서 막힌 것은 못 간 것과 다르게 보이고, 펼칠 화면이 없다', async () => {
    const { api, emit } = withShots();
    render(tab(api));
    await ready();
    await press('고른 화면 2개 테스트');
    await emit({ type: 'done', tests: [{ ...ended(orders.id, 'failed', '기기에 연결할 수 없음'), result: 'blocked', errorCode: 'device-unavailable' }, { ...ended(me.id, 'passed'), recheck: { ...NONE, verdict: 'same' }, scenes: scenesOf(me.id, 1, []) }], summary: { passed: 1, failed: 0, blocked: 1, skipped: 0 }, cancelled: false, traceDir: '/t/r1' });
    expect(screen.getByRole('list', { name: '꼭 볼 화면' }).textContent).toMatch(/기기를 쓸 수 없어요.*막힘/);
    expect(panel()).toBeNull();
    expect(screen.queryByRole('button', { name: '주문 내역: 화면으로 보기' })).toBeNull();
    expect(screen.getByRole('status', { name: '테스트 상태' }).textContent).toBe('끝났어요: 같음 1 · 막힘 1. 바꾼 대로인지 봐 주세요');
  });
});

describe('결론과 까닭', () => {
  const nameOf = (id: string): string => `이름 ${id}`, r = (marks: RecheckMark[], over: Partial<ScreenRecheck> = {}, at = 2) => ({ recheck: { ...NONE, verdict: 'changed' as const, ...over }, scenes: scenesOf(orders.id, at, marks) });
  it('다른 곳을 한 문장씩', () => {
    expect((['missing', 'added', 'pressed', 'disabled', 'many'] as const).map((kind) => markText(mark({ kind, label: '검색', role: 'button' })))).toEqual(['‘검색’ 버튼이 안 보여요', '‘검색’ 버튼이 새로 보여요', '‘검색’ 버튼을 눌러도 넘어가지 않아요', '‘검색’ 버튼이 꺼져 있어요', '이름이 같은 ‘검색’ 버튼이 또 있어요']);
    expect([markText(mark({ kind: 'gone' })), markText(mark({ label: '', role: 'checkbox' })), markText(mark({ role: 'mystery' }))]).toEqual(['‘주문 내역’ 글자가 안 보여요', '이름 없는 체크박스가 안 보여요', '‘주문 내역’ 항목이 안 보여요']);
  });
  it('결론 한 줄: 하나면 그것을, 같은 자리에서 바뀌었으면 그렇게, 여럿이면 몇 곳인지', () => {
    const was = mark({ kind: 'gone' }), now = mark({ on: 'actual', kind: 'fresh', label: '주문 기록' });
    expect(headline(r([was]), nameOf)).toBe('‘주문 내역’ 글자가 안 보여요');
    expect(headline(r([was, now]), nameOf)).toBe('‘주문 내역’ 자리에 ‘주문 기록’ 글자가 보여요');
    expect(headline(r([was, { ...now, box: { x: 0, y: 0.8, width: 1, height: 0.1 } }]), nameOf)).toBe('다른 곳이 2곳이에요: ‘주문 내역’, ‘주문 기록’');
    expect(headline(r([was, now, mark({ label: '가' }), mark({ label: '나' })]), nameOf)).toBe('다른 곳이 4곳이에요: ‘주문 내역’, ‘주문 기록’, ‘가’ 등');
    expect(headline(r([], { verdict: 'same' }), nameOf)).toBe('탐색할 때와 같아요');
    expect(headline({ errorCode: 'test-timeout', error: '오래 걸림\n스택' }, nameOf)).toBe('제한 시간을 넘겼어요. 오래 걸림');
  });
  it('앱이 바뀐 것 같다고는 바뀐 파일에 그 글자가 있을 때만 말한다', () => {
    const sure = new Map([[orders.id, hit(orders, 'high', 'f')]]), near = new Map([[orders.id, hit(orders, 'medium', 'f')]]), weak = new Map([[orders.id, { ...hit(orders, 'high', 'f'), reasons: [{ ...hit(orders, 'high', 'f').reasons[0]!, weak: true as const }] }]]);
    expect(whyText(r([mark()]), sure, nameOf)).toEqual({ title: '앱이 바뀐 것 같아요', lines: ['바뀐 파일에 ‘주문 내역’ 글자가 있어요'] });
    for (const m of [near, weak, new Map()]) expect(whyText(r([mark()]), m, nameOf)!.title).toBe('왜 다른지는 확실하지 않아요');
    expect(whyText(r([mark({ label: '다른 것' })]), sure, nameOf)!.title).toBe('왜 다른지는 확실하지 않아요');
    expect(whyText(r([], { verdict: 'unsure', why: { kind: 'elsewhere', screen: 's1' } }), sure, nameOf)!.title).toBe('앱 탓인지 확실하지 않아요');
    expect(whyText(r([], { verdict: 'blocked', why: { kind: 'crash' } }, 1), sure, nameOf)).toEqual({ title: '앱이 죽어서 더 가지 못했어요', lines: [`‘이름 ${orders.id}’ 화면은 아직 보지 못했어요`] });
    expect(whyText(r([], { verdict: 'same' }), sure, nameOf)).toBeUndefined();
  });
});

describe('견줄 커밋과 까닭의 말', () => {
  it('처음 값은 화면 흐름을 만든 때의 커밋, 그 뒤로 커밋이 없으면 바로 앞 커밋. 목록보다 오래됐어도 고를 수 있다', () => {
    expect(firstBase(repo)).toBe(c3.id);
    expect(firstBase({ ...repo, before: c1 })).toBe(c2.id);
    expect(firstBase({ ...repo, before: c1, commits: [c1] })).toBe(c1.id);
    const labels = baseOptions({ ...repo, commits: [c1, c2] }).map((o) => o.label);
    expect(labels).toEqual([expect.stringMatching(/^주문 문구.*2222222$/), expect.stringMatching(/^화면 흐름을 만든 때 · 탐색한 빌드/), '브랜치나 커밋 이름을 직접 적기']);
  });
  it('까닭마다 다른 말', () => {
    const r = { file: 'f', module: 'm', level: 'high' as const, evidence: ['가', '나', '다', '라'] };
    const all = [r, { ...r, level: 'medium' as const }, { ...r, shell: true as const }, { ...r, untouched: true as const }, { ...r, beside: true as const }, { ...r, weak: true as const }, { ...r, via: 'x' }].map(reasonText);
    expect(new Set(all).size).toBe(7);
    expect(all[0]).toBe('바뀐 파일의 글자가 여기에 있어요: ‘가’, ‘나’, ‘다’');
  });
});

describe('판정의 말', () => {
  const of = (why: RecheckWhy | undefined, over: Partial<ScreenRecheck> = {}): string[] => recheckLines({ verdict: 'blocked', missing: [], added: [], gone: [], fresh: [], ...(why ? { why } : {}), ...over }, (id) => `이름 ${id}`);
  it.each<[RecheckWhy, string]>([
    [{ kind: 'gone', label: '설정' }, '‘설정’ 버튼이 없어서 가지 못했어요'], [{ kind: 'gone', label: '' }, '버튼이 없어서 가지 못했어요'], [{ kind: 'disabled', label: '다음' }, '‘다음’ 버튼이 꺼져 있어서 가지 못했어요'],
    [{ kind: 'many', label: '열기' }, '‘열기’ 버튼이 둘 이상이라 고르지 못했어요'], [{ kind: 'stuck', label: '열기' }, '‘열기’ 버튼을 눌러도 화면이 넘어가지 않아요'],
    [{ kind: 'left', label: '공유' }, '‘공유’ 버튼을 누르니 앱 밖으로 나갔어요'], [{ kind: 'left' }, '앱이 열리지 않았어요'],
    [{ kind: 'elsewhere', screen: 's3', label: '탭' }, '‘탭’ 버튼을 누르니 기록과 달리 ‘이름 s3’ 화면이 열렸어요. 앱에 남은 상태 때문일 수 있어요'], [{ kind: 'elsewhere', screen: 's3' }, '앱을 켜니 기록과 달리 ‘이름 s3’ 화면이 열렸어요. 앱에 남은 상태 때문일 수 있어요'],
    [{ kind: 'crash' }, '가는 길에 앱이 죽었어요'], [{ kind: 'loading' }, '화면이 아직 불러오는 중이었어요'], [{ kind: 'alert', text: '"허용할까요?"' }, '시스템 창이 가리고 있었어요: "허용할까요?"'],
  ])('%o', (why, text) => { expect(of(why)).toEqual([text]); });
  it('문구와, 모두 같을 때의 한 줄', () => {
    expect(of(undefined, { gone: ['주문 내역'], fresh: ['주문 기록'] })).toEqual(['없어진 문구: ‘주문 내역’', '새 문구: ‘주문 기록’']);
    expect(recheckSummary([ended('s1', 'passed')])).toBeUndefined();
    expect(recheckSummary([{ ...ended('s1', 'passed'), recheck: { verdict: 'same', missing: [], added: [], gone: [], fresh: [] } }])).toBe('끝났어요: 같음 1. 모두 탐색할 때와 같아요');
  });
});
