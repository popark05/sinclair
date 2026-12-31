import { describe, expect, it } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { candidates, findOf } from '../src/actions.ts';
import { elementsOf, folded, looksGenerated, opensByName, routeOf, viewOf } from '../src/view.ts';

const at = (y: number, h = 40, x = 0, w = 360): NonNullable<SemanticNode['rect']> => ({ x, y, width: w, height: h });
const root = (...children: SemanticNode[]): SemanticNode => ({ ref: '@', role: 'root', rect: at(0, 720), children });
const labels = (n: SemanticNode, p: Parameters<typeof viewOf>[1], url?: string): string[] => candidates(viewOf(n, p, url)).map((a) => `${a.tool}:${a.label}`);

describe('웹 주소의 화면', () => {
  it('항목 번호는 :id, 해시 경로는 넣고 질의와 앵커는 뺀다', () => {
    expect(routeOf('https://shop.example.com/orders/1042?token=abc#top')).toBe('/orders/:id');
    expect(routeOf('http://127.0.0.1:4810/fixed/#/cart')).toBe('/fixed/#/cart');
    expect(routeOf('http://127.0.0.1:4810/fixed/#/')).toBe(routeOf('http://127.0.0.1:4810/fixed/'));
    expect(routeOf('https://shop.example.com')).toBe('/');
    expect(routeOf('앱')).toBe('');
  });
  it.each([['1042', true], ['tsHF6_D5oQ', true], ['Ec6hHyL6SC2F', true], ['3f2a9c1be', true], ['settings', false], ['step2', false], ['new-arrivals', false], ['signIn', false], ['myOrders', false]])('%s → 만들어 낸 값 %s', (t, is) => expect(looksGenerated(t)).toBe(is));
});

describe('이름으로 여는 버튼', () => {
  const pressed = (n: Partial<SemanticNode>) => elementsOf(root({ ref: 'b', role: 'button', rect: at(0), ...n }), 'android')[0]!;
  const word = (text: string): SemanticNode => ({ ref: `t-${text}`, role: 'text', text, rect: at(5, 20) });
  it.each<[string, Partial<SemanticNode>, string, boolean]>([
    ['누른 글자가 제목', { text: 'Compose' }, 'Compose', true],
    ['이름 안에 제목', { children: [{ ref: 'v', role: 'view', name: 'Headlines is followed', rect: at(5, 20) }] }, 'Headlines', true],
    ['대소문자는 보지 않는다', { text: 'COMPOSE' }, 'Compose', true],
    ['한글', { text: '주문 내역' }, '주문 내역', true],
    ['낱말의 일부', { text: 'Build' }, 'UI', false],
    ['제목이 이름에 없다', { text: 'Classic' }, 'The Classic', false],
    ['가격이 적힌 카드', { children: [word('머그컵'), word('12,000원')] }, '머그컵', false],
    ['번호가 든 id', { text: '머그컵', testId: 'card:7' }, '머그컵', false],
    ['숫자가 든 제목', { text: '주문 1042' }, '주문 1042', false],
    ['긴 제목(기사)', { text: 'State holders and UI state page' }, 'State holders and UI state page', false],
  ])('%s', (_, node, title, is) => expect(opensByName(pressed(node), title)).toBe(is));
});

describe('화면 읽기', () => {
  it('지문은 내용(가격·개수·목록의 항목 수)이 달라져도 같고, 조작할 것이 달라지면 다르다', () => {
    const list = (items: string[], cart: string, extra: SemanticNode[] = []): string => viewOf(root({ ref: 't', role: 'text', text: '상품', rect: at(0) }, ...items.map((x, i): SemanticNode => ({ ref: `c${i}`, role: 'button', testId: `card:${i + 7}`, text: x, rect: at(50 + 50 * i) })), { ref: 'k', role: 'button', text: cart, rect: at(600) }, ...extra), 'android').fingerprint;
    expect(list(['셔츠 29,000원', '가방 18,000원'], '장바구니 (0)')).toBe(list(['컵 9,000원'], '장바구니 (12)'));
    expect(list(['컵 9,000원'], '장바구니 (1)')).not.toBe(list(['컵 9,000원'], '장바구니 (1)', [{ ref: 'x', role: 'button', text: '정렬', rect: at(650) }]));
  });

  it('버튼에 글자가 없으면 안의 첫 글자를 이름으로 쓰고, 그 글자로 찾는다', () => {
    const tree = root({ ref: 'b', role: 'button', rect: at(0), children: [{ ref: 'i', role: 'image', rect: at(0) }, { ref: 't', role: 'text', text: '주문 내역', rect: at(0) }] });
    const v = viewOf(tree, 'android');
    expect(v.elements.map((e) => [e.key, e.does])).toEqual([['|button|주문 내역', ['tap']], ['|text|주문 내역', []]]);
    expect(findOf(tree, v.elements[0]!)).toEqual({ text: '주문 내역', exact: true });
  });

  it('같은 버튼이 행마다 있으면 같은 행의 글자로, 안 되면 몇 번째로 찾는다', () => {
    const row = (i: number, name: string): SemanticNode => ({ ref: `r${i}`, role: 'group', rect: at(i * 50), children: [{ ref: `n${i}`, role: 'text', text: name, rect: at(i * 50, 40, 0, 200) }, { ref: `d${i}`, role: 'button', name: '삭제', rect: at(i * 50, 40, 250, 60) }] });
    const tree = root({ ref: 'l', role: 'list', rect: at(0, 700), children: [row(0, '사과'), row(1, '우유')] });
    const v = viewOf(tree, 'android');
    expect(findOf(tree, v.elements.find((e) => e.key === '|button|삭제#2')!)).toEqual({ role: 'button', name: '삭제', exact: true, near: { label: '우유', up: 1 } });
    const flat = root(...[0, 1].map((i): SemanticNode => ({ ref: `x${i}`, role: 'button', name: '열기', rect: at(i * 50) })));
    expect(findOf(flat, viewOf(flat, 'android').elements[1]!)).toEqual({ role: 'button', name: '열기', exact: true, nth: 1 });
  });

  it('같은 모양은 셋까지만, 꺼진 것과 이미 고른 탭은 누르지 않는다', () => {
    const many = Array.from({ length: 6 }, (_, i): SemanticNode => ({ ref: `c${i}`, role: 'button', testId: `card:${i}`, text: `기사 ${i}`, rect: at(i * 40) }));
    expect(labels(root(...many, { ref: 'd', role: 'button', text: '완료', states: { disabled: true }, rect: at(300) }, { ref: 's', role: 'tab', text: '홈', states: { selected: true }, rect: at(600) }), 'android')).toEqual(['tap:기사 0', 'tap:기사 1', 'tap:기사 2', 'back:뒤로']);
  });

  it('비밀번호 칸의 글자는 어디에도 없다', () => {
    const v = viewOf(root({ ref: 'p', role: 'textbox', testId: 'pw', value: 's3cret', text: 's3cret', states: { secure: true }, rect: at(0) }), 'android');
    expect(candidates(v, { inputs: { default: 's3cret' } })).toHaveLength(1);
    expect(JSON.stringify(v.elements.map((e) => e.key))).not.toContain('s3cret');
  });
});

describe('iOS 화면', () => {
  const key = (c: string, i: number): SemanticNode => ({ ref: `k${c}`, role: 'button', name: c, testId: c, rect: at(500 + Math.floor(i / 10) * 50, 40, (i % 10) * 36, 30) });
  const keyboard: SemanticNode = { ref: 'kb', role: 'group', rect: at(480, 240), children: [...'qwertyuiopasdfghjklzxcvbnm'].map(key) };

  it('화면 키보드와 그것에 덮인 버튼은 앱의 것이 아니다. 목록은 남는다', () => {
    const v = viewOf(root({ ref: 'l', role: 'list', rect: at(490, 200) }, { ref: 'a', role: 'button', name: '검색', rect: at(100) }, { ref: 'b', role: 'button', name: '덮인 버튼', rect: at(520) }, keyboard), 'ios');
    expect(v.elements.map((e) => e.label)).toEqual(['', '검색']);
  });
  it('안에 버튼이 있는 행은 그 버튼만, 화면 밖 행은 보지 않는다', () => {
    expect(labels(root({ ref: 'c', role: 'button', name: '알림, 켬', rect: at(0), children: [{ ref: 's', role: 'switch', name: '알림', rect: at(0, 40, 300, 50) }] }, { ref: 'o', role: 'button', name: '화면 밖', rect: at(900) }), 'ios')).toEqual(['tap:알림', 'back:뒤로']);
  });
  it('접힌 큰 제목은 내비게이션 막대의 식별자로 안다. 클래스 이름은 제목이 아니다', () => {
    const bar = (id: string): SemanticNode => ({ ref: 'n', role: 'group', testId: id, rect: at(40, 44) });
    const row: SemanticNode = { ref: 'r', role: 'text', text: '일반', rect: at(200) };
    expect(viewOf(root(bar('설정'), row), 'ios').title).toBe('설정');
    expect(viewOf(root(bar('AMSUIEngagementView'), row), 'ios').title).toBe('일반');
  });
});

describe('웹 화면', () => {
  const page = (...c: SemanticNode[]): SemanticNode => ({ ...root(...c), name: '샘플 상점' });
  it('제목은 heading 이고, 화면보다 길면 페이지를 한 번 민다', () => {
    const tree = page({ ref: 's', role: 'text', text: '사이트 이름', rect: at(0) }, { ref: 'h', role: 'heading', name: '상품 목록', text: '상품 목록', rect: at(50) }, { ref: 'b', role: 'button', name: '맨 아래', rect: at(1500) });
    expect(viewOf(tree, 'web', 'http://x.test/').title).toBe('상품 목록');
    expect(labels(tree, 'web', 'http://x.test/')).toEqual(['tap:맨 아래', 'scroll:스크롤: 페이지', 'back:뒤로']);
  });
  it('목록(ul)은 스크롤 영역이 아니고, 고르는 상자(select)와 그 선택지는 누르지 않는다', () => {
    expect(labels(page({ ref: 'u', role: 'list', rect: at(0) }, { ref: 's', role: 'combobox', name: '정렬', rect: at(50), children: [{ ref: 'o', role: 'option', name: '인기순', rect: at(50) }] }, { ref: 'c', role: 'combobox', name: '도시', rect: at(100) }), 'web')).toEqual(["type:'test' 입력: 도시", 'back:뒤로']);
  });
  it('접었다 편 화면: 한쪽에만 있는 것이 거의 전부이고 절반 이상이 같다', () => {
    expect(folded(new Set('abcd'), new Set('abcdefg'))).toBe(true);
    expect(folded(new Set('abcd'), new Set('abcdefghijk'))).toBe(true); // 거의 다 들어 있으면 늘어난 것이 많아도
    expect(folded(new Set('ab'), new Set('abcdefghi'))).toBe(false);
    expect(folded(new Set('abcxyz'), new Set('abcdef'))).toBe(false);
  });
});
