// @vitest-environment jsdom
// Studio 실행(studio-2 04): 테스트 탭에서 지금 기기로 파일·테스트 하나를 돌린다. 저장 안 된 내용은 먼저 저장, 스텝이 실시간으로, 끝나면 결과, 중지.
// 실행 중에는 onBusyChange(true) — Workspace 가 화면 폴링을 멈춘다(같은 기기 줄을 다투지 않게).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react';
import { watchText } from './watch-text.ts';
import type { AttemptResult } from '@sinclair/protocol';
import type { StudioApi, StudioEvent } from '../src/shared/studio-ipc.ts';

vi.mock('../src/renderer/src/CodeEditor.tsx', () => ({
  CodeEditor: ({ value, onChange, path, marks }: { value: string; onChange(v: string): void; path: string; marks?: Array<{ line: number; text: string; tone: string }> }) => <><textarea aria-label={`편집기 ${path}`} value={value} onChange={(e) => onChange(e.target.value)} /><output data-testid="표시">{(marks ?? []).map((m) => `${m.line}|${m.tone}|${m.text}`).join('\n')}</output></>,
}));
const { TestsPanel } = await import('../src/renderer/src/TestsPanel.tsx');

afterEach(cleanup);
vi.setConfig({ testTimeout: 20_000 });

function setup(deviceId = 'D1') {
  const calls: unknown[] = [];
  const traces: string[] = [];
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
      resume: async (id: string, mode: string) => { calls.push(['resume', id, mode]); },
    },
    onEvent: (cb: (e: StudioEvent) => void) => { push = cb; return () => {}; },
  } as unknown as StudioApi;
  render(<TestsPanel api={api} deviceId={deviceId} onBusyChange={(b) => busy.push(b)} onOpenTrace={(r) => traces.push(r)} />);
  const evRaw = (payload: Extract<StudioEvent, { kind: 'test-run' }>['payload'], runId = 'r1'): void => push({ kind: 'test-run', runId, payload });
  const ev = (...a: Parameters<typeof evRaw>) => act(() => evRaw(...a));
  const base = { schema: 1 as const, runId: 'r1', at: '2026-11-29T00:00:00.000Z' };
  return { calls, ev, evRaw, base, busy, traces };
}

const openFile = async () => { fireEvent.click(await screen.findByRole('button', { name: 'a.sinclair.ts' })); await screen.findByLabelText('편집기 a.sinclair.ts'); };

describe('TestsPanel · 실행', () => {
  it('파일 실행: 저장 안 된 내용을 먼저 저장하고 지금 기기로 시작, 스텝이 실시간으로, 끝나면 결과', async () => {
    const { calls, ev, base, busy, traces } = setup();
    await openFile();
    fireEvent.change(screen.getByLabelText('편집기 a.sinclair.ts'), { target: { value: '// 고침' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    expect(calls).toEqual([['write', 'a.sinclair.ts', '// 고침'], ['start', { deviceId: 'D1', file: 'a.sinclair.ts', pauseOnFailure: true }]]);
    expect(busy.at(-1)).toBe(true);
    ev({ type: 'event', event: { ...base, eventId: 'e1', type: 'attempt.started', attemptId: 'a1', testId: '로그인', attemptNo: 1 } });
    ev({ type: 'event', event: { ...base, eventId: 'e2', type: 'step.recorded', attemptId: 'a1', stepIndex: 0, kind: 'locator', instruction: 'tap { role="button" }', modelCalls: 0, durationMs: 812 } });
    ev({ type: 'event', event: { ...base, eventId: 'e3', type: 'step.recorded', attemptId: 'a1', stepIndex: 1, kind: 'assert', instruction: 'expect … → 실패: 없음', modelCalls: 0, durationMs: 5000 } });
    const steps = screen.getByRole('list', { name: '실행 단계' });
    expect(steps.textContent).toMatch(/로그인[\s\S]*tap \{ role="button" \}[\s\S]*0\.8초[\s\S]*expect … → 실패: 없음/);
    ev({ type: 'done', tests: [{ name: '로그인', result: 'failed', attempts: 1, durationMs: 6000, errorCode: 'assertion', error: '없음' }], summary: { passed: 0, failed: 1, blocked: 0, skipped: 0 }, cancelled: false, traceDir: '/ud/traces/r1' });
    expect(screen.getByRole('status', { name: '실행 상태' }).textContent).toMatch(/끝났어요.*실패 1/);
    expect(screen.getByRole('list', { name: '실행 결과' }).textContent).toMatch(/로그인.*실패.*기대한 화면과 달라요/);
    expect(busy.at(-1)).toBe(false);
    // 06: 끝난 실행의 트레이스를 트레이스 탭에서
    fireEvent.click(screen.getByRole('button', { name: '트레이스 보기' }));
    expect(traces).toEqual(['r1']);
  });

  it('이 테스트만: 파일의 테스트를 골라 only 로; 실행 중에는 중지 버튼, 다른 runId 이벤트는 무시', async () => {
    const { calls, ev } = setup();
    await openFile();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: '검색' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '고른 테스트 실행' })); });
    expect(calls).toContainEqual(['start', { deviceId: 'D1', file: 'a.sinclair.ts', only: ['검색'], pauseOnFailure: true }]);
    ev({ type: 'done', tests: [], summary: { passed: 0, failed: 0, blocked: 0, skipped: 0 }, cancelled: false }, 'other');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '중지' })); });
    expect(calls).toContainEqual(['stop', 'r1']);
  });

  it('결과가 목록의 테스트에 남고 실패한 줄이 편집기에 표시된다. 실패만 보기, 하나만 다시 돌리면 그것만 바뀐다', async () => {
    const { ev } = setup();
    await openFile();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    const row = (name: string) => within(screen.getByRole('list', { name: '테스트 파일' })).queryByText(name)?.closest('li')?.textContent;
    ev({ type: 'paused', reason: 'failure', at: { testId: '검색', attemptNo: 1, error: '없음\n자세한 것', line: 7 } });
    expect(screen.getByTestId('표시').textContent).toBe('7|warning|여기서 멈췄어요: 없음');
    const summary = { passed: 1, failed: 1, blocked: 0, skipped: 0 };
    ev({ type: 'done', tests: [{ name: '로그인', result: 'passed', attempts: 1, durationMs: 1 }, { name: '검색', result: 'failed', attempts: 1, durationMs: 1, errorCode: 'assertion', error: '없음\n자세한 것', line: 7 }], summary, cancelled: false });
    expect(row('로그인')).toMatch(/통과/);
    expect(row('검색')).toMatch(/실패/);
    expect(screen.getByTestId('표시').textContent).toBe('7|error|실패: 없음');
    fireEvent.click(screen.getByRole('checkbox', { name: '실패만 보기' }));
    expect(row('로그인')).toBeUndefined();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '검색' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '고른 테스트 실행' })); });
    ev({ type: 'done', tests: [{ name: '검색', result: 'passed', attempts: 1, durationMs: 1 }], summary: { ...summary, failed: 0 }, cancelled: false });
    expect(row('로그인')).toMatch(/통과/);
    expect(row('검색')).toMatch(/통과/);
    expect(screen.getByTestId('표시').textContent).toBe('');
    expect(screen.queryByRole('checkbox', { name: '실패만 보기' })).toBeNull();
  });

  it('도는 동안 끝난 테스트는 러너가 알린 결과로 보인다: 막힘, 단계 없는 실패, 통과, 다시 한 시도의 마지막 결과', async () => {
    const { ev, base } = setup();
    await openFile();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    const row = (name: string) => within(screen.getByRole('list', { name: '테스트 파일' })).getByText(name).closest('li')!.textContent;
    const started = (testId: string, attemptNo = 1) => ev({ type: 'event', event: { ...base, eventId: `s-${testId}-${attemptNo}`, type: 'attempt.started', attemptId: `${testId}-${attemptNo}`, testId, attemptNo } });
    const finished = (testId: string, result: AttemptResult, errorCode?: string, attemptNo = 1) => ev({ type: 'event', event: { ...base, eventId: `f-${testId}-${attemptNo}`, type: 'attempt.finished', attemptId: `${testId}-${attemptNo}`, result, ...(errorCode ? { errorCode } : {}), artifacts: [] } });
    started('로그인');
    expect(row('로그인')).toMatch(/실행 중/);
    finished('로그인', 'blocked', 'device-unavailable');
    expect(row('로그인')).toMatch(/막힘/);
    const steps = screen.getByRole('list', { name: '실행 단계' });
    expect(steps.textContent).toMatch(/로그인.*막힘 · 기기를 쓸 수 없어요/);
    started('검색');
    expect([row('로그인'), row('검색')]).toEqual([expect.stringContaining('막힘'), expect.stringContaining('실행 중')]);
    finished('검색', 'failed', 'test-timeout'); // 실패한 단계가 없어도
    expect(row('검색')).toMatch(/실패/);
    started('검색', 2);
    expect(row('검색')).toMatch(/실행 중/);
    finished('검색', 'passed', undefined, 2);
    expect(row('검색')).toMatch(/통과/);
    expect(steps.textContent).toMatch(/검색.*실패 · 제한 시간을 넘겼어요.*검색 \(2번째 시도\).*통과/);
  });

  it('실행이 끝나는 순간에도 이미 보이던 결과가 비지 않는다', async () => {
    const { ev, evRaw, base } = setup();
    await openFile();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    ev({ type: 'event', event: { ...base, eventId: 's', type: 'attempt.started', attemptId: 'a', testId: '로그인', attemptNo: 1 } });
    ev({ type: 'event', event: { ...base, eventId: 'f', type: 'attempt.finished', attemptId: 'a', result: 'blocked', errorCode: 'device-unavailable', artifacts: [] } });
    const list = screen.getByRole('list', { name: '테스트 파일' });
    const texts = await watchText(list, () => within(list).getByText('로그인').closest('li')!.textContent!, () => evRaw({ type: 'done', tests: [{ name: '로그인', result: 'blocked', attempts: 1, durationMs: 1, errorCode: 'device-unavailable' }], summary: { passed: 0, failed: 0, blocked: 1, skipped: 0 }, cancelled: false }));
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((t) => !t.includes('막힘'))).toEqual([]);
  });

  it('끝났다는 소식이 없는 테스트는 통과로 치지 않는다', async () => {
    const { ev, base } = setup();
    await openFile();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    for (const testId of ['로그인', '검색']) ev({ type: 'event', event: { ...base, eventId: testId, type: 'attempt.started', attemptId: testId, testId, attemptNo: 1 } });
    expect(within(screen.getByRole('list', { name: '테스트 파일' })).getByText('로그인').closest('li')!.textContent).toBe('로그인');
  });

  it('기기가 없으면 실행할 수 없다', async () => {
    setup('');
    await openFile();
    expect((screen.getByRole('button', { name: '모두 실행' }) as HTMLButtonElement).disabled || screen.getByRole('button', { name: '모두 실행' }).getAttribute('aria-disabled') === 'true').toBe(true);
    await waitFor(() => expect(screen.getByText(/기기를 고르면/)).toBeTruthy());
  });

  // 05: 멈춤 — 실패에서 멈춤(기본 켬)·한 스텝씩, 멈춘 동안 폴링을 다시 켠다(busy false) — Inspector 로 그 순간을 본다
  it('한 스텝씩을 켜고 실행, 멈추면 어디서·왜와 다음 스텝·계속·중지, 멈춘 동안 busy 가 풀린다', async () => {
    const { calls, ev, busy } = setup();
    await openFile();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '실행 옵션' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /한 단계씩/ })); });
    if (!screen.queryByRole('menuitemcheckbox', { name: /실패에서 멈춤/ })) await act(async () => { fireEvent.click(screen.getByRole('button', { name: '실행 옵션' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /실패에서 멈춤/ })); }); // 끔
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '모두 실행' })); });
    expect(calls).toContainEqual(['start', { deviceId: 'D1', file: 'a.sinclair.ts', stepMode: true }]);
    ev({ type: 'paused', reason: 'step', at: { testId: '로그인', attemptNo: 1, stepIndex: 0, kind: 'locator', instruction: 'tap { testId="open_cart" }' } });
    expect(screen.getByRole('status', { name: '멈춤' }).textContent).toMatch(/다음 단계 앞에서 멈췄어요.*로그인.*tap \{ testId="open_cart" \}/);
    expect(busy.at(-1)).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다음 단계' })); });
    expect(calls).toContainEqual(['resume', 'r1', 'step']);
    ev({ type: 'resumed' });
    expect(screen.queryByRole('status', { name: '멈춤' })).toBeNull();
    expect(busy.at(-1)).toBe(true);
    ev({ type: 'paused', reason: 'failure', at: { testId: '로그인', attemptNo: 1, stepIndex: 1, kind: 'assert', instruction: 'expect …', error: '실제: "결재하기"' } });
    expect(screen.getByRole('status', { name: '멈춤' }).textContent).toMatch(/실패.*결재하기/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '계속' })); });
    expect(calls).toContainEqual(['resume', 'r1', 'continue']);
  });
});
