// @vitest-environment jsdom
// Trace Viewer(studio-2 06): 실행의 시도를 고르고, 타임라인(✓/✗·시간·재생 표지)에서 스텝을 고르면 그 뒤 화면(조작한 노드 테두리)·act 턴·오류,
// 그리고 그 스텝의 트리를 Inspector 로 넘긴다(onStepView). 폴더 열기는 메인의 대화상자.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import type { StudioApi, StudioSnapshot, TraceLoad } from '../src/shared/studio-ipc.ts';
import { TraceViewer } from '../src/renderer/src/TraceViewer.tsx';

afterEach(cleanup);
vi.setConfig({ testTimeout: 20_000 });

const load: TraceLoad = {
  handle: 'h1', problems: ['broken: schema'],
  attempts: [
    { attemptId: 'a1', trace: { schema: 1, runId: 'r1', attemptId: 'a1', testId: '로그인', attemptNo: 1, startedAt: '2026-11-29T00:00:00.000Z', result: 'passed', steps: [
      { index: 0, kind: 'act', instruction: 'act "로그인한다" → tap @e4, done', durationMs: 6100, modelCalls: 2, cache: 'replayed', screenshot: '000.png', tree: '000.tree.json', turns: [{ tool: 'tap', ref: '@e4', result: 'ok', change: '+ "환영합니다"' }, { tool: 'done', result: 'ok' }] },
    ] } },
    { attemptId: 'a2', trace: { schema: 1, runId: 'r1', attemptId: 'a2', testId: '결제 문구', attemptNo: 1, startedAt: '2026-11-29T00:01:00.000Z', result: 'failed', errorCode: 'assertion', steps: [
      { index: 0, kind: 'locator', instruction: 'tap { testId="open_cart" }', durationMs: 500, modelCalls: 0, screenshot: '000.png', tree: '000.tree.json', target: { x: 0, y: 1000, width: 1080, height: 120 } },
      { index: 1, kind: 'assert', instruction: 'expect { testId="checkout" } toHaveText("결제하기")', durationMs: 5000, modelCalls: 0, error: '실제: "결재하기"', screenshot: '001.png', tree: '001.tree.json' },
    ] } },
  ],
};

function setup() {
  const calls: unknown[] = [];
  const views: Array<StudioSnapshot | undefined> = [];
  const api = { trace: {
    load: async (runId: string) => { calls.push(['load', runId]); return load; },
    openDir: async () => { calls.push(['openDir']); return null; },
    file: async (h: string, a: string, f: string) => { calls.push(['file', h, a, f]); return f.endsWith('.png') ? { kind: 'png', data: 'iVBORw0KGgo=' } : { kind: 'tree', root: { ref: '@r', role: 'root', children: [{ ref: '@c', role: 'button', name: f }] } }; },
  } } as unknown as StudioApi;
  render(<TraceViewer api={api} runId="r1" onStepView={(s) => views.push(s)} />);
  return { calls, views };
}

describe('TraceViewer', () => {
  it('실패한 시도를 먼저 연다: 타임라인(✓/✗·시간), 깨진 시도 사유', async () => {
    const { calls } = setup();
    const timeline = await screen.findByRole('list', { name: '타임라인' });
    expect(calls[0]).toEqual(['load', 'r1']);
    expect(timeline.textContent).toMatch(/✓ 1\. locator tap \{ testId="open_cart" \}[\s\S]*0\.5초[\s\S]*✗ 2\. assert expect/);
    expect(screen.getByText(/broken: schema/)).toBeTruthy();
  });

  it('스텝을 고르면 그 뒤 화면·오류, 조작한 노드 테두리, 트리는 Inspector 로', async () => {
    const { calls, views } = setup();
    await screen.findByRole('list', { name: '타임라인' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^✓ 1\. locator/ })); });
    expect(calls).toContainEqual(['file', 'h1', 'a2', '000.png']);
    const img = screen.getByRole('img', { name: /트레이스 화면/ }) as HTMLImageElement;
    expect(img.src).toMatch(/^data:image\/png;base64,/);
    // jsdom 은 그림을 풀지 않는다 — 기기 픽셀 크기를 알려 주면 조작한 노드 테두리가 그 비율로
    Object.defineProperty(img, 'naturalWidth', { value: 1080 }); Object.defineProperty(img, 'naturalHeight', { value: 2400 });
    act(() => { fireEvent.load(img); });
    expect((screen.getByLabelText('조작한 노드') as HTMLElement).style.top).toBe(`${(1000 / 2400) * 100}%`);
    expect(views.at(-1)?.root.children?.[0]?.name).toBe('000.tree.json');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^✗ 2\. assert/ })); });
    expect(screen.getByText(/실제: "결재하기"/)).toBeTruthy();
  });

  it('시도를 바꾸면 그 시도의 스텝, act 는 턴 목록과 재생 표지', async () => {
    setup();
    await screen.findByRole('list', { name: '타임라인' });
    await act(async () => { fireEvent.click(await screen.findByRole('combobox', { name: /시도/ })); });
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /로그인/ })); });
    expect((await screen.findByRole('list', { name: '타임라인' })).textContent).toMatch(/act "로그인한다".*재생/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^✓ 1\. act/ })); });
    expect(screen.getByRole('list', { name: 'AI가 한 일' }).textContent).toMatch(/1\. 항목을 눌렀어요.*@e4.*환영합니다[\s\S]*목표를 이뤘는지 확인했어요/);
  });

  it('폴더 열기는 메인의 대화상자', async () => {
    const { calls } = setup();
    await screen.findByRole('list', { name: '타임라인' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '트레이스 폴더 열기' })); });
    expect(calls).toContainEqual(['openDir']);
  });
});
