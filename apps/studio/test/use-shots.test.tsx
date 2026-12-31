// @vitest-environment jsdom
// 화면 그림 받기(useShots): 원본은 받은 그대로, 카드에는 줄인 그림. 지도가 자라는 동안 받던 것을 버리지 않고, 다른 지도를 열면 놓는다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { StudioApi } from '../src/shared/studio-ipc.ts';
import { useShots, type OpenMap } from '../src/renderer/src/useMaps.ts';

/** 머리에 폭만 적은 PNG. 뒤에는 0~255 의 모든 바이트 */
const png = (width: number): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(24 + 256);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(b.buffer).setUint32(16, width);
  for (let i = 0; i < 256; i++) b[24 + i] = i;
  return b;
};
const map = (id: string, screens: string[]): OpenMap => ({ id, handle: `h-${id}-${screens.length}`, graphId: 'aaaaaaaaaaaa', graph: { screens: screens.map((s) => ({ id: s, screenshot: `screens/${s}.png` })) } }) as unknown as OpenMap;
const apiOf = (bytes: (screen: string) => Uint8Array<ArrayBuffer>, asked: string[] = []): StudioApi =>
  ({ graphs: { shot: async (_h: string, s: string) => { asked.push(s); return { type: 'image/png', data: btoa(String.fromCharCode(...bytes(s))) }; } } }) as unknown as StudioApi;

let made: Map<string, Blob>, freed: string[];
const shrunk = vi.fn(async (_b: Blob, _o?: ImageBitmapOptions) => ({ width: 480, height: 960, close: () => {} }));
beforeEach(() => {
  made = new Map(); freed = []; shrunk.mockClear();
  let n = 0;
  Object.assign(URL, { createObjectURL: (b: Blob) => { const u = `blob:${n++}`; made.set(u, b); return u; }, revokeObjectURL: (u: string) => { freed.push(u); } });
  vi.stubGlobal('createImageBitmap', shrunk);
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return { drawImage: () => {} }; } async convertToBlob() { return new Blob(['작은 그림'], { type: 'image/webp' }); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const bytesIn = (b: Blob): Promise<number[]> => new Promise((done) => { const r = new FileReader(); r.onload = () => done([...new Uint8Array(r.result as ArrayBuffer)]); r.readAsArrayBuffer(b); });

describe('화면 그림', () => {
  it('원본은 받은 바이트 그대로 두고, 카드에는 폭 480 으로 줄인 것을 준다', async () => {
    const api = apiOf(() => png(1080)), open = map('a', ['s1', 's2']);
    const { result } = renderHook(() => useShots(api, open));
    await waitFor(() => expect(Object.keys(result.current.urls)).toHaveLength(2));
    const { urls, small } = result.current;
    expect(await bytesIn(made.get(urls.s1!)!)).toEqual([...png(1080)]);
    expect(made.get(urls.s1!)!.type).toBe('image/png');
    expect(made.get(small.s1!)!.type).toBe('image/webp');
    expect(shrunk.mock.calls[0]![1]).toMatchObject({ resizeWidth: 480 });
  });

  it('이미 작은 그림은 늘리지 않고, 줄이지 못하면 원본을 카드에도 쓴다', async () => {
    shrunk.mockRejectedValueOnce(new Error('풀 수 없는 그림'));
    const api = apiOf((s) => png(s === 'narrow' ? 390 : 1080)), open = map('a', ['broken', 'narrow', 'wide']);
    const { result } = renderHook(() => useShots(api, open));
    await waitFor(() => expect(Object.keys(result.current.urls)).toHaveLength(3));
    const { urls, small } = result.current;
    expect(shrunk).toHaveBeenCalledTimes(2);
    expect(small.narrow).toBe(urls.narrow);
    expect(small.broken).toBe(urls.broken);
    expect(small.wide).not.toBe(urls.wide);
  });

  it('줄이는 사이 지도가 자라도 받은 그림을 쓰고, 다시 받은 것이 겹쳐도 주소는 하나다. 다른 지도를 열면 모두 놓는다', async () => {
    const waiting: Array<() => void> = [];
    shrunk.mockImplementationOnce(() => new Promise((r) => { waiting.push(() => r({ width: 480, height: 960, close: () => {} })); }));
    const asked: string[] = [], api = apiOf(() => png(1080), asked);
    const { result, rerender, unmount } = renderHook(({ open }) => useShots(api, open), { initialProps: { open: map('a', ['s1']) } });
    await waitFor(() => expect(waiting).toHaveLength(1));
    rerender({ open: map('a', ['s1', 's2']) });
    await waitFor(() => expect(Object.keys(result.current.urls).sort()).toEqual(['s1', 's2']));
    const before = result.current;
    waiting[0]!();
    rerender({ open: map('a', ['s1', 's2', 's3']) });
    await waitFor(() => expect(Object.keys(result.current.small)).toHaveLength(3));
    expect(result.current.urls.s1).toBe(before.urls.s1);
    expect(asked.filter((s) => s === 's2')).toHaveLength(1);
    expect(made.size).toBe(6);
    expect(freed).toEqual([]);
    rerender({ open: map('b', ['t1']) });
    await waitFor(() => expect(Object.keys(result.current.urls)).toEqual(['t1']));
    expect(freed).toHaveLength(6);
    unmount();
    expect(freed.toSorted()).toEqual([...made.keys()].toSorted());
  });
});
