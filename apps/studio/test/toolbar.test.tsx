// @vitest-environment jsdom
// 툴바(studio 02): 연결 방식(데몬·직접·없음), 기기 선택(모델·끝 4자리·상태), 앱 id(현재 앱 채우기).
import './jsdom-polyfills.ts';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import { Toolbar } from '../src/renderer/src/Toolbar.tsx';
import type { StudioApi } from '../src/shared/studio-ipc.ts';

afterEach(cleanup);
const api = (over: Partial<StudioApi> = {}): StudioApi => ({
  getWorkerStatus: async () => ({ state: 'ready' }), onWorkerStatus: () => () => {}, ping: async () => ({ roundTripMs: 1, node: 'v24' }),
  connection: async () => ({ mode: 'daemon', detail: '데몬 node-1 의 디바이스 RPC' }),
  listDevices: async () => [{ id: 'R3CN30ABCDXLZW', model: 'SM-N981N', osVersion: '13', state: 'device', helper: 'ready' }, { id: 'EMU0000001', model: 'sdk_gphone', osVersion: '14', state: 'unauthorized' }],
  foregroundApp: async () => 'com.google.android.youtube',
  ...over,
}) as unknown as StudioApi;

/** 기기 목록을 불러와 기기가 골라졌다 */
const loaded = () => waitFor(() => { const b = screen.getByRole('button', { name: '현재 앱' }) as HTMLButtonElement; expect(b.disabled || b.getAttribute('aria-disabled') === 'true').toBe(false); });

describe('Toolbar', () => {
  it('연결하는 중인 기기는 끝날 때까지 스스로 다시 보고, 되면 고른다 — 한 번 읽은 상태가 그대로 남아 새로 고침을 눌러야 했다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const states = ['connecting', 'connecting', 'unauthorized', 'device'];
      let reads = 0, selected = '';
      const listDevices = async () => [{ id: 'PHONE00001234', platform: 'android', model: 'M', osVersion: '14', state: states[Math.min(reads++, 3)]! }];
      render(<Toolbar api={api({ listDevices } as never)} onDeviceChange={(id) => { selected = id; }} onAppChange={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { fireEvent.click(screen.getByRole('combobox', { name: '기기' })); });
      expect((await screen.findByRole('option', { name: /1234/ })).textContent).toContain('연결하고 있어요');
      for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      expect(selected).toBe('PHONE00001234');
      const after = reads;
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(reads).toBe(after); // 다 되면 더 읽지 않는다
    } finally { vi.useRealTimers(); }
  });

  it('끊겼거나 다른 프로그램이 쓰는 폰도 한동안 다시 보고, 되면 고른다. 다른 프로그램이 쓰면 그렇다고 말한다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let reads = 0, selected = '', ready = false;
      const listDevices = async () => { reads++; return [{ id: 'PHONE00001234', platform: 'android', model: 'M', osVersion: '14', ...(ready ? { state: 'device' } : { state: 'offline', stateDetail: 'USB 기기의 ADB 인터페이스를 열지 못했습니다. 다른 프로그램(adb server, Android Studio 등)이 기기를 사용 중일 수 있습니다.' }) }]; };
      render(<Toolbar api={api({ listDevices } as never)} onDeviceChange={(id) => { selected = id; }} onAppChange={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { fireEvent.click(screen.getByRole('combobox', { name: '기기' })); });
      expect((await screen.findByRole('option', { name: /1234/ })).textContent).toContain('다른 프로그램이 폰을 쓰고 있어요');
      ready = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      expect(selected).toBe('PHONE00001234');
      // 끝내 안 되면 약 1분 뒤에는 그만 읽는다
      ready = false;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '새로 고침' })); });
      for (let i = 0; i < 40; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      const after = reads;
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(reads).toBe(after);
    } finally { vi.useRealTimers(); }
  });

  it('연결 방식과 첫 쓸 수 있는 기기를 고른 상태(원시 시리얼 대신 끝 4자리)', async () => {
    let selected = '';
    render(<Toolbar api={api()} onDeviceChange={(id) => { selected = id; }} onAppChange={() => {}} />);
    const nav = await screen.findByRole('navigation', { name: 'Studio 툴바' });
    await loaded();
    expect(nav.textContent).toMatch(/SM-N981N.*…XLZW/);
    expect(nav.textContent).not.toContain('R3CN30ABCD');
    expect(selected).toBe('R3CN30ABCDXLZW');
  });

  it('현재 앱 버튼이 기기의 foreground 앱으로 앱 id 를 채운다', async () => {
    let app = '';
    render(<Toolbar api={api()} onDeviceChange={() => {}} onAppChange={(a) => { app = a; }} />);
    const btn = await screen.findByRole('button', { name: '현재 앱' });
    await act(async () => { btn.click(); });
    expect(app).toBe('com.google.android.youtube');
    expect((screen.getByRole('textbox', { name: '앱 id' }) as HTMLInputElement).value).toBe('com.google.android.youtube');
  });

  it('플랫폼이 다른 기기로 바꾸면 앱 id 를 비운다 — iPhone 의 번들 id 로 Android 세션·내보내기가 시작되지 않게', async () => {
    const apps: string[] = [];
    let selected = '';
    render(<Toolbar api={api({ listDevices: async () => [{ id: 'IPHONE0000002E', platform: 'ios', model: 'iPhone11,6', osVersion: '17.6.1', state: 'device' }, { id: 'R3CN30ABCDXLZW', platform: 'android', model: 'SM-N981N', osVersion: '13', state: 'device' }, { id: 'R3CN30ABCD0002', platform: 'android', model: 'SM-F936N', osVersion: '14', state: 'device' }] } as never)} onDeviceChange={(id) => { selected = id; }} onAppChange={(a) => { apps.push(a); }} />);
    await loaded();
    expect(selected).toBe('IPHONE0000002E');
    const box = screen.getByRole('textbox', { name: '앱 id' }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'com.apple.Preferences' } });
    const pick = async (label: RegExp): Promise<void> => {
      await act(async () => { fireEvent.click(screen.getByRole('combobox', { name: '기기' })); });
      await act(async () => { fireEvent.click(await screen.findByRole('option', { name: label })); });
    };
    await pick(/SM-N981N/);
    expect(selected).toBe('R3CN30ABCDXLZW');
    expect(box.value).toBe('');
    expect(apps.at(-1)).toBe('');
    expect(screen.getByRole('status', { name: '툴바 상태' }).textContent).toMatch(/앱 id를 비웠어요/);
    // 같은 플랫폼 기기끼리는 그대로
    fireEvent.change(box, { target: { value: 'com.android.settings' } });
    await pick(/SM-F936N/);
    expect(box.value).toBe('com.android.settings');
  });

  it('현재 앱을 알 수 없으면 버튼 옆에 사유, 새로 고침은 결과(기기 수)를 버튼 옆에 보인다', async () => {
    render(<Toolbar api={api({ foregroundApp: async () => null })} onDeviceChange={() => {}} onAppChange={() => {}} />);
    await loaded(); // 기기 목록을 불러와 기기가 골라진 뒤
    const fg = await screen.findByRole('button', { name: '현재 앱' });
    await act(async () => { fg.click(); });
    const status = screen.getByRole('status', { name: '툴바 상태' });
    expect(status.textContent).toMatch(/앱을 알 수 없어요/);
    await act(async () => { screen.getByRole('button', { name: '새로 고침' }).click(); });
    expect(status.textContent).toMatch(/기기 2대/);
  });

  it('설정(studio-console 03): control-plane 주소·테스트 폴더를 읽어 보여 주고 저장한다', async () => {
    const saved: unknown[] = [];
    render(<Toolbar api={api({ getSettings: async () => ({ controlPlane: 'http://127.0.0.1:4780', testsDir: '/Users/qa/Sinclair/tests' }), setSettings: async (s: unknown) => { saved.push(s); return s; } } as never)} onDeviceChange={() => {}} onAppChange={() => {}} />);
    await act(async () => { (await screen.findByRole('button', { name: '설정' })).click(); });
    const cp = await screen.findByRole('textbox', { name: '테스트 서버 주소' }) as HTMLInputElement;
    expect(cp.value).toBe('http://127.0.0.1:4780');
    expect((screen.getByRole('textbox', { name: '테스트 폴더' }) as HTMLInputElement).value).toBe('/Users/qa/Sinclair/tests');
    fireEvent.change(cp, { target: { value: 'http://10.0.0.5:4780' } });
    await act(async () => { screen.getByRole('button', { name: '설정 저장' }).click(); });
    expect(saved).toEqual([{ controlPlane: 'http://10.0.0.5:4780', testsDir: '/Users/qa/Sinclair/tests' }]);
  });

  it('설정에서 AI 연결을 보여 주고, 안 됐으면 넣는 방법과 다시 확인(키는 화면에서 받지 않는다)', async () => {
    let ready = false;
    const a = api({ getSettings: async () => ({ controlPlane: 'http://cp', testsDir: '/t' }), agentStatus: async () => (ready ? { ready: true, model: 'claude-x' } : { ready: false, reason: 'Claude API 자격 증명이 없음: ANTHROPIC_API_KEY 를 설정' }) } as never);
    const props = { api: a, onDeviceChange: () => {}, onAppChange: () => {} };
    const view = render(<Toolbar {...props} />);
    view.rerender(<Toolbar {...props} settingsRequest={1} />); // 알림의 '설정 열기'
    const ai = await screen.findByRole('region', { name: 'AI 연결' });
    await waitFor(() => expect(ai.textContent).toMatch(/AI가 연결되지 않았어요.*\.config\/sinclair\/env.*ANTHROPIC_API_KEY=/));
    expect(ai.querySelector('input')).toBeNull();
    ready = true;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다시 확인' })); });
    expect(ai.textContent).toMatch(/AI가 연결됐어요 · claude-x/);
  });

  it('열기 요청(studio-console 06): selectRequest 로 그 기기를 고르고 앱 id 를 채운다', async () => {
    const picked: string[] = []; let app = '';
    const { rerender } = render(<Toolbar api={api()} onDeviceChange={(id) => picked.push(id)} onAppChange={(a) => { app = a; }} />);
    await loaded();
    rerender(<Toolbar api={api({ listDevices: async () => [{ id: 'R3CN30ABCDXLZW', model: 'SM-N981N', osVersion: '13', state: 'device' }, { id: 'PIXEL0000007', model: 'Pixel 7', osVersion: '14', state: 'device' }] })} onDeviceChange={(id) => picked.push(id)} onAppChange={(a) => { app = a; }} selectRequest={{ deviceId: 'PIXEL0000007', app: 'com.example.app', nonce: 1 }} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(picked.at(-1)).toBe('PIXEL0000007');
    expect(app).toBe('com.example.app');
  });

  it('웹 기기(studio-web 02): 라벨은 Chromium <버전>(시리얼 마스킹 없음), 앱 칸은 시작 URL, 현재 앱 = 지금 페이지 URL', async () => {
    let app = '';
    render(<Toolbar api={api({ listDevices: async () => [{ id: 'web', platform: 'web', model: 'Chromium', osVersion: '158.0.8127.37', state: 'device' }], foregroundApp: async () => 'https://shop.example.com/cart' })} onDeviceChange={() => {}} onAppChange={(a) => { app = a; }} />);
    const nav = await screen.findByRole('navigation', { name: 'Studio 툴바' });
    await loaded();
    expect(nav.textContent).toContain('Chromium 158.0.8127.37');
    expect(nav.textContent).not.toContain('…web');
    expect((screen.getByRole('textbox', { name: '시작 주소' }) as HTMLInputElement).placeholder).toBe('https://…');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '현재 앱' })); });
    expect(app).toBe('https://shop.example.com/cart');
    expect(nav.textContent).toContain('현재 페이지: https://shop.example.com/cart');
  });

  it('연결이 없으면 사유를 보인다', async () => {
    render(<Toolbar api={api({ connection: async () => ({ mode: 'none', detail: 'USB 를 열 수 없음' }), listDevices: async () => [] })} onDeviceChange={() => {}} onAppChange={() => {}} />);
    expect(await screen.findByText(/^기기 연결 없음/)).toBeTruthy(); // 불러온 뒤에 나타난다(툴바 자체는 먼저 그려진다)
    expect(await screen.findByText(/USB 를 열 수 없음/)).toBeTruthy();
  });
});
