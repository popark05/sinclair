// 엔진 계약: 오류 코드와 locate 매칭 규칙. FakeEngine 과 engine-mobile 이 같은 locateInTree 를 쓴다.
import { describe, it, expect } from 'vitest';
import { ENGINE_ERROR_CODES, EngineError, isChecked, locateInTree, parseScrollArg, scrollContainerOf, scrollPanesOf, type SemanticNode } from '../src/index.ts';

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
