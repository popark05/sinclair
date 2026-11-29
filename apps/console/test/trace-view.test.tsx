// @vitest-environment jsdom
// Console 트레이스(console-trace 03): 케이스 상세의 시도에 '트레이스 보기' 링크(트레이스 파일 목록은 접음), 트레이스 화면 —
// 타임라인(실패 스텝을 먼저 고름) → 스텝 뒤 화면(조작 대상 자리)·act 턴·화면 트리. trace.json 은 protocol parseTrace 로 검증.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within, act, fireEvent } from '@testing-library/react';
import type { CycleViewWithWarnings, RunView } from '@sinclair/control-plane';
import { TRACE_SCHEMA, traceArtifactKey, type Trace } from '@sinclair/protocol';
import { CaseView } from '../src/pages/CaseView.tsx';
import { TraceView } from '../src/pages/TraceView.tsx';
import { parseRoute, traceHref } from '../src/route.ts';
import type { Api } from '../src/api.ts';
import { STUBS } from './stubs.ts';

afterEach(() => { cleanup(); window.history.replaceState({}, '', '/'); });
const A = '3f2a1b4c-0000-4000-8000-000000000001';
const trace: Trace = {
  schema: TRACE_SCHEMA, runId: 'r1', attemptId: A, testId: '로그인', attemptNo: 1, startedAt: '2026-11-29T01:00:00.000Z', result: 'failed', errorCode: 'not-found',
  steps: [
    { index: 0, kind: 'act', instruction: 'act "로그인한다" → tap @e4', durationMs: 4200, modelCalls: 2, cache: 'live', screenshot: '000.png', tree: '000.tree.json',
      turns: [{ tool: 'type', ref: '@e2', result: 'ok', change: '값 바뀜' }, { tool: 'tap', ref: '@e4', result: 'ok', change: '화면 바뀜' }] },
    { index: 1, kind: 'locator', instruction: 'tap button "결제"', durationMs: 10_000, modelCalls: 0, error: '"결제" 를 찾지 못함', screenshot: '001.png', tree: '001.tree.json', target: { x: 100, y: 200, width: 300, height: 80 } },
  ],
};
const traceKeys = ['trace.json', '000.png', '000.tree.json', '001.png', '001.tree.json'].map((f) => traceArtifactKey(A, f));
const api = (over: Partial<Api> = {}): Api => ({
  ...STUBS,
  cycleSummaries: async () => [], fleet: async () => ({ nodeTtlMs: 1, nodes: [] }),
  cycle: async () => ({ cycleId: 'c1', build: 'b1', targets: ['android'], requiredTags: [], createdAt: 'x', state: 'finished', verdict: 'failed', retryLimit: 1, retriesUsed: {}, required: [], matrix: { 로그인: { android: { verdict: 'failed' } } }, runs: [{ runId: 'r1', targetId: 'android', state: 'finished' }] }) as unknown as CycleViewWithWarnings,
  run: async () => ({ runId: 'r1', state: 'finished', cycleId: 'c1', targetId: 'android', attempts: [
    { attemptId: A, testId: '로그인', attemptNo: 1, result: 'failed', errorCode: 'not-found', startedAt: 'x', finishedAt: 'y', steps: [], artifacts: [{ kind: 'screenshot', key: `${A}.png` }, ...traceKeys.map((key) => ({ kind: 'trace' as const, key }))] },
  ] }) as unknown as RunView,
  artifactJson: async (_runId: string, key: string) => {
    if (key === traceArtifactKey(A, 'trace.json')) return trace;
    if (key.endsWith('.tree.json')) return { root: { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', name: '로그인' }] }, atomic: true };
    throw new Error('없음');
  },
  ...over,
}) as Api;

describe('트레이스 경로', () => {
  it('/console/runs/:runId/attempts/:attemptId/trace', () => {
    expect(traceHref('r 1', A)).toBe(`/console/runs/r%201/attempts/${A}/trace`);
    expect(parseRoute(traceHref('r 1', A))).toEqual({ page: 'trace', runId: 'r 1', attemptId: A });
  });
});

describe('케이스 상세 · 트레이스 링크', () => {
  it('트레이스가 있는 시도에 링크, 트레이스 파일은 아티팩트 목록에 늘어놓지 않는다', async () => {
    render(<CaseView api={api()} cycleId="c1" testId="로그인" targetId="android" />);
    const panel = await screen.findByRole('region', { name: /시도 1/ });
    expect(within(panel).getByRole('link', { name: '트레이스 보기' }).getAttribute('href')).toBe(traceHref('r1', A));
    const list = within(panel).getByRole('list', { name: '아티팩트' });
    expect(list.textContent).not.toContain('trace.json');
    expect(list.textContent).toContain('screenshot');
  });
});

describe('TraceView', () => {
  it('타임라인: 스텝마다 종류·지시·시간·모델·녹화 표지, 실패 스텝이 처음 골라져 그 뒤 화면과 대상 자리', async () => {
    render(<TraceView api={api()} runId="r1" attemptId={A} />);
    const timeline = await screen.findByRole('list', { name: '타임라인' });
    const items = within(timeline).getAllByRole('button');
    expect(items.map((b) => b.textContent)).toEqual([expect.stringMatching(/act.*로그인한다.*4\.2초.*모델 2/), expect.stringMatching(/locator.*결제.*10\.0초/)]);
    expect(items[1]!.getAttribute('aria-pressed')).toBe('true'); // 실패 스텝
    const shot = screen.getByRole('img', { name: '스텝 1 뒤 화면' });
    expect(shot.getAttribute('src')).toBe(STUBS.artifactUrl('r1', traceArtifactKey(A, '001.png')));
    expect(screen.getByText('"결제" 를 찾지 못함')).toBeTruthy();
    expect(screen.getByLabelText('조작한 노드 자리')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('로그인');
  });

  it('act 스텝을 고르면 턴(툴·대상·결과·화면 변화), 화면 트리는 펼치면 불러온다', async () => {
    render(<TraceView api={api()} runId="r1" attemptId={A} />);
    const timeline = await screen.findByRole('list', { name: '타임라인' });
    await act(async () => { fireEvent.click(within(timeline).getAllByRole('button')[0]!); });
    const turns = screen.getByRole('table', { name: 'act 턴' });
    expect(turns.textContent).toMatch(/type.*@e2.*ok.*값 바뀜/);
    expect(screen.queryByLabelText('조작한 노드 자리')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '화면 트리 보기' })); });
    expect((await screen.findByRole('tree', { name: '스텝 0 화면 트리' })).textContent).toMatch(/button "로그인"/);
  });

  it('trace.json 이 형식에 맞지 않으면 사유를 보인다', async () => {
    render(<TraceView api={api({ artifactJson: async () => ({ schema: 99 }) })} runId="r1" attemptId={A} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/트레이스 형식이 맞지 않음/);
  });
});
