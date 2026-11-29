// @vitest-environment jsdom
// Studio 실행(studio-2 04): 테스트 탭에서 지금 기기로 파일·테스트 하나를 돌린다. 저장 안 된 내용은 먼저 저장, 스텝이 실시간으로, 끝나면 결과, 중지.
// 실행 중에는 onBusyChange(true) — Workspace 가 화면 폴링을 멈춘다(같은 기기 줄을 다투지 않게).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import type { StudioApi, StudioEvent } from '../src/shared/studio-ipc.ts';

vi.mock('../src/renderer/src/CodeEditor.tsx', () => ({
  CodeEditor: ({ value, onChange, path }: { value: string; onChange(v: string): void; path: string }) => <textarea aria-label={`편집기 ${path}`} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
const { TestsPanel } = await import('../src/renderer/src/TestsPanel.tsx');

afterEach(cleanup);
vi.setConfig({ testTimeout: 20_000 });

function setup(deviceId = 'D1') {
  const calls: unknown[] = [];
  let push!: (e: StudioEvent) => void;
  const busy: boolean[] = [];
  const api = {
    tests: {
      list: async () => ({ dir: '/t', files: ['a.sinclair.ts'] }),
      read: async () => '// a',
      write: async (f: string, c: string) => { calls.push(['write', f, c]); },
      create: async () => {}, rename: async () => {},
    },
    testRun: {
      list: async () => [{ name: '로그인', skip: false }, { name: '검색', skip: false }],
      start: async (i: unknown) => { calls.push(['start', i]); return { runId: 'r1' }; },
      stop: async (id: string) => { calls.push(['stop', id]); },
    },
    onEvent: (cb: (e: StudioEvent) => void) => { push = cb; return () => {}; },
  } as unknown as StudioApi;
  render(<TestsPanel api={api} deviceId={deviceId} onBusyChange={(b) => busy.push(b)} />);
  const ev = (payload: Extract<StudioEvent, { kind: 'test-run' }>['payload'], runId = 'r1') => act(() => { push({ kind: 'test-run', runId, payload }); });
  const base = { schema: 1 as const, runId: 'r1', at: '2026-11-29T00:00:00.000Z' };
  return { calls, ev, base, busy };
}

const openFile = async () => { fireEvent.click(await screen.findByRole('button', { name: 'a.sinclair.ts' })); await screen.findByLabelText('편집기 a.sinclair.ts'); };

describe('TestsPanel · 실행', () => {
  it('파일 실행: 저장 안 된 내용을 먼저 저장하고 지금 기기로 시작, 스텝이 실시간으로, 끝나면 결과', async () => {
    const { calls, ev, base, busy } = setup();
    await openFile();
    fireEvent.change(screen.getByLabelText('편집기 a.sinclair.ts'), { target: { value: '// 고침' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '파일 실행' })); });
    expect(calls).toEqual([['write', 'a.sinclair.ts', '// 고침'], ['start', { deviceId: 'D1', file: 'a.sinclair.ts' }]]);
    expect(busy.at(-1)).toBe(true);
    ev({ type: 'event', event: { ...base, eventId: 'e1', type: 'attempt.started', attemptId: 'a1', testId: '로그인', attemptNo: 1 } });
    ev({ type: 'event', event: { ...base, eventId: 'e2', type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'locator', instruction: 'tap { role="button" }', modelCalls: 0, durationMs: 812 } });
    ev({ type: 'event', event: { ...base, eventId: 'e3', type: 'step.recorded', attemptId: 'a1', stepIndex: 1, kind: 'assert', instruction: 'expect … → 실패: 없음', modelCalls: 0, durationMs: 5000 } });
    const steps = screen.getByRole('list', { name: '실행 스텝' });
    expect(steps.textContent).toMatch(/로그인[\s\S]*tap \{ role="button" \}[\s\S]*0\.8초[\s\S]*expect … → 실패: 없음/);
    ev({ type: 'done', tests: [{ name: '로그인', result: 'failed', attempts: 1, durationMs: 6000, errorCode: 'assertion', error: '없음' }], summary: { passed: 0, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/ud/traces/r1' });
    expect(screen.getByRole('status', { name: '실행 상태' }).textContent).toMatch(/끝.*실패 1/);
    expect(screen.getByRole('list', { name: '실행 결과' }).textContent).toMatch(/로그인.*실패.*assertion/);
    expect(busy.at(-1)).toBe(false);
  });

  it('이 테스트만: 파일의 테스트를 골라 only 로; 실행 중에는 중지 버튼, 다른 runId 이벤트는 무시', async () => {
    const { calls, ev } = setup();
    await openFile();
    await act(async () => { fireEvent.click(await screen.findByRole('combobox', { name: '실행할 테스트' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: '검색' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '이 테스트 실행' })); });
    expect(calls).toContainEqual(['start', { deviceId: 'D1', file: 'a.sinclair.ts', only: ['검색'] }]);
    ev({ type: 'done', tests: [], summary: { passed: 0, failed: 0, blocked: 0, skipped: 0 }, cancelled: false }, 'other');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '중지' })); });
    expect(calls).toContainEqual(['stop', 'r1']);
  });

  it('기기가 없으면 실행할 수 없다', async () => {
    setup('');
    await openFile();
    expect((screen.getByRole('button', { name: '파일 실행' }) as HTMLButtonElement).disabled || screen.getByRole('button', { name: '파일 실행' }).getAttribute('aria-disabled') === 'true').toBe(true);
    await waitFor(() => expect(screen.getByText(/기기를 고르면/)).toBeTruthy());
  });
});
