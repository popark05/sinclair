// @vitest-environment jsdom
// 녹화 탭(recording-edit 04): 목록(툴바 앱으로 거름·검색) → 열기 → 스텝 지우기·대상 고치기 → 이름·사유로 저장(편집 이력) → 지우기·되돌리기 → 이 기기에서 재생 결과.
import './jsdom-polyfills.ts';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react';
import { CACHE_SCHEMA, type CacheEntry } from '@sinclair/protocol';
import { RecordingsPanel } from '../src/renderer/src/RecordingsPanel.tsx';
import type { RecordingSummaryView, StudioApi } from '../src/shared/studio-ipc.ts';

afterEach(cleanup);
/** 목록 줄(astryx ListItem 의 보이지 않는 버튼 — 이름 계산에 줄 글자가 잡히지 않아 글자로 찾는다) */
const openButton = async (): Promise<HTMLElement> => { await screen.findByRole('list', { name: '녹화 목록' }); return screen.getAllByRole('button').find((b) => b.textContent?.includes('로그인한다'))!; };
const K = 'e'.repeat(64);
const entry: CacheEntry = {
  schema: CACHE_SCHEMA, createdAt: '2026-11-29T00:00:00.000Z', recordedBy: { agentId: 'node-a' }, start: { app: 'com.app' },
  actions: [
    { tool: 'type', target: { role: 'textbox', testId: 'com.app:id/username', placeholder: '아이디' }, text: 'qa', summary: 'type textbox [아이디]' },
    { tool: 'tap', target: { role: 'button', label: '로그인' }, summary: 'tap button "로그인"' },
  ],
  end: { anchors: [{ role: 'text', label: '환영합니다' }] },
  about: { testId: '로그인', engine: 'mobile', app: 'com.app', instruction: '로그인한다', callIndex: 0 },
  edits: [{ at: '2026-11-28T00:00:00.000Z', by: 'qa-lee', reason: '처음 정리' }],
};
const summary: RecordingSummaryView = { key: K, about: entry.about!, createdAt: entry.createdAt, updatedAt: '2026-11-29T01:00:00.000Z', recordedBy: entry.recordedBy, actions: 2, gap: false, edits: 1, deleted: false, hasPrevious: true };
function setup(change?: (r: NonNullable<StudioApi['recordings']>) => void, onOpenSettings?: () => void) {
  const calls: Array<[string, ...unknown[]]> = [];
  const api = {
    getSettings: async () => ({ controlPlane: 'http://cp', testsDir: '/t' }),
    recordings: {
      list: async (f: { app?: string; q?: string }) => { calls.push(['list', f]); await new Promise((r) => setTimeout(r, 5)); return [summary]; }, // 실제 IPC 처럼 늦게
      get: async () => ({ entry, previous: entry }),
      save: async (key: string, e: CacheEntry, by: string, reason: string) => { calls.push(['save', key, e, by, reason]); return { ...e, edits: [...(e.edits ?? []), { at: 'now', by, reason }] }; },
      remove: async (key: string) => { calls.push(['remove', key]); },
      restore: async (key: string) => { calls.push(['restore', key]); return 'restored' as const; },
      replay: async (deviceId: string, key: string, opts?: object) => { calls.push(['replay', deviceId, key, opts]); return { outcome: 'diverged' as const, executed: 1, total: 2, done: ['type textbox [아이디]'], reason: '"로그인" 을 찾지 못함' }; },
    },
  } as unknown as StudioApi;
  change?.(api.recordings!);
  render(<RecordingsPanel api={api} active deviceId="SER1" appId="com.app" {...(onOpenSettings ? { onOpenSettings } : {})} />);
  return calls;
}

describe('RecordingsPanel', () => {
  it('목록은 툴바 앱으로 걸러 부르고(검색어도), 줄에 테스트·지시·스텝 수·편집 표시', async () => {
    const calls = setup();
    const list = await screen.findByRole('list', { name: '녹화 목록' });
    expect(calls[0]).toEqual(['list', { app: 'com.app' }]);
    expect(list.textContent).toMatch(/로그인.*로그인한다.*2단계.*1번 고침/);
    fireEvent.change(screen.getByRole('searchbox', { name: '녹화 검색' }), { target: { value: '로그' } });
    await act(async () => { fireEvent.keyDown(screen.getByRole('searchbox', { name: '녹화 검색' }), { key: 'Enter' }); });
    expect(calls.at(-1)).toEqual(['list', { app: 'com.app', q: '로그' }]);
  });

  it('열어서 스텝 지우고 대상 이름 고친 뒤, 이름·사유로 저장하면 고친 항목이 간다. 이름·사유가 비면 저장 불가', async () => {
    const calls = setup();
    const row = await openButton();
    await act(async () => { fireEvent.click(row); });
    const steps = await screen.findByRole('table', { name: '녹화 단계' });
    expect(within(steps).getAllByRole('row')).toHaveLength(3); // 머리 + 2
    expect(screen.getByRole('list', { name: '편집 이력' }).textContent).toMatch(/qa-lee.*처음 정리/);
    await act(async () => { fireEvent.click(within(steps).getAllByRole('button', { name: '단계 지우기' })[0]!); });
    await act(async () => { fireEvent.click(within(screen.getByRole('table', { name: '녹화 단계' })).getByRole('button', { name: '대상 고치기' })); });
    fireEvent.change(screen.getByRole('textbox', { name: '이름(label)' }), { target: { value: '로그인하기' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '대상 적용' })); });
    const save = screen.getByRole('button', { name: '저장' });
    expect((save as HTMLButtonElement).disabled || save.getAttribute('aria-disabled') === 'true').toBe(true); // astryx 는 aria-disabled
    fireEvent.change(screen.getByRole('textbox', { name: '고친 사람' }), { target: { value: 'qa-kim' } });
    fireEvent.change(screen.getByRole('textbox', { name: '고친 사유' }), { target: { value: '버튼 문구 바뀜' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })); });
    const saved = calls.find((c) => c[0] === 'save')!;
    expect(saved[1]).toBe(K);
    expect((saved[2] as CacheEntry).actions).toEqual([{ tool: 'tap', target: { role: 'button', label: '로그인하기' }, summary: 'tap button "로그인하기"' }]);
    expect(saved.slice(3)).toEqual(['qa-kim', '버튼 문구 바뀜']);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); // 저장 뒤 목록 새로 읽기가 끝난 뒤에도
    expect(screen.getByRole('status', { name: '녹화 상태' }).textContent).toMatch(/저장했어요/); // 목록을 다시 읽어도 결과 문구를 지우지 않는다(verify-studio 에서 드러남)
  });

  it('서버에 닿지 못하면 녹화가 없다고 하지 않고, 다시 시도와 설정 열기를 준다', async () => {
    let down = true;
    const opened: number[] = [];
    setup((r) => { const { list } = r; r.list = async (f) => { if (down) throw new Error('control-plane 에 닿지 않음(http://127.0.0.1:4780): fetch failed'); return list(f); }; }, () => { opened.push(1); });
    expect(await screen.findByText('녹화 목록을 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/테스트 서버\(http:\/\/127\.0\.0\.1:4780\)가 응답하지 않아요/)).toBeTruthy();
    expect(screen.queryByText(/녹화가 없어요/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '설정 열기' }));
    expect(opened).toEqual([1]);
    down = false;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다시 시도' })); });
    expect(await screen.findByRole('list', { name: '녹화 목록' })).toBeTruthy();
    expect(screen.queryByText('녹화 목록을 불러오지 못했어요')).toBeNull();
  });

  it('이 기기에서 재생(툴바 앱을 처음부터) 결과와 멈춘 자리, 지우기·되돌리기', async () => {
    const calls = setup();
    const row = await openButton();
    await act(async () => { fireEvent.click(row); });
    const play = await screen.findByRole('button', { name: '이 기기에서 재생' });
    await act(async () => { fireEvent.click(play); });
    expect(calls.find((c) => c[0] === 'replay')).toEqual(['replay', 'SER1', K, { restartApp: 'com.app' }]);
    expect(screen.getByRole('status', { name: '녹화 상태' }).textContent).toMatch(/1\/2.*"로그인" 을 찾지 못함/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '앞 모습으로 되돌리기' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '녹화 지우기' })); });
    expect(calls.filter((c) => c[0] === 'restore' || c[0] === 'remove').map((c) => c[0])).toEqual(['restore', 'remove']);
  });
});
