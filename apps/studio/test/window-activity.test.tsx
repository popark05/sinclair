// @vitest-environment jsdom
// 창 상태(Studio 폴링 양보): 포커스면 active, 보이지만 포커스 없음 visible, 가려짐·최소화 hidden. 같은 기기의 데몬 실행이 Studio 스냅샷 폴링과
// 기기 줄을 다퉈 재생 act 가 7초 → 11~14초로 느려졌다(실기 2026-11-14) — 보지 않는 Studio 는 기기를 양보한다.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useWindowActivity, useDeviceInUse, useOpenRequests, OPEN_REQUEST_POLL_MS, snapshotIntervalFor, SNAPSHOT_INTERVAL_MS, SNAPSHOT_BACKGROUND_INTERVAL_MS, SNAPSHOT_IN_USE_INTERVAL_MS, SNAPSHOT_LIVE_INTERVAL_MS, DEVICE_IN_USE_POLL_MS } from '../src/renderer/src/useSnapshot.ts';
import type { StudioApi } from '../src/shared/studio-ipc.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });

describe('useWindowActivity', () => {
  it('focus·blur·visibilitychange 로 active → visible → hidden → active', async () => {
    setVisibility('visible');
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { result } = renderHook(() => useWindowActivity());
    expect(result.current).toBe('active');
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(result.current).toBe('visible');
    act(() => { setVisibility('hidden'); document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current).toBe('hidden');
    act(() => { setVisibility('visible'); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    expect(result.current).toBe('active');
  });

  it('폴링 간격: active 0.5초, visible 3초, hidden 멈춤', () => {
    expect(snapshotIntervalFor('active')).toBe(SNAPSHOT_INTERVAL_MS);
    expect(snapshotIntervalFor('visible')).toBe(SNAPSHOT_BACKGROUND_INTERVAL_MS);
    expect(SNAPSHOT_BACKGROUND_INTERVAL_MS).toBe(3_000);
    expect(snapshotIntervalFor('hidden')).toBeUndefined();
  });

  it('Run 이 기기를 쓰는 중이면(inUse) 창 상태와 무관하게 10초, 가려지면 멈춤', () => {
    expect(SNAPSHOT_IN_USE_INTERVAL_MS).toBe(10_000);
    expect(snapshotIntervalFor('active', true)).toBe(SNAPSHOT_IN_USE_INTERVAL_MS);
    expect(snapshotIntervalFor('visible', true)).toBe(SNAPSHOT_IN_USE_INTERVAL_MS);
    expect(snapshotIntervalFor('hidden', true)).toBeUndefined();
    // 실시간 화면(live-stream 04): 그림은 스트림이라 트리만 — 2초마다(활성 창), 숨으면 멈춤, Run 이 쓰면 그 간격
    expect(snapshotIntervalFor('active', false, true)).toBe(SNAPSHOT_LIVE_INTERVAL_MS);
    expect(snapshotIntervalFor('hidden', false, true)).toBeUndefined();
    expect(snapshotIntervalFor('active', true, true)).toBe(SNAPSHOT_IN_USE_INTERVAL_MS);
  });
});

describe('useDeviceInUse', () => {
  it('기기 목록을 주기적으로 물어 그 기기의 inUse 를 따른다', async () => {
    vi.useFakeTimers();
    let busy = false;
    const api = { listDevices: async () => [{ id: 'SER1', model: 'M', osVersion: '13', state: 'device', ...(busy ? { inUse: true } : {}) }] } as unknown as StudioApi;
    const { result } = renderHook(() => useDeviceInUse(api, 'SER1'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(result.current).toBe(false);
    busy = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(DEVICE_IN_USE_POLL_MS + 10); });
    expect(result.current).toBe(true);
    vi.useRealTimers();
  });
});

describe('useOpenRequests(studio-console 06)', () => {
  it('연결된(state device) 기기들의 열기 요청을 주기적으로 묻고, 오면 알리고 ack 한다', async () => {
    vi.useFakeTimers();
    const calls: unknown[] = [];
    const got: unknown[] = [];
    let pending = [{ id: 'q1', deviceId: 'D1', goal: '로그인', createdAt: 'x' }];
    const api = {
      listDevices: async () => [{ id: 'D1', model: 'M', osVersion: '13', state: 'device' }, { id: 'D2', model: 'M', osVersion: '13', state: 'unauthorized' }],
      openRequests: async (devices: string[]) => { calls.push(['list', devices]); const r = pending; pending = []; return r; },
      openAck: async (id: string) => { calls.push(['ack', id]); },
    } as unknown as StudioApi;
    renderHook(() => useOpenRequests(api, (r) => got.push(r)));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(got).toEqual([expect.objectContaining({ id: 'q1', goal: '로그인' })]);
    expect(calls).toEqual([['list', ['D1']], ['ack', 'q1']]);
    await act(async () => { await vi.advanceTimersByTimeAsync(OPEN_REQUEST_POLL_MS + 10); });
    expect(got).toHaveLength(1);
    vi.useRealTimers();
  });

  it('Console 이 연 sinclair:// 링크(onOpenLink)가 오면 폴링 차례를 기다리지 않고 곧바로 묻는다(studio-packaging 03)', async () => {
    vi.useFakeTimers();
    const got: unknown[] = [];
    let link: ((id: string) => void) | undefined;
    let pending: unknown[] = [];
    const api = {
      listDevices: async () => [{ id: 'D1', model: 'M', osVersion: '13', state: 'device' }],
      openRequests: async () => { const r = pending; pending = []; return r; },
      openAck: async () => {},
      onOpenLink: (cb: (id: string) => void) => { link = cb; return () => { link = undefined; }; },
    } as unknown as StudioApi;
    renderHook(() => useOpenRequests(api, (r) => got.push(r)));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(got).toEqual([]);
    pending = [{ id: 'q2', deviceId: 'D1', createdAt: 'x' }];
    await act(async () => { link!('q2'); await vi.advanceTimersByTimeAsync(10); });
    expect(got).toEqual([expect.objectContaining({ id: 'q2' })]);
    vi.useRealTimers();
  });
});

