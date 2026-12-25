// runner `screen` locator: 사용자 API 로만 검증한다. 관찰 대상은 FakeEngine 의 performed 기록과 오류 코드·메시지.
import { describe, it, expect } from 'vitest';
import { EngineError, type SemanticNode } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN, loginScenario } from '@sinclair/protocol/testing';
import { createScreen, expect as expectOn } from '../src/index.ts';

/** 테스트 기한: 페이크는 즉시 답하므로 짧게. 실패 경로는 150ms(대기 시간이 메시지에 남는지 볼 만큼), 대기 성공 경로는 2초 */
const QUICK_MS = 500, FAIL_MS = 150, WAIT_MS = 2_000, POLL_MS = 20, APPEAR_AFTER_MS = 150;

function setup(opts: { timeoutMs?: number } = {}) {
  const engine = loginScenario();
  const screen = createScreen(engine, { timeoutMs: opts.timeoutMs ?? QUICK_MS, pollMs: POLL_MS });
  return { engine, screen };
}

async function failure(p: Promise<unknown>): Promise<EngineError> {
  try { await p; } catch (e) { if (e instanceof EngineError) return e; throw e; }
  throw new Error('실패해야 하는데 성공함');
}

describe('screen.getBy* 와 액션', () => {
  it('getByRole(name) 으로 버튼을 찾아 tap 하면 엔진에 tap 이 간다', async () => {
    const { engine, screen } = setup();
    await screen.getByRole('button', { name: '로그인' }).tap();
    expect(engine.performed).toEqual([{ ref: '@e4', action: 'tap' }]);
  });

  it('getByTestId 로 입력 필드를 찾아 type 하면 엔진에 type 이 가고 value 로 읽을 수 있다', async () => {
    const { engine, screen } = setup();
    const field = screen.getByTestId('username');
    await field.type('popark');
    expect(engine.performed).toEqual([{ ref: '@e2', action: 'type', arg: 'popark' }]);
    expect(await field.value()).toBe('popark');
  });

  it('clear 는 엔진에 clear 를 보내 칸을 비운다(type 은 덧붙이므로 바꿔 쓸 때 앞에)', async () => {
    const { engine, screen } = setup();
    const field = screen.getByTestId('username');
    await field.type('old');
    await field.clear();
    await field.type('new');
    expect(engine.performed.map((p) => p.action)).toEqual(['type', 'clear', 'type']);
    expect(await field.value()).toBe('new');
  });

  it('getByText/getByPlaceholder/getByLabel 과 exact 옵션', async () => {
    const { screen } = setup();
    expect(await screen.getByText('로그인').count()).toBe(1); // text 만 본다: 버튼의 name 은 getByRole/getByLabel 몫
    expect(await screen.getByText('Sinclair 로그인', { exact: true }).count()).toBe(1);
    expect(await screen.getByPlaceholder('아이디').count()).toBe(1);
    expect(await screen.getByLabel('회원가입').count()).toBe(1);
  });

  it('longPress/press/scrollIntoView 가 해당 액션으로 간다', async () => {
    const { engine, screen } = setup();
    const field = screen.getByTestId('username'); // 로그인 버튼은 길게 눌러도 화면이 바뀌므로 입력 필드로
    await field.longPress();
    await field.press('Enter');
    await field.scrollIntoView();
    expect(engine.performed.map((p) => p.action)).toEqual(['long_press', 'press', 'scroll_to']);
  });

  it('check·uncheck 는 체크박스를 그 상태로 만들고 select 는 콤보박스 값을 바꾼다', async () => {
    const { engine, screen } = setup();
    await screen.getByRole('checkbox', { name: '자동 로그인' }).check();
    await screen.getByRole('combobox', { name: '언어' }).select('en');
    expect(engine.performed).toEqual([{ ref: '@e6', action: 'check' }, { ref: '@e7', action: 'select', arg: 'en' }]);
    expect((await screen.getByRole('checkbox').resolve()).states?.checked).toBe(true);
    expect(await screen.getByRole('combobox').value()).toBe('en');
    await screen.getByRole('checkbox').check();
    expect((await screen.getByRole('checkbox').resolve()).states?.checked).toBe(true);
    await screen.getByRole('checkbox').uncheck();
    expect((await screen.getByRole('checkbox').resolve()).states?.checked).toBe(false);
  });
});

describe('체이닝', () => {
  it('within 은 부모 locator 안에서만 찾고, nth/first 는 문서 순서로 고른다', async () => {
    const { engine, screen } = setup({ timeoutMs: FAIL_MS });
    const buttons = screen.getByRole('button');
    expect(await buttons.count()).toBe(2);
    await buttons.first().tap();
    expect(engine.performed.at(-1)).toEqual({ ref: '@e4', action: 'tap' });
    // 홈 화면으로 넘어갔다: 홈에는 버튼이 하나
    expect(await screen.getByRole('button').nth(0).count()).toBe(1);
    expect(await screen.getByRole('button').nth(5).count()).toBe(0);
    const root = screen.getByRole('root');
    expect(await screen.getByText('환영합니다').within(root).count()).toBe(1);
  });

  it('within 의 부모가 없으면 자식의 기한 하나만 쓴다(깊이만큼 늘지 않음)', async () => {
    const { screen } = setup({ timeoutMs: FAIL_MS });
    const start = Date.now();
    const e = await failure(screen.getByText('x').within(screen.getByRole('없는 역할').within(screen.getByRole('없는 역할2'))).tap());
    expect(e.code).toBe('not-found');
    expect(Date.now() - start).toBeLessThan(FAIL_MS * 2);
  });
});

describe('strict 와 자동 대기', () => {
  it('후보가 둘이면 ambiguous 이고 메시지에 질의와 후보 요약이 있다', async () => {
    const { screen } = setup();
    const e = await failure(screen.getByRole('button').tap());
    expect(e.code).toBe('ambiguous');
    expect(e.message).toContain('button');
    expect(e.message).toContain('@e4');
    expect(e.message).toContain('@e5');
    expect(e.message).toMatch(/2개/);
  });

  it('없는 요소는 기한까지 기다린 뒤 not-found 이고 메시지에 기다린 시간이 있다', async () => {
    const { screen } = setup({ timeoutMs: FAIL_MS });
    const start = Date.now();
    const e = await failure(screen.getByRole('button', { name: '없는 문구' }).tap());
    expect(Date.now() - start).toBeGreaterThanOrEqual(FAIL_MS - 10);
    expect(e.code).toBe('not-found');
    expect(e.details?.['waitedMs']).toBeGreaterThanOrEqual(FAIL_MS - 10);
    expect(e.message).toContain('없는 문구');
    // 마지막 화면의 관련 노드(같은 role) 요약이 들어 있어 무엇이 있었는지 알 수 있다
    expect(e.message).toContain('@e4');
    expect(e.message).toContain('회원가입');
  });

  it('나중에 나타나는 요소는 기다렸다가 탭한다', async () => {
    const { engine, screen } = setup({ timeoutMs: WAIT_MS });
    setTimeout(() => engine.setRoot(HOME_SCREEN), APPEAR_AFTER_MS);
    await screen.getByRole('button', { name: '로그아웃' }).tap();
    expect(engine.performed.at(-1)).toEqual({ ref: '@h2', action: 'tap' });
  });

  it('비활성 요소는 기한까지 기다린 뒤 not-actionable 이고, 그 사이 활성화되면 탭한다', async () => {
    const { screen } = setup({ timeoutMs: FAIL_MS });
    const e = await failure(screen.getByRole('button', { name: '회원가입' }).tap());
    expect(e.code).toBe('not-actionable');
    expect(e.message).toContain('회원가입');

    const live = setup({ timeoutMs: WAIT_MS });
    const enabled = structuredClone(LOGIN_SCREEN);
    delete enabled.children![4]!.states;
    setTimeout(() => live.engine.setRoot(enabled), APPEAR_AFTER_MS);
    await live.screen.getByRole('button', { name: '회원가입' }).tap();
    expect(live.engine.performed.at(-1)).toEqual({ ref: '@e5', action: 'tap' });
  });

  it('locator 는 lazy 라 만들 때 엔진을 부르지 않고, 호출마다 다시 조회한다', async () => {
    const { engine, screen } = setup();
    const calls = () => engine.locateCalls;
    void engine;
    const loc = screen.getByRole('button', { name: '로그인' });
    expect(calls()).toBe(0);
    await loc.count();
    await loc.count();
    expect(calls()).toBe(2);
  });
});

describe('secure 요소', () => {
  it('text/value 읽기는 secure-read 로 거부되고 type 은 된다', async () => {
    const { engine, screen } = setup();
    const pw = screen.getByTestId('password');
    const e = await failure(pw.value());
    expect(e.code).toBe('secure-read');
    await pw.type('hunter3');
    expect(engine.performed.at(-1)).toEqual({ ref: '@e3', action: 'type', arg: 'hunter3' });
  });
});

describe('getByRole near', () => {
  it('같은 이름의 버튼 중 같은 행에 그 글자가 있는 것을 누른다', async () => {
    const row = (i: number, name: string): SemanticNode => ({ ref: `@r${i}`, role: 'group', children: [{ ref: `@n${i}`, role: 'text', text: name }, { ref: `@b${i}`, role: 'button', name: '담기' }] });
    const engine = new FakeEngine({ root: { ref: '@r', role: 'root', children: [{ ref: '@l', role: 'list', children: [row(1, '사과'), row(2, '배')] }] } });
    const screen = createScreen(engine, { timeoutMs: FAIL_MS, pollMs: POLL_MS });
    await screen.getByRole('button', { name: '담기', near: { label: '배', up: 1 } }).tap();
    expect(engine.performed).toEqual([{ ref: '@b2', action: 'tap' }]);
  });
});

// MobAI 의 scroll(to_element)에서: 화면 밖 노드는 Android 트리에 아예 없어(헬퍼가 안 보이는 노드를 뺀다) 기다리기만 하면 영영 못 찾았다
describe('scrollIntoView 는 화면 밖을 스크롤해 찾는다', () => {
  /** 한 화면에 3개씩 보이는 목록(행 0..n-1). scroll 한 번에 2개씩 밀린다 */
  function feed(rows: string[], opts: { start?: number; timeoutMs?: number; more?: () => string[] } = {}) {
    let at = opts.start ?? 0;
    const all = [...rows];
    const draw = (): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
      { ref: '@menu', role: 'list', testId: 'menu', rect: { x: 0, y: 0, width: 1000, height: 100 }, children: [{ ref: '@m0', role: 'button', name: '메뉴', rect: { x: 0, y: 0, width: 100, height: 100 } }] },
      { ref: '@l', role: 'list', testId: 'feed', rect: { x: 0, y: 200, width: 1000, height: 1800 }, children: all.slice(at, at + 3).map((name, i) => ({ ref: `@i${i}`, role: 'button', name, rect: { x: 0, y: 200 + i * 600, width: 1000, height: 600 } })) },
    ] });
    const engine = new FakeEngine({ root: draw(), onScroll: (node, arg) => {
      if (node.testId !== 'feed') return undefined;
      at = Math.max(0, Math.min(Math.max(0, all.length - 3), at + (arg?.startsWith('up') ? -2 : 2)));
      return draw();
    } });
    const grow = (more: string[]) => { all.push(...more); };
    /** 밀지 않아도 도착한 내용이 화면에 보인다(로딩 끝) */
    const arrive = (more: string[]) => { grow(more); engine.setRoot(draw()); };
    return { engine, grow, arrive, screen: createScreen(engine, { timeoutMs: opts.timeoutMs ?? FAIL_MS, pollMs: POLL_MS }) };
  }
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `상품 ${i}`);

  it('목록을 천천히 밀어 찾은 뒤 그 노드를 scroll_to 한다', async () => {
    const { engine, screen } = feed(rows(12));
    await screen.getByRole('button', { name: '상품 9', exact: true }).scrollIntoView();
    expect(engine.performed.at(-1)!.action).toBe('scroll_to');
    const scrolls = engine.performed.slice(0, -1);
    expect(scrolls.length).toBeGreaterThan(1);
    expect(new Set(scrolls.map((p) => `${p.ref} ${p.action} ${p.arg}`))).toEqual(new Set(['@l scroll down:slow']));
  });

  it('이미 화면에 있으면 밀지 않는다', async () => {
    const { engine, screen } = feed(rows(12));
    await screen.getByRole('button', { name: '상품 1', exact: true }).scrollIntoView();
    expect(engine.performed.map((p) => p.action)).toEqual(['scroll_to']);
  });

  it('direction up 과 container 를 고를 수 있다', async () => {
    const { engine, screen } = feed(rows(12), { start: 9 });
    await screen.getByRole('button', { name: '상품 0', exact: true }).scrollIntoView({ direction: 'up', container: screen.getByTestId('feed') });
    expect(engine.performed[0]).toEqual({ ref: '@l', action: 'scroll', arg: 'up:slow' });
  });

  it('끝까지 밀어도 없으면 몇 번 밀었고 끝이었는지 적은 not-found', async () => {
    const { screen } = feed(rows(6));
    const e = await failure(screen.getByText('없는 것').scrollIntoView());
    expect(e.code).toBe('not-found');
    expect(e.message).toMatch(/3번 .*끝/);
  });

  it('maxScrolls 를 넘기면 멈춘다', async () => {
    const { engine, screen } = feed(rows(100));
    const e = await failure(screen.getByText('없는 것').scrollIntoView({ maxScrolls: 3 }));
    expect(e.code).toBe('not-found');
    expect(engine.performed.filter((p) => p.action === 'scroll')).toHaveLength(3);
  });

  it('끝에서 늦게 붙는 내용(무한 스크롤)은 기한까지 기다렸다가 이어서 찾는다', async () => {
    const { engine, grow, screen } = feed(rows(4), { timeoutMs: WAIT_MS });
    setTimeout(() => grow(['추가 0', '추가 1', '추가 2']), APPEAR_AFTER_MS);
    await screen.getByRole('button', { name: '추가 2' }).scrollIntoView({ maxScrolls: 100 });
    expect(engine.performed.at(-1)!.action).toBe('scroll_to');
  });

  it('화면이 뜨는 중이면 밀지 않고 기다린다: 미는 사이 도착한 목록의 앞쪽을 지나치지 않게', async () => {
    const { engine, arrive, screen } = feed([], { timeoutMs: WAIT_MS });
    setTimeout(() => arrive(rows(12)), 100);
    await screen.getByRole('button', { name: '상품 0', exact: true }).scrollIntoView();
    expect(engine.performed.map((p) => p.action)).toEqual(['scroll_to']);
  });

  it('위로 찾다 끝에 닿으면 더 밀지 않는다(당겨서 새로고침)', async () => {
    const { engine, screen } = feed(rows(6), { timeoutMs: 600 });
    expect((await failure(screen.getByText('없는 것').scrollIntoView({ direction: 'up' }))).message).toMatch(/끝/);
    expect(engine.performed.filter((p) => p.action === 'scroll')).toHaveLength(1);
  });

  it('찾는 것이 둘이면 ambiguous', async () => {
    const { screen } = feed(['가', '나', '다', '담기', '담기', '담기']);
    expect((await failure(screen.getByRole('button', { name: '담기' }).scrollIntoView())).code).toBe('ambiguous');
  });
});

describe('시스템 알림창이 떠 있으면 실패 사유에 적는다', () => {
  const alert: SemanticNode = { ref: '@s1', role: 'dialog', testId: 'system-alert', name: '저전력 모드', children: [{ ref: '@s2', role: 'button', name: '닫기' }, { ref: '@s3', role: 'button', name: '로그인' }] };
  const covered = () => new FakeEngine({ root: { ...LOGIN_SCREEN, children: [alert, ...(LOGIN_SCREEN.children ?? [])] } });
  const WHY = /시스템 알림창이 떠 있음: "저전력 모드"\(버튼: 닫기, 로그인\)/;

  it('찾지 못함·둘 이상·스크롤로 찾지 못함', async () => {
    const screen = createScreen(covered(), { timeoutMs: FAIL_MS, pollMs: POLL_MS });
    expect(await failure(screen.getByText('환영합니다').tap())).toMatchObject({ code: 'not-found', message: expect.stringMatching(WHY) });
    expect(await failure(screen.getByRole('button', { name: '로그인' }).tap())).toMatchObject({ code: 'ambiguous', message: expect.stringMatching(WHY) });
    expect(await failure(screen.getByText('환영합니다').scrollIntoView({ maxScrolls: 1 }))).toMatchObject({ code: 'not-found', message: expect.stringMatching(WHY) });
  });

  it('expect 의 실패에도 적고, 알림창이 없으면 적지 않는다', async () => {
    const o = { timeoutMs: FAIL_MS, pollMs: POLL_MS };
    await expect(expectOn(createScreen(covered(), o).getByText('환영합니다'), o).toBeVisible()).rejects.toThrow(WHY);
    await expect(expectOn(createScreen(loginScenario(), o).getByText('환영합니다'), o).toBeVisible()).rejects.toThrow(/^(?!.*시스템 알림창)/);
  });
});
