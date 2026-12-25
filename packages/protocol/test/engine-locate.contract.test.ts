// 엔진 계약: 오류 코드와 locate 매칭 규칙. FakeEngine 과 engine-mobile 이 같은 locateInTree 를 쓴다.
import { describe, it, expect } from 'vitest';
import { ENGINE_ERROR_CODES, EngineError, findNear, isChecked, locateInTree, parseScrollArg, scrollContainerOf, scrollPanesOf, type SemanticNode } from '../src/index.ts';

const tree: SemanticNode = {
  ref: '@e0', role: 'root', children: [
    { ref: '@e1', role: 'group', testId: 'com.app:id/header', children: [
      { ref: '@e2', role: 'text', text: 'Sinclair 로그인' },
      { ref: '@e3', role: 'button', name: '로그인' },
    ] },
    { ref: '@e4', role: 'textbox', testId: 'com.app:id/username', placeholder: '아이디', value: 'popark' },
    { ref: '@e5', role: 'textbox', testId: 'com.app:id/password', placeholder: '비밀번호', value: 'hunter2', text: 'hunter2', states: { secure: true } },
    { ref: '@e6', role: 'button', name: '로그인', states: { disabled: true } },
    { ref: '@e7', role: 'button', name: '회원가입' },
  ],
};

describe('엔진 오류 코드 계약', () => {
  it('코드 목록은 spec 과 같고 EngineError 는 code 와 details 를 가진다', () => {
    expect(ENGINE_ERROR_CODES).toEqual(['not-found', 'ambiguous', 'not-actionable', 'secure-read', 'unsupported-action', 'timeout', 'engine-closed', 'device-unavailable', 'device-error']);
    const e = new EngineError('not-found', '찾을 수 없음', { query: { role: 'button' } });
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('not-found');
    expect(e.details).toEqual({ query: { role: 'button' } });
  });
});

describe('locateInTree 매칭 규칙', () => {
  it('role 은 정확 일치, name/text 문자열은 대소문자 무시 부분 일치, 정규식은 정규식', () => {
    expect(locateInTree(tree, { role: 'button' }).map((n) => n.ref)).toEqual(['@e3', '@e6', '@e7']);
    expect(locateInTree(tree, { role: 'but' })).toEqual([]);
    expect(locateInTree(tree, { role: 'button', name: '로그' }).map((n) => n.ref)).toEqual(['@e3', '@e6']);
    expect(locateInTree(tree, { text: 'sinclair' }).map((n) => n.ref)).toEqual(['@e2']);
    expect(locateInTree(tree, { name: /^회원/ }).map((n) => n.ref)).toEqual(['@e7']);
  });

  it('testId 와 placeholder 는 정확 일치이며 testId 는 resource-id 의 짧은 이름으로도 맞는다', () => {
    expect(locateInTree(tree, { testId: 'com.app:id/username' }).map((n) => n.ref)).toEqual(['@e4']);
    expect(locateInTree(tree, { testId: 'username' }).map((n) => n.ref)).toEqual(['@e4']);
    expect(locateInTree(tree, { testId: 'user' })).toEqual([]);
    expect(locateInTree(tree, { placeholder: '아이디' }).map((n) => n.ref)).toEqual(['@e4']);
    expect(locateInTree(tree, { placeholder: '아이' })).toEqual([]);
  });

  it('within 은 그 조상 아래로 제한하고 nth 는 문서 순서다', () => {
    expect(locateInTree(tree, { role: 'button', within: '@e1' }).map((n) => n.ref)).toEqual(['@e3']);
    expect(locateInTree(tree, { role: 'button', within: '@e999' })).toEqual([]);
    expect(locateInTree(tree, { role: 'button', nth: 1 }).map((n) => n.ref)).toEqual(['@e6']);
    expect(locateInTree(tree, { role: 'button', nth: 5 })).toEqual([]);
  });

  it('exact 는 name/text 문자열을 대소문자 구분 정확 일치로 바꾸고 정규식에는 영향이 없다', () => {
    expect(locateInTree(tree, { role: 'button', name: '로그인', exact: true }).map((n) => n.ref)).toEqual(['@e3', '@e6']);
    expect(locateInTree(tree, { role: 'button', name: '로그', exact: true })).toEqual([]);
    expect(locateInTree(tree, { text: 'sinclair', exact: true })).toEqual([]);
    expect(locateInTree(tree, { text: /sinclair/i, exact: true }).map((n) => n.ref)).toEqual(['@e2']);
  });

  it('within 뒤에 nth 가 적용되고, g 플래그 정규식도 노드마다 새로 검사한다', () => {
    expect(locateInTree(tree, { role: 'button', within: '@e0', nth: 2 }).map((n) => n.ref)).toEqual(['@e7']);
    const sticky = /로그/g;
    expect(locateInTree(tree, { name: sticky }).map((n) => n.ref)).toEqual(['@e3', '@e6']);
    expect(locateInTree(tree, { name: sticky }).map((n) => n.ref)).toEqual(['@e3', '@e6']);
  });

  it('secure 노드는 찾을 수는 있지만 text/value 가 제거된 채 돌아온다', () => {
    const [pw] = locateInTree(tree, { testId: 'password' });
    expect(pw).toMatchObject({ ref: '@e5', role: 'textbox', placeholder: '비밀번호', states: { secure: true } });
    expect(pw).not.toHaveProperty('value');
    expect(pw).not.toHaveProperty('text');
  });

  it('결과 노드는 children 을 포함하지 않는다(위치 결과이지 부분 트리가 아니다)', () => {
    const [header] = locateInTree(tree, { testId: 'header' });
    expect(header).not.toHaveProperty('children');
  });
});

describe('within 의 bounds 포함 fallback (specs/0001)', () => {
  // 시각적으로는 카드 안에 있지만 트리에서는 형제인 버튼(오버레이·커스텀 레이아웃에서 흔함)
  const overlay: SemanticNode = {
    ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1080, height: 2400 }, children: [
      { ref: '@e1', role: 'group', testId: 'card', rect: { x: 0, y: 500, width: 1080, height: 600 }, children: [
        { ref: '@e2', role: 'text', text: '카드 제목', rect: { x: 40, y: 520, width: 600, height: 60 } },
      ] },
      { ref: '@e3', role: 'button', name: '더보기', rect: { x: 800, y: 1000, width: 240, height: 80 } },
      { ref: '@e4', role: 'button', name: '더보기', rect: { x: 800, y: 2000, width: 240, height: 80 } },
    ],
  };

  it('트리 자손으로 찾으면 그것을 쓰고, 없으면 scope 의 rect 안에 놓인 노드로 다시 찾는다', () => {
    expect(locateInTree(overlay, { role: 'text', within: '@e1' }).map((n) => n.ref)).toEqual(['@e2']);
    expect(locateInTree(overlay, { role: 'button', name: '더보기', within: '@e1' }).map((n) => n.ref)).toEqual(['@e3']);
  });

  it('rect 가 없는 scope 나 rect 밖의 노드는 fallback 으로도 맞지 않고, scope 자신은 제외된다', () => {
    expect(locateInTree(overlay, { role: 'button', name: '없음', within: '@e1' })).toEqual([]);
    expect(locateInTree(overlay, { role: 'group', within: '@e1' })).toEqual([]);
    const noRect: SemanticNode = { ref: '@r', role: 'root', children: [{ ref: '@g', role: 'group' }, { ref: '@b', role: 'button', rect: { x: 0, y: 0, width: 1, height: 1 } }] };
    expect(locateInTree(noRect, { role: 'button', within: '@g' })).toEqual([]);
    // scope 와 같은 rect 를 가진 조상(부모 컨테이너)은 fallback 으로도 맞지 않는다
    const sameRect: SemanticNode = { ref: '@r', role: 'group', rect: { x: 0, y: 0, width: 100, height: 100 }, children: [{ ref: '@s', role: 'group', rect: { x: 0, y: 0, width: 100, height: 100 } }] };
    expect(locateInTree(sameRect, { role: 'group', within: '@s' })).toEqual([]);
  });
});

// Android 는 글자만 있는 버튼에 contentDescription 이 없어 name 이 비고 text 만 있다. iOS·웹은 같은 버튼이 name 으로 온다 —
// 같은 테스트 `getByRole('button', { name })` 이 플랫폼을 가리지 않게, 조작 역할의 이름은 name 이 없으면 text 다(ARIA 의 'name from content').
describe('조작 역할의 이름은 name 이 없으면 text', () => {
  const t: SemanticNode = { ref: '@r', role: 'root', children: [
    { ref: '@b', role: 'button', text: '결제하기' },
    { ref: '@n', role: 'button', name: '닫기', text: 'X' },
    { ref: '@t', role: 'text', text: '결제하기 안내' },
    { ref: '@s', role: 'switch', text: '비밀', states: { secure: true } },
  ] };
  it('text 만 있는 버튼도 name 으로 찾고, name 이 있으면 text 는 보지 않으며, 글자 노드에는 적용하지 않는다', () => {
    expect(locateInTree(t, { role: 'button', name: '결제하기', exact: true }).map((n) => n.ref)).toEqual(['@b']);
    expect(locateInTree(t, { name: /결제/ }).map((n) => n.ref)).toEqual(['@b']);
    expect(locateInTree(t, { role: 'button', name: 'X' })).toEqual([]);
    expect(locateInTree(t, { name: '비밀' })).toEqual([]);
  });
});

describe('isChecked', () => {
  it('checked 가 켜짐, 라디오는 selected 도 켜짐(iOS). 상태가 없으면 꺼짐', () => {
    expect(isChecked({ ref: '@a', role: 'checkbox', states: { checked: true } })).toBe(true);
    expect(isChecked({ ref: '@a', role: 'radio', states: { selected: true } })).toBe(true);
    expect(isChecked({ ref: '@a', role: 'checkbox', states: { selected: true } })).toBe(false);
    expect(isChecked({ ref: '@a', role: 'switch' })).toBe(false);
  });
});

describe('near: 같은 모양이 여럿일 때 같은 행의 글자로 좁힌다', () => {
  const add = (ref: string): SemanticNode => ({ ref, role: 'button', name: '담기' });
  const row = (i: string, name: string, more: SemanticNode[] = []): SemanticNode => ({ ref: `@row${i}`, role: 'group', children: [{ ref: `@t${i}`, role: 'group', children: [{ ref: `@n${i}`, role: 'text', text: name }] }, add(`@b${i}`), ...more] });
  const list = (rows: SemanticNode[], role = 'group'): SemanticNode => ({ ref: '@r', role: 'root', children: [{ ref: '@l', role, children: rows }] });
  const q = (label: string, up = 1) => ({ role: 'button', name: '담기', near: { label, up } });

  it('up 단계 위의 묶음에 그 글자가 있는 노드만 맞는다', () => {
    const root = list([row('1', '사과'), row('2', '배')]);
    expect(locateInTree(root, q('배')).map((n) => n.ref)).toEqual(['@b2']);
    expect(locateInTree(root, q('귤'))).toEqual([]);
    expect(locateInTree(root, { ...q('배'), nth: 0 }).map((n) => n.ref)).toEqual(['@b2']); // nth 는 좁힌 뒤에 센다
  });

  it('하나만 보여도 다른 행의 글자면 맞지 않는다: 배가 품절이라 사과의 담기만 남은 화면', () => {
    const soldOut: SemanticNode = { ref: '@row2', role: 'group', children: [{ ref: '@n2', role: 'text', text: '배' }, { ref: '@s2', role: 'text', text: '품절' }] };
    expect(locateInTree(list([row('1', '사과'), soldOut]), q('배'))).toEqual([]);
  });

  it('루트나 스크롤 목록은 행이 아니다(스크롤하면 다른 행의 것이 같은 자리에 온다)', () => {
    const flat = list([{ ref: '@n', role: 'text', text: '배' }, add('@b')], 'list');
    expect(locateInTree(flat, q('배', 1))).toEqual([]);
    expect(locateInTree(flat, q('배', 2))).toEqual([]);
  });

  it('자기 안의 글자·입력 칸에 담긴 글자·secure 글자는 가까운 글자가 아니다', () => {
    const one = (n: SemanticNode): SemanticNode => list([{ ref: '@g', role: 'group', children: [{ ...add('@b'), children: [{ ref: '@in', role: 'text', text: '안' }] }, n] }]);
    expect(locateInTree(one({ ref: '@x', role: 'text', text: '밖' }), q('안'))).toEqual([]);
    expect(locateInTree(one({ ref: '@x', role: 'textbox', text: '친 글자' }), q('친 글자'))).toEqual([]);
    expect(locateInTree(one({ ref: '@x', role: 'text', text: '1234', states: { secure: true } }), q('1234'))).toEqual([]);
  });

  it('findNear: 대상만 가리키는 가장 가까운 글자를 고른다(먼저 볼 글자가 있으면 그것), 가를 수 없으면 없음', () => {
    const extra = (i: string, text: string): SemanticNode => ({ ref: `@e${i}`, role: 'text', text });
    const root = list([row('1', '사과', [extra('1', '국산')]), row('2', '배', [extra('2', '국산'), extra('3', '오늘만')])]);
    expect(findNear(root, '@b2', ['@b1'])).toEqual({ label: '배', up: 1 });
    expect(findNear(root, '@b2', ['@b1'], { prefer: (l) => l === '오늘만' })).toEqual({ label: '오늘만', up: 1 });
    expect(findNear(root, '@b2', ['@b1'], { usable: (l) => l === '국산' })).toBeUndefined();
    expect(findNear(list([row('1', '배'), row('2', '배')]), '@b2', ['@b1'])).toBeUndefined();
  });

  it('findNear: 행 자체가 대상과 같은 역할(누를 수 있는 셀 안의 버튼)이어도 그 행을 묶음으로 본다. 행 전체의 이름보다 안의 글자를 먼저', () => {
    const wrap = (i: string, name: string, children: SemanticNode[]): SemanticNode => ({ ref: `@w${i}`, role: 'button', name, children });
    const title = (i: string, t: string): SemanticNode => ({ ref: `@t${i}`, role: 'text', text: t });
    // 카드 안에 버튼만 있고 글자는 겉 버튼의 이름에만 있다(iOS App Store '앱' 탭)
    const cards = list([wrap('1', '카드 가', [wrap('3', '사과, 과일', [add('@b1')])]), wrap('2', '카드 나', [wrap('4', '배, 과일', [add('@b2')])])]);
    expect(findNear(cards, '@b2', ['@b1'])).toEqual({ label: '배, 과일', up: 1 });
    expect(locateInTree(cards, { role: 'button', name: '담기', near: { label: '배, 과일', up: 1 } }).map((n) => n.ref)).toEqual(['@b2']);
    const rows = list([wrap('1', '사과, 오늘 12시까지', [title('1', '사과'), add('@b1')]), wrap('2', '배, 오늘 12시까지', [title('2', '배'), add('@b2')])]);
    expect(findNear(rows, '@b2', ['@b1'])).toEqual({ label: '배', up: 1 });
    // 겉 버튼 안에 같은 역할이 또 있으면 어느 것의 글자인지 모르므로 행으로 보지 않는다
    const two = list([wrap('1', '묶음 하나', [add('@b1'), add('@b2')])]);
    expect(findNear(two, '@b2', ['@b1'])).toBeUndefined();
  });

  describe('행 묶음이 없는 납작한 목록', () => {
    const flat = (children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', children });
    const text = (ref: string, t: string, y?: number): SemanticNode => ({ ref, role: 'text', text: t, ...(y !== undefined ? { rect: { x: 0, y, width: 100, height: 40 } } : {}) });
    const at = (n: SemanticNode, y: number): SemanticNode => ({ ...n, rect: { x: 200, y, width: 100, height: 40 } });
    const shop = flat([text('@n1', '사과'), add('@b1'), text('@n2', '배'), add('@b2'), text('@n3', '귤'), add('@b3')]);
    const goal = (g: string) => ({ prefer: (l: string) => g.includes(l) });

    it('목표에 나온 쪽의 글자를 몇 칸 떨어졌는지와 함께 쓴다', () => {
      expect(findNear(shop, '@b2', ['@b1', '@b3'], goal('배를 담는다'))).toEqual({ label: '배', up: 1, offset: 1 });
      expect(locateInTree(shop, { role: 'button', near: { label: '배', up: 1, offset: 1 } }).map((n) => n.ref)).toEqual(['@b2']);
    });

    it('앞뒤 글자 중 어느 쪽이 짝인지 모르면 고르지 않는다. 같은 줄에 그려진 쪽이 하나면 그것', () => {
      expect(findNear(shop, '@b2', ['@b1', '@b3'])).toBeUndefined();
      expect(findNear(shop, '@b2', ['@b1', '@b3'], goal('배와 귤을 담는다'))).toBeUndefined();
      expect(findNear(shop, '@b3', ['@b1', '@b2'], goal('사과 다음 다음 것'))).toBeUndefined(); // 다른 행의 글자는 목표에 있어도 쓰지 않는다
      const cb = (ref: string, y: number): SemanticNode => at({ ref, role: 'checkbox' }, y);
      const terms = flat([cb('@c1', 0), text('@t1', '이용 약관', 0), cb('@c2', 100), text('@t2', '광고 수신', 100)]);
      expect(findNear(terms, '@c2', ['@c1'])).toEqual({ label: '광고 수신', up: 1, offset: -1 });
    });

    it('그 자리에 대상이 없으면 맞지 않는다(배가 품절)', () => {
      const soldOut = flat([text('@n1', '사과'), add('@b1'), text('@n2', '배'), text('@s2', '품절')]);
      expect(locateInTree(soldOut, { role: 'button', near: { label: '배', up: 1, offset: 1 } })).toEqual([]);
    });

    it('표처럼 칸으로 한 겹 싸여도 칸끼리의 자리로 본다', () => {
      const cell = (ref: string, c: SemanticNode): SemanticNode => ({ ref, role: 'cell', children: [c] });
      const table = flat([cell('@1', text('@n1', '사과')), cell('@2', add('@b1')), cell('@3', text('@n2', '배')), cell('@4', add('@b2'))]);
      expect(findNear(table, '@b2', ['@b1'], goal('배를 담는다'))).toEqual({ label: '배', up: 2, offset: 1 });
    });
  });
});

describe('스크롤 계약', () => {
  it('parseScrollArg: 방향과 느림. 기본은 down, 모르는 값은 undefined', () => {
    expect(parseScrollArg(undefined)).toEqual({ direction: 'down', slow: false });
    expect(parseScrollArg('up')).toEqual({ direction: 'up', slow: false });
    expect(parseScrollArg('left:slow')).toEqual({ direction: 'left', slow: true });
    for (const bad of ['', 'sideways', 'down:fast', 'down:slow:x']) expect(parseScrollArg(bad), bad).toBeUndefined();
  });
  const screen = (children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children });
  it('scrollPanesOf: 나란한 목록을 넓은 순으로, 서로 품은 것은 하나만(같은 넓이면 안쪽), 작은 것은 뺀다', () => {
    const pane = (ref: string, x: number, width: number, children?: SemanticNode[]): SemanticNode => ({ ref, role: 'list', rect: { x, y: 0, width, height: 2000 }, ...(children ? { children } : {}) });
    const root = (children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children });
    expect(scrollPanesOf(root([pane('@left', 0, 400), pane('@right', 400, 600, [pane('@in', 400, 600)])])).map((n) => n.ref)).toEqual(['@in', '@left']);
    expect(scrollPanesOf(root([pane('@small', 0, 200)]))).toEqual([]);
  });

  it('scrollContainerOf: 화면을 가장 넓게 차지한 스크롤 역할, 작은 가로 목록뿐이거나 없으면 루트', () => {
    const carousel: SemanticNode = { ref: '@c', role: 'list', rect: { x: 0, y: 100, width: 1000, height: 200 } };
    const list: SemanticNode = { ref: '@l', role: 'list', rect: { x: 0, y: 300, width: 1000, height: 1500 } };
    expect(scrollContainerOf(screen([carousel, { ref: '@g', role: 'group', children: [list] }])).ref).toBe('@l');
    expect(scrollContainerOf(screen([carousel])).ref).toBe('@r');
    expect(scrollContainerOf(screen([])).ref).toBe('@r');
    // 화면 밖으로 길게 뻗은 목록(웹의 ul)은 보이는 부분만 센다
    expect(scrollContainerOf(screen([{ ref: '@w', role: 'list', rect: { x: 0, y: 1900, width: 1000, height: 9000 } }])).ref).toBe('@r');
  });
});
