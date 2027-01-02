// @vitest-environment jsdom
// 고른 요소와 기기 화면의 선택 상자: 고른 그 화면에서만 산다. 화면이 바뀌거나 다른 일이 기기를 쓰기 시작하면 Inspector 의 선택과 상자가 함께 사라진다.
import './jsdom-polyfills.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SemanticNode } from '@sinclair/protocol';
import { DevicePanel } from '../src/renderer/src/DevicePanel.tsx';
import { stillThere } from '../src/renderer/src/usePick.ts';
import { Workspace } from '../src/renderer/src/Workspace.tsx';
import type { StudioApi, StudioEvent, StudioSnapshot, TraceLoad } from '../src/shared/studio-ipc.ts';

vi.mock('../src/renderer/src/CodeEditor.tsx', () => ({ CodeEditor: () => null }));

// jsdom 은 레이아웃이 없다: 기기 화면을 270×600(기기 1080×2400 의 1/4)에 그린 것으로 본다. PointerEvent 는 clientX 를 싣지 않아 마우스 이벤트로 채운다
class TestPointerEvent extends MouseEvent { constructor(type: string, init?: PointerEventInit) { super(type, init); } }
(window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = TestPointerEvent;
const rectOf = Element.prototype.getBoundingClientRect;
beforeAll(() => {
  document.hasFocus = () => true; // 화면을 0.5초마다 받게
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 1080 });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', { configurable: true, get: () => 2400 });
  Element.prototype.getBoundingClientRect = function () { return this.getAttribute('role') === 'img' || this.tagName === 'IMG' ? { left: 0, top: 0, width: 270, height: 600, right: 270, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } : rectOf.call(this); };
});
afterAll(() => { Element.prototype.getBoundingClientRect = rectOf; delete (HTMLImageElement.prototype as { naturalWidth?: number }).naturalWidth; delete (HTMLImageElement.prototype as { naturalHeight?: number }).naturalHeight; });
afterEach(cleanup);

const at = (y: number, height = 200): { rect: NonNullable<SemanticNode['rect']> } => ({ rect: { x: 0, y, width: 1080, height } });
const page = (children: SemanticNode[], more: Partial<StudioSnapshot> = {}): StudioSnapshot => ({ png: 'iVBORw0KGgo=', capturedAt: 'x', root: { ref: '@e0', role: 'root', ...at(0, 2400), children }, ...more });
const button = (ref: string, name: string, y: number): SemanticNode => ({ ref, role: 'button', name, ...at(y) });
const text = (ref: string, t: string, y: number): SemanticNode => ({ ref, role: 'text', text: t, ...at(y) });
const cart = (left = '3분 남음'): StudioSnapshot => page([text('@e1', '장바구니', 0), text('@e2', left, 300), button('@e3', '결제하기', 1200), button('@e4', '계속 쇼핑', 1600)]);
const home = (): StudioSnapshot => page([text('@e1', '오늘의 상품', 0), button('@e2', '검색', 300), button('@e3', '사과', 1200), button('@e4', '배', 1600)]);

describe('stillThere: 고른 요소가 그 화면에 그대로 있는가', () => {
  it('화면이 그대로면 그 요소. 글자 속 숫자만 달라진 것은 같은 화면이다', () => {
    expect(stillThere(cart(), '@e3', cart('2분 남음'))).toBe('@e3');
  });
  it('다른 화면이면 없다: 같은 번호의 다른 요소든, 이름까지 같은 요소든', () => {
    expect(stillThere(cart(), '@e3', home())).toBeUndefined();
    const other = page([text('@e1', '주문 확인', 0), text('@e2', '받는 곳', 300), button('@e3', '결제하기', 1200), button('@e4', '주소 바꾸기', 1600)]);
    expect(stillThere(cart(), '@e3', other)).toBeUndefined();
  });
  it('같은 화면에서 그 요소만 다른 것이 됐거나 없어졌으면 없다', () => {
    const many = (name: string): StudioSnapshot => page([...Array.from({ length: 12 }, (_, i) => text(`@e${i + 1}`, `항목 ${'가나다라마바사아자차카타'[i]}`, i * 100)), button('@e13', name, 1600)]);
    expect(stillThere(many('팔로우'), '@e13', many('팔로우'))).toBe('@e13');
    expect(stillThere(many('팔로우'), '@e13', many('삭제'))).toBeUndefined();
  });
  it('주소가 바뀌면 생김새가 같아도 다른 화면(웹)', () => {
    const web = (location: string): StudioSnapshot => ({ ...cart(), location });
    expect(stillThere(web('https://shop.example.com/a'), '@e3', web('https://shop.example.com/a'))).toBe('@e3');
    expect(stillThere(web('https://shop.example.com/a'), '@e3', web('https://shop.example.com/b'))).toBeUndefined();
  });
  it('iPhone 의 키보드가 떠 번호가 밀려도 같은 화면이다: 칸을 누르면 키보드부터 뜬다', () => {
    const field = (ref: string): SemanticNode => ({ ref, role: 'textbox', name: '아이디', ...at(300) });
    const before = page([text('@e1', '로그인', 0), field('@e2'), button('@e3', '들어가기', 1200)]);
    const keys = [...'qwertyuiopasdfghjklzxcvbnm'].map((k, i) => button(`@k${i}`, k, 1800));
    const after = page([{ ref: '@e1', role: 'group', ...at(0, 2400) }, text('@e2', '로그인', 0), field('@e3'), button('@e4', '들어가기', 1200), { ref: '@e5', role: 'group', ...at(1700, 700), children: [...keys, button('@e40', 'shift', 2000), button('@e41', '다음 키보드', 2100), button('@e42', 'return', 2100)] }]);
    expect(stillThere(before, '@e2', after)).toBe('@e3');
  });
});

describe('기기 화면의 선택 상자', () => {
  const trace: TraceLoad = { handle: 'h', problems: [], attempts: [{ attemptId: 'a', trace: { schema: 1, runId: 'r', attemptId: 'a', testId: '결제', attemptNo: 1, startedAt: '2026-12-30T00:00:00.000Z', result: 'failed', steps: [{ index: 0, kind: 'locator', instruction: '트리 있음', durationMs: 1, modelCalls: 0, tree: '000.tree.json' }] } }] };
  function studio() {
    const now = { snapshot: cart(), inUse: false }, taps: string[] = [], buttons: string[] = [], listeners = new Set<(e: StudioEvent) => void>();
    const device = (id: string, model: string) => ({ id, platform: 'android' as const, model, osVersion: '16', state: 'device' as const, inUse: now.inUse });
    render(<Workspace api={{
      getWorkerStatus: async () => ({ state: 'ready' }), onWorkerStatus: () => () => {}, connection: async () => ({ mode: 'own', detail: '직접' }), foregroundApp: async () => null, agentStatus: async () => ({ ready: false, reason: '키 없음' }),
      onEvent: (cb: (e: StudioEvent) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
      listDevices: async () => [device('DEVICE0001', '예시폰'), device('DEVICE0002', '다른폰')], snapshot: async () => structuredClone(now.snapshot),
      tap: async (_d: string, x: number, y: number) => { taps.push(`${x},${y}`); },
      button: async (_d: string, name: string) => { buttons.push(name); },
      tests: { list: async () => ({ dir: '/tests', files: ['a.sinclair.ts'] }), read: async () => '' },
      testRun: { list: async () => [{ name: '담기' }], start: async () => ({ runId: 'run1' }), stop: async () => {}, resume: async () => {} },
      trace: { load: async () => trace, openDir: async () => trace, file: async () => ({ kind: 'tree', root: cart().root }) },
      graphs: { list: async () => [], load: async () => { throw new Error('아직 없음'); }, explore: async () => ({ exploreId: 'e1' }), stop: async () => {} },
    } as unknown as StudioApi} />);
    return { now, taps, buttons, emit: (e: StudioEvent) => act(async () => { for (const l of listeners) l(e); }) };
  }
  const box = () => screen.queryByLabelText('선택한 노드 영역');
  const inspector = () => screen.getByRole('region', { name: 'Inspector' });
  const tab = (name: string) => act(async () => { fireEvent.click(screen.getAllByText(name)[0]!); });
  const tapAt = async (x: number, y: number): Promise<void> => {
    const img = await screen.findByRole('img', { name: /^기기 화면/ });
    await act(async () => { fireEvent.pointerDown(img, { clientX: x, clientY: y }); fireEvent.pointerUp(img, { clientX: x, clientY: y }); });
  };
  const pickInTree = async (label: string): Promise<void> => { fireEvent.click(await within(inspector()).findByText(label)); await waitFor(() => expect(box()).toBeTruthy()); };
  const nothingPicked = (): Promise<void> => waitFor(() => { expect(box()).toBeNull(); expect(screen.queryByText('고른 요소')).toBeNull(); });
  /** 화면을 두 번 더 받을 동안 */
  const aWhile = () => act(async () => { await new Promise((r) => setTimeout(r, 1_200)); });

  it('요소를 보는 곳이 없는 탭에서 기기를 누르면 누르기만 한다', async () => {
    const { taps } = studio();
    await tapAt(100, 320);
    expect(taps).toEqual(['400,1280']);
    expect(box()).toBeNull();
    await tab('테스트');
    expect(screen.queryByText('고른 요소')).toBeNull();
    expect(box()).toBeNull();
  });

  it('테스트 탭에서는 누르면서 고르고, 화면이 그대로면 남는다. 화면이 바뀌면 상자와 Inspector 의 선택이 함께 사라지고, 돌아와도 되살아나지 않는다', async () => {
    const { now } = studio();
    await tab('테스트');
    await within(inspector()).findByText('button "결제하기"');
    await tapAt(100, 320);
    expect(box()!.style.top).toBe('300px');
    expect(within(inspector()).getByText('고른 요소')).toBeTruthy();
    now.snapshot = cart('2분 남음');
    await within(inspector()).findByText('text "2분 남음"');
    expect(box()).toBeTruthy();
    now.snapshot = home();
    await within(inspector()).findByText('button "사과"');
    await nothingPicked();
    now.snapshot = cart();
    await within(inspector()).findByText('button "결제하기"');
    await nothingPicked();
  });

  it('뒤로나 홈을 누르면 새 트리를 기다리지 않고 바로 사라진다: 실시간 그림은 벌써 앞 화면인데 상자가 1초쯤 남았다', async () => {
    const { buttons } = studio(); // 기기의 트리는 아직 그 화면 그대로다
    await tab('테스트');
    for (const name of ['뒤로', '홈']) {
      await pickInTree('button "결제하기"');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
      expect(box()).toBeNull();
      expect(screen.queryByText('고른 요소')).toBeNull();
    }
    expect(buttons).toEqual(['back', 'home']);
  });

  it('트리에서 고른 요소는 화면이 그대로인 동안 탭을 옮겨도 남는다', async () => {
    studio();
    await tab('테스트');
    await pickInTree('button "결제하기"');
    await tab('화면 흐름');
    await aWhile();
    expect(box()).toBeTruthy();
  });

  it('테스트가 기기를 쓰기 시작하면 사라진다. 실패에서 멈춘 동안은 고를 수 있고, 다시 돌면 사라진다', async () => {
    const { emit } = studio();
    await tab('테스트');
    await pickInTree('button "결제하기"');
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /a\.sinclair\.ts|^a/ })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: '모두 실행' })); });
    await nothingPicked();
    await tapAt(100, 320); // 도는 중에 누른 것은 고르지 않는다
    expect(box()).toBeNull();
    await emit({ kind: 'test-run', runId: 'run1', payload: { type: 'paused', reason: 'failure', at: { testId: '담기', attemptNo: 1 } } });
    await pickInTree('button "결제하기"');
    await emit({ kind: 'test-run', runId: 'run1', payload: { type: 'resumed' } });
    await nothingPicked();
  });

  it('탐색이 기기를 쓰기 시작하면 사라진다', async () => {
    studio();
    await tab('테스트');
    await pickInTree('button "결제하기"');
    await tab('화면 흐름');
    fireEvent.change(screen.getByRole('textbox', { name: '앱 id' }), { target: { value: 'com.example.shop' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '탐색 시작' })); });
    await waitFor(() => expect(box()).toBeNull());
  });

  it('데몬의 실행이 기기를 쓰기 시작하면 사라진다', async () => {
    const { now } = studio();
    await tab('테스트');
    await pickInTree('button "결제하기"');
    now.inUse = true;
    await waitFor(() => expect(screen.getAllByText(/다른 테스트 실행이 이 기기를 쓰고 있어요/).length).toBeTruthy(), { timeout: 3_000 });
    await nothingPicked();
  });

  it('다른 기기를 고르면 생김새가 같은 화면이라도 사라진다', async () => {
    studio();
    await tab('테스트');
    await pickInTree('button "결제하기"');
    await act(async () => { fireEvent.click(screen.getByRole('combobox', { name: '기기' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /다른폰/ })); });
    await screen.findByRole('img', { name: /^기기 화면 다른폰/ });
    await nothingPicked();
  });

  it('트레이스의 지난 트리에서 고른 것은 지금 기기 화면에 그리지 않는다', async () => {
    studio();
    await tab('트레이스');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '트레이스 폴더 열기' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /트리 있음/ })); });
    fireEvent.click(await within(inspector()).findByText('button "결제하기"'));
    expect(within(inspector()).getByText('고른 요소')).toBeTruthy();
    expect(box()).toBeNull();
    await tab('테스트');
    await nothingPicked();
  });

  it("세션의 '지금 화면 확인하기' 를 펼친 동안은 기기를 눌러 확인할 요소를 고른다", async () => {
    studio();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: '새 세션' })); });
    await tapAt(100, 320);
    expect(box()).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '지금 화면 확인하기' })); });
    await tapAt(100, 320);
    expect(box()).toBeTruthy();
    expect((await screen.findByRole('region', { name: '요소 확인' })).textContent).toMatch(/getByRole\('button', \{ name: '결제하기'/);
  });
});

describe('실시간 화면', () => {
  it('다른 일이 기기를 쓰는 동안 트리는 지난 화면의 것이라, 움직이는 그림 위에는 상자를 그리지 않는다', async () => {
    let feed: { onConfig: (c: object) => void } | undefined;
    const api = { liveUrl: async () => 'http://127.0.0.1:1/live/D1?token=t' } as unknown as StudioApi;
    const player = (o: { onConfig: (c: object) => void }) => { feed = o; return { stop: vi.fn(), done: new Promise<void>(() => {}) }; };
    const panel = (more: object) => <DevicePanel api={api} deviceId="D1" snapshot={cart()} selectedRef="@e3" livePlayer={player as never} {...more} />;
    const view = render(panel({}));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { feed!.onConfig({ codec: 'h264', width: 540, height: 1200, deviceWidth: 1080, deviceHeight: 2400 }); });
    expect(screen.queryByLabelText('선택한 노드 영역')).toBeTruthy();
    for (const busy of [{ usedBy: 'tests' }, { inUse: true }]) { view.rerender(panel(busy)); expect(screen.queryByLabelText('선택한 노드 영역')).toBeNull(); }
    view.rerender(panel({}));
    expect(screen.queryByLabelText('선택한 노드 영역')).toBeTruthy();
  });
});
