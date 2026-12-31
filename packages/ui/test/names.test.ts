// 보이는 이름과 남은 버튼 나누기: 기록의 제목이 화면을 말해 주지 않을 때, 같은 이름이 겹칠 때, 여러 화면에 똑같이 있는 버튼.
import { describe, expect, it } from 'vitest';
import type { GraphAction, GraphElement, GraphScreen, ScreenGraph } from '@sinclair/protocol';
import { leftOn, saysNothing, shownNames } from '../src/index.ts';
import { mostLeft } from '../src/screen-graph/left.ts';
import { actionLabel } from '../src/screen-graph/model.ts';
import { shopGraph } from './graph.ts';

const base = shopGraph();
const tap = (label: string): GraphAction => ({ id: `tap:${label}`, tool: 'tap', label, element: label });
const back: GraphAction = { id: 'back', tool: 'back', label: '뒤로' };
const text = (t: string, y: number, role = 'text'): GraphElement => ({ key: `${t}${y}`, role, text: t, rect: { x: 10, y, width: 200, height: 30 } });
const screen = (id: string, title: string, over: Partial<GraphScreen> = {}): GraphScreen => ({ ...base.screens[0]!, id, title, titles: [title], size: { width: 400, height: 800 }, elements: [], actions: [], tried: [], ...over });
/** 첫 화면에서 그 이름의 버튼으로 연 화면들 */
const graphOf = (root: GraphScreen, ...rest: Array<[from: string, button: string, s: GraphScreen]>): ScreenGraph => {
  const screens = [root, ...rest.map((r) => r[2])];
  for (const [from, button] of rest) { const s = screens.find((x) => x.id === from)!; if (!s.actions.some((a) => a.label === button)) s.actions = [...s.actions, tap(button)]; s.tried = [...s.tried, `tap:${button}`]; }
  return { ...base, root: root.id, screens, problems: [], moves: rest.map(([from, button, s]) => ({ from, to: s.id, action: `tap:${button}`, count: 1 })), history: [{ launch: true, reset: true, arrived: root.id }, ...rest.map(([from, button, s]) => ({ from, action: `tap:${button}`, arrived: s.id }))] };
};
const names = (g: ScreenGraph): string[] => [...shownNames(g).values()].map((n) => `${n.name}${n.from ? ` | ${n.from}` : ''}`);

describe('보이는 이름', () => {
  it('화면을 말해 주지 않는 글자: 건너뛰기 링크, 그림 파일 이름, 기호, 저작권 표시', () => {
    expect(['본문 바로가기', '주메뉴 바로가기', 'Go to content', 'Skip to main content', 'Saltar al contenido', 'main-logo-dark', 'brand-logo', 'hero_01', 'banner.png', '≡', '…', '', '© 2026 예시'].filter((t) => !saysNothing(t))).toEqual([]);
    expect(['장바구니', 'Wi-Fi', 'Sign-in', 'e-book', '404', 'Go to checkout', '메뉴', 'Check-in', 'Node.js'].filter(saysNothing)).toEqual([]);
  });

  it('화면에 적힌 머리글, 위쪽 글자, 눌러서 온 버튼 차례로 고른다. 기록의 제목은 바꾸지 않는다', () => {
    const skip = '본문 바로가기';
    const g = graphOf(screen('s1', '홈'),
      ['s1', '텐트', screen('s2', skip, { elements: [text(skip, 0), text('새 소식', 40), text('큰 텐트', 300, 'heading')] })],
      ['s1', '의자', screen('s3', skip, { elements: [text(skip, 0), text('접는 의자', 60)] })],
      ['s1', '침낭', screen('s4', skip, { elements: [text(skip, 0), text('아래쪽 안내', 700)] })],
      ['s1', '화로', screen('s5', 'main-logo-dark')],
      ['s1', '타프', screen('s6', skip, { titles: [skip, '그늘막', '사각 타프'] })]);
    expect(names(g)).toEqual(['홈', '큰 텐트', '접는 의자', '침낭', '화로', '그늘막 외 1개']);
    expect(g.screens.map((s) => s.title)).toEqual(['홈', skip, skip, skip, 'main-logo-dark', skip]);
  });

  it('여러 화면에 적힌 상표나 버튼의 이름은 제목이 아니다. 온 길도 모르면 기록의 제목을 그대로 둔다', () => {
    const page = (id: string) => screen(id, '≡', { elements: [text('예시 상점', 10), text('담기', 20)], actions: [tap('담기')] });
    expect(names(graphOf(screen('s1', '홈'), ['s1', '가', page('s2')], ['s1', '나', page('s3')], ['s1', '다', page('s4')]))).toEqual(['홈', '가', '나', '다']);
    const lost = graphOf(screen('s1', '홈'), ['s1', '가', screen('s2', '≡')]);
    expect(names({ ...lost, history: [], moves: [] })).toEqual(['홈', '≡']);
  });

  it('이름이 겹치면 누른 버튼을, 버튼도 같은 이름이면 앞 화면을 붙인다', () => {
    const g = graphOf(screen('s1', '홈'), ['s1', '내 정보', screen('s2', '내 정보')], ['s2', '로그인', screen('s3', '로그인')], ['s3', '다른 계정', screen('s4', '로그인')]);
    expect(names(g)).toEqual(['홈', '내 정보', '로그인 | 내 정보에서', '로그인 | ‘다른 계정’에서']);
  });

  it('스크롤의 이름: 말이 두 번 나오지 않고, 이름 없는 영역은 화면 밀기', () => {
    const scroll = (label: string): string => actionLabel({ id: 'x', tool: 'scroll', label });
    expect([scroll('스크롤: 상품 목록'), scroll('scroll 상품 목록'), scroll('스크롤: webview'), scroll('스크롤: 페이지')]).toEqual(['스크롤: 상품 목록', '스크롤: 상품 목록', '화면 밀기', '화면 밀기']);
  });
});

describe('남은 버튼', () => {
  const many = (n: number, of: string): GraphAction[] => Array.from({ length: n }, (_, i) => tap(`${of} ${i}`));
  it('한 번이라도 눌러 본, 여러 화면에 똑같이 있는 버튼과 뒤로는 따로 센다', () => {
    const page = (id: string) => screen(id, id, { actions: [tap('메뉴'), tap(`${id} 담기`), back] });
    const g = graphOf(page('s1'), ['s1', 's1 담기', page('s2')], ['s1', '메뉴', page('s3')]);
    expect(g.screens.map((s) => { const l = leftOn(g, s.id); return [l.own.map((a) => a.label), l.shared.map((a) => a.label)]; })).toEqual([[[], ['뒤로']], [['s2 담기'], ['메뉴', '뒤로']], [['s3 담기'], ['메뉴', '뒤로']]]);
  });

  it('어디서도 안 눌러 본 공통 버튼은 처음 나온 화면에 남긴다', () => {
    const page = (id: string) => screen(id, id, { actions: [tap('검색')] });
    const g = graphOf(page('s1'), ['s1', '가', page('s2')], ['s1', '나', page('s3')]);
    expect(g.screens.map((s) => leftOn(g, s.id).own.length)).toEqual([1, 0, 0]);
  });

  it('가장 많이 남은 다섯 곳만 고르고, 넷이 안 되거나 지금 누를 수 없는 화면은 뺀다', () => {
    const g = graphOf(screen('s1', '홈'), ...[9, 8, 7, 6, 5, 4, 3].map((n, i): [string, string, GraphScreen] => ['s1', `가${i}`, screen(`s${i + 2}`, `화면 ${i}`, { actions: many(n, `화면 ${i}`), ...(i === 1 ? { outOfReach: true as const } : {}) })]));
    expect([...mostLeft(g)]).toEqual(['s2', 's4', 's5', 's6', 's7']);
  });
});
