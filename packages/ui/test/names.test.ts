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

  it('역할 이름, 진행률, 켜고 끄는 상태는 이름이 아니다. 화면 번호는 떼고 보인다', () => {
    expect(['button', 'Image', '버튼', '45%', '3 / 10', '72°F', '12:30', 'OFF', '불러오는 중…', 'loading...'].filter((t) => !saysNothing(t))).toEqual([]);
    expect(['Button styles', '이미지 검색', '100% 환불', '24시간 상담', '3/4 분기 소식', 'On sale', '2026'].filter(saysNothing)).toEqual([]);
    const g = graphOf(screen('s1', '홈'), ['s1', '가', screen('s2', 'ACC_010 내 정보')], ['s1', '나', screen('s3', '[M-12] 예약')], ['s1', '다', screen('s4', 'USB-C 충전기')], ['s1', '라', screen('s5', 'A_1')], ['s1', '마', screen('s6', '[공지] 휴무 안내')]);
    expect(names(g)).toEqual(['홈', '내 정보', '예약', 'USB-C 충전기', '라', '[공지] 휴무 안내']);
  });

  it('뜻은 있어도 이 화면의 제목이 아니면 머리글이나 누른 버튼을 쓴다: 상표와 다른 탭, 버튼과 입력칸의 글, 읽을 글, 사이트 이름, 주소의 토막', () => {
    const bar = [text('예시 상점', 10), text('찜', 20)], box = (e: GraphElement, does: 'tap' | 'type'): GraphElement => ({ ...e, key: `${e.key}-box`, role: 'button', text: '', name: '', does: [does] });
    const g = graphOf(screen('s1', '예시 상점', { elements: bar }),
      ['s1', '주문', screen('s2', '예시 상점', { titles: ['예시 상점'], elements: [] , location: '/a' })],
      ['s1', '지도', screen('s3', '찜', { elements: bar })], ['s1', '장바구니', screen('s4', '장바구니', { elements: bar })], ['s1', '알림', screen('s5', '알림', { elements: [...bar, text('알림', 60)] })], ['s1', '쿠폰', screen('s6', '쿠폰', { elements: bar })],
      ['s1', '검색', screen('s7', '무엇을 찾나요', { elements: [text('무엇을 찾나요', 50), box(text('무엇을 찾나요', 50), 'type')] })],
      ['s1', '배송', screen('s8', '배송이 시작되면 알려 드려요', { elements: [text('배송이 시작되면 알려 드려요', 50)] })],
      ['s1', '후기', screen('s9', 'rv-list', { location: '/shop/rv-list' })],
      ['s1', '문의', screen('s10', '1대1 문의', { elements: [text('1대1 문의', 40)] })],
      ['s1', '환불', screen('s11', '무엇이든 물어보세요', { elements: [text('무엇이든 물어보세요', 30, 'heading')] })]);
    expect(names(g).slice(2)).toEqual(['지도', '장바구니', '알림', '쿠폰', '검색', '배송', '후기', '1대1 문의', '무엇이든 물어보세요']);
    // 한 사이트의 여러 주소가 모두 사이트 이름을 제목으로 쓴다. 한 자리에서 상태만 다른 화면들의 제목은 그대로다
    const site = (id: string, location: string) => screen(id, '예시 상점', { location, elements: [text('예시 상점', 10, 'heading')] });
    expect(names(graphOf(site('s1', '/'), ['s1', '텐트', site('s2', '/tent')], ['s1', '침낭', site('s3', '/bag')], ['s1', '확인', site('s4', '/ok')]))).toEqual(['예시 상점', '텐트', '침낭', '예시 상점 | ‘확인’에서']);
    const set = (id: string) => screen(id, '설정', { elements: [text('설정', 10)] });
    expect(names(graphOf(screen('s1', '홈'), ['s1', '설정', set('s2')], ['s2', '밝기', set('s3')], ['s2', '소리', set('s4')]))).toEqual(['홈', '설정 | 홈에서', '설정 | ‘밝기’에서', '설정 | ‘소리’에서']);
  });

  it('맞는 제목은 지킨다: 눌리는 큰 칸이 화면이나 알림창을 통째로 덮어도, 문장이어도, 가운데에 있어도, 몇 화면이 함께 써도', () => {
    // 안드로이드의 알림창과 앱 안 웹: 이름 없는 큰 칸이 눌리는 것으로 나오고, 첫 글자를 이름으로 빌린다
    const cover = (name: string, y = 0, height = 800): GraphElement => ({ key: `cover${y}`, role: 'button', name, does: ['tap'], rect: { x: 0, y, width: 400, height } });
    const inside = (id: string, title: string, y: number, ...more: GraphElement[]) => screen(id, title, { elements: [cover(title), text(title, y), text('자세한 안내 글', y + 40), text('도움말 번호', y + 80), ...more], actions: [{ ...tap(title), element: 'cover0' }] });
    const g = graphOf(screen('s1', '홈'),
      ['s1', '삭제', inside('s2', '예약을 지울까요?', 312)], ['s1', '새로 고침', inside('s3', '연결할 수 없습니다.', 368)], ['s1', '약관', inside('s4', '회사 소개', 88)], ['s1', '나라', inside('s5', '지역 고르기', 320)],
      // 알림창만 한 칸
      ['s1', '전화', screen('s6', '전화를 걸까요', { elements: [cover('전화를 걸까요', 300, 200), text('전화를 걸까요', 330), text('상담은 9시부터', 370), text('요금이 들 수 있음', 400)] })],
      // 다섯 화면이 같은 알림창 위에 이름만 다르다
      ...['a', 'b', 'c', 'd'].map((id): [string, string, GraphScreen] => ['s1', `열기 ${id}`, screen(id, `${id} 안내`, { elements: [text(`${id} 안내`, 100), text('알림 받기', 368)] })]), ['s1', '종', screen('s7', '알림 받기', { elements: [text('알림 받기', 368)] })]);
    const many = { ...g, screens: [...g.screens, ...Array.from({ length: 20 }, (_, i) => screen(`x${i}`, `다른 화면 ${i}`))] };
    expect(names(many).slice(1, 6)).toEqual(['예약을 지울까요?', '연결할 수 없습니다.', '회사 소개', '지역 고르기', '전화를 걸까요']);
    expect(shownNames(many).get('s7')!.name).toBe('알림 받기');
    // 뜻 없는 제목을 바꿀 때도 큰 칸 안의 글자를 쓴다
    expect(names(graphOf(screen('s1', '홈'), ['s1', '확인', screen('s2', '45%', { elements: [cover('45%'), text('45%', 20), text('내려받는 중', 60), text('잠시 기다리기', 90)], actions: [{ ...tap('45%'), element: 'cover0' }] })]))).toEqual(['홈', '내려받는 중']);
  });

  it('제목이 여럿인 화면은 의심스러워도 첫 제목을 지킨다: 나머지는 같은 모양의 다른 항목에서 본 제목이다', () => {
    const tab = text('둘러보기', 740);
    const g = graphOf(screen('s1', '홈'), ['s1', '바깥 사이트', screen('s2', '둘러보기', { titles: ['둘러보기', '겨울 장비 모음'], elements: [tab, text('겨울 장비 모음', 500, 'heading')] })],
      ...['a', 'b', 'c'].map((id): [string, string, GraphScreen] => ['s1', `열기 ${id}`, screen(id, `${id} 안내`, { elements: [text(`${id} 안내`, 100), tab] })]));
    expect(names(g)[1]).toBe('둘러보기 외 1개');
  });

  it('역할 이름만 있는 버튼은 이름으로 쓰지 않고, 제목이 의심스러워도 바꿀 것이 마땅치 않으면 그대로 둔다', () => {
    expect(['combobox', 'textbox', 'Slider', 'webview', 'menuitem', 'progressbar'].filter((t) => !saysNothing(t))).toEqual([]);
    const low = (id: string) => screen(id, '이용 약관', { elements: [text('이용 약관', 730)] });
    expect(names(graphOf(screen('s1', '홈'), ['s1', 'combobox', low('s2')]))).toEqual(['홈', '이용 약관']);
    expect(names(graphOf(screen('s1', '홈'), ['s1', 'Confirm', low('s2')]))).toEqual(['홈', '이용 약관']);
    expect(names(graphOf(screen('s1', '홈'), ['s1', '지도', low('s2')]))).toEqual(['홈', '지도']);
  });

  it('무엇이 열리는지 말하지 않는 버튼으로 왔으면 그 버튼을 누른 뒤라고, 버튼도 모르면 앞 화면 다음이라고 한다', () => {
    const g = graphOf(screen('s1', '홈'), ['s1', '확인', screen('s2', '45%')], ['s1', 'button', screen('s3', 'button')]);
    expect(names(g)).toEqual(['홈', '‘확인’ 누른 뒤', '홈 다음 화면']);
  });

  it('고르는 메뉴는 연 버튼의 이름에서 지금 고른 값을 빼고 부른다. 열린 화면에 골라져 있지 않은 글자는 빼지 않는다', () => {
    const g = graphOf(screen('s1', '홈'), ['s1', '토핑, 설탕', screen('s2', 'screen', { selections: [['없음'], ['설탕']] })], ['s1', '도넛, 단맛', screen('s3', 'screen', { selections: [[]] })]);
    expect(names(g)).toEqual(['홈', '토핑', '도넛, 단맛']);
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
