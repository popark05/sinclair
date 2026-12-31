// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ScreenGraph } from '@sinclair/protocol';
import { ScreenGraphView, type ScreenGraphViewProps } from '../src/index.ts';
import { oldGraph, shopGraph } from './graph.ts';

afterEach(() => { cleanup(); vi.useRealTimers(); });
// jsdom 의 포인터 이벤트에는 좌표가 실리지 않는다
window.PointerEvent = class extends MouseEvent {} as unknown as typeof PointerEvent;
const G = shopGraph(), OLD = oldGraph();
const titled = (t: string) => G.screens.find((s) => s.title === t)!;
function Host({ initial, spy, ...props }: Partial<ScreenGraphViewProps> & { initial?: string; spy?: (id: string | undefined) => void }) {
  const [selected, setSelected] = useState<string | undefined>(initial);
  return <ScreenGraphView graph={G} imageUrl={(s) => `/shots/${s.id}`} {...props} selected={selected} onSelect={(id) => { spy?.(id); setSelected(id); }} />;
}
const card = (title: string) => screen.getByRole('button', { name: new RegExp(`^${titled(title).id} `) });
const paths = () => [...document.querySelectorAll('.sg-line')];
const panel = () => screen.getByRole('complementary');

describe('화면 그래프', () => {
  it('화면마다 카드 하나, 이동마다 선 하나. 뒤로 가기는 켰을 때만', () => {
    render(<Host />);
    expect(document.querySelectorAll('button.sg-card')).toHaveLength(OLD.nodes.filter((n) => n.id !== 'external').length);
    expect(paths()).toHaveLength(OLD.edges.filter((e) => e.action.type !== 'back').length);
    fireEvent.click(screen.getByRole('checkbox', { name: /뒤로 가기/ }));
    expect(paths()).toHaveLength(OLD.edges.length);
    expect(screen.getByRole('toolbar').textContent).toContain(`화면 10개 · 이동 ${OLD.edges.length}개`);
    expect(document.querySelectorAll('.sg-outside')).toHaveLength(OLD.nodes.some((n) => n.id === 'external') ? 1 : 0);
  });

  it('표시: 결과·변경 영향·재검증을 색만이 아니라 글로도', () => {
    const id = titled('주문 내역').id;
    render(<Host marks={{ [id]: { result: { state: 'failed', label: '실패' }, impact: { level: 'high', reasons: ['a'] }, compare: { label: '달라짐', tone: 'warn' } } }} />);
    const c = card('주문 내역');
    expect(c.getAttribute('aria-label')).toMatch(/주문 내역, 테스트 실패, 변경 영향 높음, 달라짐/);
    for (const t of ['실패', '변경 영향 높음', '달라짐']) expect(within(c).getByText(t)).toBeTruthy();
    expect(c.className).toMatch(/sg-result-failed/);
    expect(document.querySelectorAll('.sg-result-failed')).toHaveLength(1);
  });

  it('만난 오류: 카드와 목록, 상세에 화면·버튼·사유를 보이고, 누르면 그 화면으로 간다', async () => {
    const from = titled('내 정보'), to = titled('주문 내역'), action = G.moves.find((m) => m.from === from.id && m.to === to.id)!.action;
    const graph: ScreenGraph = { ...G, problems: [
      { kind: 'crash', by: 'record', from: from.id, action, summary: 'java.lang.IllegalStateException: 빈 목록', log: 'logs/p1.txt', count: 2 },
      { kind: 'error-screen', by: 'words', from: from.id, action, screen: to.id, summary: '문제가 발생했습니다', count: 1 },
      { kind: 'crash', by: 'record', summary: '뒤늦게 찾은 크래시', count: 1 },
      { kind: 'log-error', by: 'log', screen: G.root, summary: 'HTTP 500 https://shop.example.com/orders', log: 'logs/p4.txt', count: 1 },
    ] };
    render(<Host graph={graph} loadLog={async (n) => `기록 ${n}`} />);
    expect(card('내 정보').getAttribute('aria-label')).toMatch(/앱이 죽음 외 1/);
    expect(card('주문 내역').getAttribute('aria-label')).toMatch(/오류 화면/);
    expect(document.querySelectorAll('.sg-broken')).toHaveLength(1);
    expect(document.querySelectorAll('.sg-doubt')).toHaveLength(2); // 짐작뿐인 화면은 달리 보인다
    fireEvent.click(screen.getByRole('button', { name: '오류 2개 · 오류로 짐작 2개' }));
    const list = screen.getByRole('list', { name: '탐색하며 만난 오류' });
    expect(within(list).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['앱이 죽음 내 정보 → 주문 내역 java.lang.IllegalStateException: 빈 목록', '오류 화면 (짐작) 내 정보 → 주문 내역 문제가 발생했습니다', '앱이 죽음 어느 버튼에서 났는지 몰라요 뒤늦게 찾은 크래시', '로그에 오류 (짐작) 앱을 켰을 때 HTTP 500 https://shop.example.com/orders']);
    fireEvent.click(within(list).getAllByRole('button')[0]!);
    const met = within(panel()).getByRole('region', { name: '만난 오류' });
    expect(within(met).getAllByRole('listitem')).toHaveLength(2);
    expect(met.textContent).toMatch(/2번.*빈 목록.*문제가 발생했습니다 화면에 적힌 글로 짐작/);
    const record = met.querySelector('details')!;
    record.open = true;
    fireEvent(record, new Event('toggle'));
    await waitFor(() => expect(record.textContent).toBe('그때의 기록기록 0'));
    fireEvent.mouseEnter(within(met).getAllByRole('listitem')[0]!);
    expect(screen.getByTestId('sg-target')).toBeTruthy();
  });

  it('오류를 적기 전의 그래프에는 오류 단추가 없다. 갈 수 없던 화면은 그렇게 말한다', () => {
    const s = titled('내 정보'), graph: ScreenGraph = { ...G, screens: G.screens.map((x) => (x.id === s.id ? { ...x, tried: [], outOfReach: true } : x)) };
    render(<Host graph={graph} initial={s.id} />);
    expect(screen.queryByRole('button', { name: /^오류/ })).toBeNull();
    expect(card('내 정보').getAttribute('aria-label')).toMatch(/미시도 \d+, 지금은 할 수 없음/);
    expect(within(panel()).getByRole('region', { name: '아직 해 보지 않은 조작' }).textContent).toMatch(/갈 길이 없거나 버튼이 보이지 않아/);
  });

  it('카드를 누르면 상세가 열리고, 그 화면에 닿는 이동만 강조된다', () => {
    render(<Host />);
    const s = titled('내 정보');
    fireEvent.click(card('내 정보'));
    expect(card('내 정보').getAttribute('aria-pressed')).toBe('true');
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe('내 정보');
    const on = [...document.querySelectorAll('.sg-line-on')].map((p) => p.getAttribute('data-move')!);
    expect(on).toHaveLength(OLD.edges.filter((e) => e.source === s.id || e.target === s.id).length);
    expect(on.every((m) => m.split('>').includes(s.id))).toBe(true);
    const out = within(panel()).getByRole('region', { name: '이 화면에서 나가는 이동' });
    expect(within(out).getAllByRole('listitem')).toHaveLength(OLD.edges.filter((e) => e.source === s.id).length);
    expect(within(panel()).getByRole('region', { name: '이 화면으로 들어오는 이동' }).textContent).toMatch(/← /);
  });

  it('이동의 대상을 그림 위에 두르고, 누르면 그 화면으로 가며 초점이 제목으로 옮겨 간다', () => {
    render(<Host initial={titled('내 정보').id} />);
    const out = within(panel()).getByRole('region', { name: '이 화면에서 나가는 이동' });
    const go = within(out).getByRole('button', { name: /주문 내역 → 주문 내역/ });
    expect(screen.queryByTestId('sg-target')).toBeNull();
    fireEvent.focus(go);
    const target = screen.getByTestId('sg-target');
    expect(Number.parseFloat(target.style.top)).toBeGreaterThan(0);
    fireEvent.blur(go);
    expect(screen.queryByTestId('sg-target')).toBeNull();
    fireEvent.click(go);
    const heading = within(panel()).getByRole('heading', { level: 2 });
    expect([heading.textContent, document.activeElement]).toEqual(['주문 내역', heading]);
  });

  it('Escape 와 닫기는 상세를 닫고 카드로 초점을 돌려준다. 빈 곳을 눌러도 닫힌다', () => {
    const spy = vi.fn();
    render(<Host initial={titled('내 정보').id} spy={spy} />);
    fireEvent.keyDown(panel(), { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(card('내 정보'));
    fireEvent.click(card('내 정보'));
    fireEvent.click(screen.getByRole('button', { name: '상세 닫기' }));
    fireEvent.click(card('내 정보'));
    fireEvent.click(document.querySelector('.sg-viewport')!);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([undefined, titled('내 정보').id, undefined, titled('내 정보').id, undefined]);
  });

  it('상세를 열면 가려지던 카드까지 모두 보이게 줄고, 닫으면 돌아온다. 그 사이 지도를 옮겼으면 그대로', () => {
    // jsdom 은 배치를 하지 않는다: 지도는 1000x800, 상세가 열리면 지도 몫만 660
    const size = (el: Element, w: number) => (el.classList.contains('sg-viewport') && document.querySelector('.sg-panel') ? 660 : w);
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return size(this, 1000); }), height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(800);
    try {
      render(<Host />);
      const world = () => (document.querySelector('.sg-world') as HTMLElement).style.transform;
      const rightmost = () => { const [, x, k] = /translate\((.+?)px.*scale\((.+)\)/.exec(world())!.map(Number); return Math.max(...[...document.querySelectorAll<HTMLElement>('.sg-card')].map((c) => x! + (Number(/translate\((.+?)px/.exec(c.style.transform)![1]) + 180) * k!)); };
      const all = world();
      expect(rightmost()).toBeGreaterThan(660);
      fireEvent.click(card('내 정보'));
      expect(rightmost()).toBeLessThanOrEqual(660);
      const small = world();
      fireEvent.click(card('주문 내역')); // 상세를 연 채 다른 카드를 눌러도 지도는 움직이지 않는다
      expect(world()).toBe(small);
      fireEvent.keyDown(panel(), { key: 'Escape' });
      expect(world()).toBe(all);
      fireEvent.click(card('내 정보'));
      fireEvent.keyDown(document.querySelector('.sg-viewport')!, { key: 'ArrowUp' });
      const moved = world();
      fireEvent.keyDown(panel(), { key: 'Escape' });
      expect(world()).toBe(moved);
    } finally { width.mockRestore(); height.mockRestore(); }
  });

  it('카드를 끌면 자리와 선이 따라 움직이고, 끌기는 누른 것이 아니다', () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    render(<Host spy={spy} />);
    const viewport = document.querySelector('.sg-viewport')!, c = card('내 정보');
    const world = () => (document.querySelector('.sg-world') as HTMLElement).style.transform;
    const [was, line] = [c.style.transform, paths().map((p) => p.getAttribute('d')).join()];
    fireEvent.pointerDown(c, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(viewport, { buttons: 1, clientX: 30, clientY: 10 });
    fireEvent.pointerUp(viewport); fireEvent.click(viewport);
    expect(c.style.transform).not.toBe(was);
    expect(paths().map((p) => p.getAttribute('d')).join()).not.toBe(line);
    expect(spy).not.toHaveBeenCalled();
    act(() => { vi.runAllTimers(); });
    const before = world();
    fireEvent.pointerDown(viewport, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(viewport, { buttons: 1, clientX: 50, clientY: 0 });
    fireEvent.pointerUp(viewport); fireEvent.click(viewport);
    expect(world()).not.toBe(before);
    act(() => { vi.runAllTimers(); });
    fireEvent.click(c); // 끌고 난 뒤의 누르기는 다시 고르기다
    expect(spy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '자동 정렬' }));
    expect(c.style.transform).toBe(was);
  });

  it('키보드: 화살표로 옮기고 +·- 로 확대하고, 카드에서 Shift 와 화살표는 카드를 옮긴다', () => {
    render(<Host />);
    const world = document.querySelector('.sg-world') as HTMLElement, viewport = document.querySelector('.sg-viewport')!, c = card('내 정보');
    const seen = [world.style.transform];
    for (const key of ['ArrowRight', '+', '-', '0']) { fireEvent.keyDown(viewport, { key }); expect(world.style.transform, key).not.toBe(seen.at(-1)); seen.push(world.style.transform); }
    const [was, view] = [c.style.transform, world.style.transform];
    fireEvent.keyDown(c, { key: 'ArrowDown', shiftKey: true });
    expect(c.style.transform).not.toBe(was);
    expect(world.style.transform).toBe(view);
  });

  it('상세: 결과 링크, 변경 영향의 까닭과 길, 기록·지금 그림 바꾸기', () => {
    const id = titled('주문 내역').id;
    render(<Host initial={id} renderLink={(href, children) => <a href={`/app${href}`}>{children}</a>} marks={{ [id]: {
      result: { state: 'failed', label: '실패', detail: '빌드 7', href: '/case/1' }, impact: { level: 'medium', reasons: ['OrdersScreen.kt: 최근 주문이 없어요'], route: '내 정보 > 주문 내역' },
      compare: { label: '문구 달라짐', tone: 'warn', differences: [{ name: '없어진 문구', items: ['최근 주문이 없어요'] }, { name: '새로 보이는 문구', items: [] }], now: '/now/1' } } }} />);
    expect(within(panel()).getByRole('link', { name: '결과 보기' }).getAttribute('href')).toBe('/app/case/1');
    expect(within(panel()).getByRole('region', { name: '변경 영향 중간' }).textContent).toMatch(/내 정보 > 주문 내역.*OrdersScreen\.kt/);
    expect(within(panel()).getByRole('region', { name: '재검증' }).textContent).toMatch(/없어진 문구 최근 주문이 없어요/);
    expect(panel().textContent).not.toContain('새로 보이는 문구');
    const img = () => within(panel()).getByRole('img').getAttribute('src');
    expect(img()).toBe('/now/1');
    fireEvent.click(within(panel()).getByRole('button', { name: '기록' }));
    expect(img()).toBe(`/shots/${id}`);
  });

  it('앱에서 온 글자는 글자로만 그리고, 그림이 없으면 자리만 둔다', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const g: ScreenGraph = { schema: 'sg-1', app: { platform: 'web' }, root: 's1', steps: 0, moves: [{ from: 's1', to: 'outside', action: 'a', count: 1 }], history: [], screens: [{ id: 's1', title: evil, depth: 0, visits: 1, size: { width: 10, height: 10 }, fingerprints: [], elements: [], actions: [{ id: 'a', tool: 'tap', label: evil }], tried: [] }] };
    render(<Host graph={g} imageUrl={() => undefined} initial="s1" />);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('그림 없음')).toBeTruthy();
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe(evil);
    expect(screen.getByText('앱 밖')).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: /앱 밖/ })).toBeNull(); // 갈 화면이 없다
  });
});
