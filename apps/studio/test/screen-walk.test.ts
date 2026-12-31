// @vitest-environment node
// 화면 그래프의 화면에서 세션 시작(studio-graph 06): 가짜 상점 앱에서 길을 따라가고, 도착을 확인하고, 못 가면 목표를 시작하지 않는다. 모델은 대본 실행기다.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import { EngineError, SYSTEM_ALERT_TEST_ID } from '@sinclair/protocol';
import type { GraphElement, GraphScreen, ScreenGraph, SemanticNode } from '@sinclair/protocol';
import { readScreenGraph } from '@sinclair/screen-graph';
import { scriptedExecutor } from '@sinclair/agent';
import { runTests } from '@sinclair/runner';
import { createSessionManager } from '../src/worker/sessions.ts';
import { graphStart, walkToScreen } from '../src/worker/screen-walk.ts';
import { exportTest } from '../src/shared/export.ts';
import type { SessionEvent } from '../src/shared/studio-ipc.ts';
import { ReaderEngine, readerGraph, tabbedGraph } from '../../../packages/screen-graph/test/reader.ts';
import { change, shop, ShopEngine, shopGraphText, type Shop } from '../../../packages/screen-graph/test/shop.ts';

const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('; '));
const graph = read.value;
const idOf = (title: string): string => graph.screens.find((s) => s.title === title)!.id;
const FAST = { waitMs: 200, passMs: 100 };
/** 첫 실행 안내(관심사 고르기)를 지난 앱: 다시 띄우면 홈부터 뜬다 */
const used = (app: Shop = shop()): ShopEngine => Object.assign(new ShopEngine(app), { firstRun: false });
const go = (engine: FakeEngine, title: string, g = graph) => walkToScreen(engine, graphStart(g, g.screens.find((s) => s.title === title)!.id), FAST);

describe('graphStart', () => {
  it('다시 띄우면 뜨는 화면에서 떠난다: 첫 실행 안내로는 갈 수 없고, 다른 화면의 길에도 안내가 없다', () => {
    expect(() => graphStart(graph, idOf('관심사 고르기'))).toThrow('기록된 길이 없음');
    expect(graphStart(graph, idOf('주문 내역')).path.steps.map((s) => s.label)).toEqual(['내 정보', '주문 내역']);
  });
  it('기기를 건드리기 전에 거절한다: 다른 플랫폼, 앱 id 없음, 없는 화면, 누르지 않을 버튼', () => {
    const orders = idOf('주문 내역');
    expect(() => graphStart(graph, orders, { platform: 'ios' })).toThrow('이 그래프는 android');
    expect(() => graphStart({ ...graph, app: { platform: 'android' } }, orders)).toThrow('앱 id');
    expect(() => graphStart(graph, 's99')).toThrow('그래프에 없는 화면');
    expect(() => graphStart(graph, orders, { avoid: ['내 정보'] })).toThrow('누르지 않을 버튼');
  });
});

describe('walkToScreen', () => {
  it('갈 수 있는 모든 화면에 도착한다', async () => {
    for (const s of graph.screens.filter((x) => x.title !== '관심사 고르기')) {
      const engine = used();
      const from = await go(engine, s.title);
      expect([from.screen, engine.sessionCalls], s.title).toEqual([s.id, ['restart']]); // 데이터를 지우지 않는다
    }
  });

  it('버튼 하나가 없어진 화면에도 도착한 것으로 본다', async () => {
    const engine = used(change(shop(), 'me', (n) => !n.children?.some((c) => c.text === '주문 내역')));
    expect((await go(engine, '내 정보')).title).toBe('내 정보');
  });

  it('버튼이 다른 화면으로 가면 도착하지 않은 것이고, 지금 어디인지 말한다', async () => {
    const engine = used(change(shop(), 'me', (n) => { if (n.go === 'orders') n.go = 'alarms'; }));
    await expect(go(engine, '주문 내역')).rejects.toThrow('마지막 단계까지 눌렀지만 ‘주문 내역’ 화면이 나오지 않았어요. 지금은 ‘알림 설정’ 화면이에요');
  });

  it('가는 길의 버튼이 없으면 몇 번째에서 멈췄는지 말한다', async () => {
    const engine = used(change(shop(), 'me', (n) => !n.children?.some((c) => c.text === '주문 내역')));
    await expect(go(engine, '주문 내역')).rejects.toThrow('2단계 중 2번째인 ‘주문 내역’에서 멈췄어요. 이 버튼이 화면에 없어요. 지금은 ‘내 정보’ 화면이에요');
  });

  it.each([
    [new EngineError('not-actionable', '{ role="text" } 는 가려짐: @e11 text "주문 내역"'), '버튼이 가려졌거나 꺼져 있어 눌러지지 않아요'],
    [new EngineError('ambiguous', '{ role="text" } 에 맞는 노드가 2개: @e11, @e12. nth/first/testId/exact 로 좁히세요'), '똑같은 버튼이 여러 개라 어느 것인지 알 수 없어요'],
    [new EngineError('device-error', 'uiautomator dump 실패(exit 137)'), '기기가 답하지 않아요. 연결과 화면 잠금을 확인해 주세요'],
  ])('엔진이 한 말(질의, ref)은 까닭에 보이지 않고 cause 에만 남는다: %s', async (failure, why) => {
    const engine = used(), perform = engine.perform.bind(engine);
    let taps = 0;
    engine.perform = async (...a) => { if (++taps === 2) throw failure; return perform(...a); };
    const err = await go(engine, '주문 내역').then(() => undefined, (e: Error) => e);
    expect(err!.message).toBe(`2단계 중 2번째인 ‘주문 내역’에서 멈췄어요. ${why}. 지금은 ‘내 정보’ 화면이에요`);
    expect(err!.message).not.toMatch(/role=|@e\d|nth|exit/);
    expect(err!.cause).toBe(failure);
  });

  it('알림창이 앱을 가렸으면 그렇다고 말한다', async () => {
    const engine = used(), tree = engine.observe.bind(engine);
    engine.observe = async (o) => { const x = await tree(o); return { ...x, root: { ...x.root, children: [{ ref: '@a', role: 'dialog', testId: SYSTEM_ALERT_TEST_ID, name: '업데이트' }] } }; };
    await expect(go(engine, '주문 내역')).rejects.toThrow('기기에 뜬 알림창이 앱을 가리고 있어요. 기기에서 먼저 눌러 주세요');
  });

  it('글자를 넣고 Enter 로 넘어가는 이동은 Enter 까지 한다', async () => {
    const find = { testId: 'q' }, box: SemanticNode = { ref: '@q', role: 'textbox', testId: 'q' };
    const results: SemanticNode = { ref: '@', role: 'root', children: [{ ref: '@r', role: 'text', text: '찾은 결과' }] };
    class Search extends FakeEngine {
      override async perform(...a: Parameters<FakeEngine['perform']>): Promise<void> { await super.perform(...a); if (a[1] === 'press' && a[2] === 'Enter') this.setRoot(results); }
    }
    const engine = new Search({ root: { ref: '@', role: 'root', children: [box, { ref: '@t', role: 'text', text: '무엇을 찾나요' }] } });
    const el = (text: string): GraphElement => ({ key: text, role: 'text', text, find: { text, exact: true } });
    const scr = (id: string, title: string, s: Partial<GraphScreen>): GraphScreen => ({ id, title, depth: 0, visits: 1, fingerprints: [id], elements: [el(title)], actions: [], tried: [], ...s });
    const g: ScreenGraph = { schema: 'sg-1', app: { platform: 'fake', id: 'com.example.a' }, root: 's1', steps: 1, history: [{ launch: true, reset: false, arrived: 's1' }, { from: 's1', action: 'type:q', arrived: 's2' }],
      screens: [scr('s1', '무엇을 찾나요', { actions: [{ id: 'type:q', tool: 'type', label: '검색', find, text: '가방' }] }), scr('s2', '찾은 결과', {})], moves: [{ from: 's1', to: 's2', action: 'type:q', count: 1 }] };
    const from = await go(engine, '찾은 결과', g);
    expect(engine.typed.concat(engine.performed.filter((p) => p.action === 'press').map((p) => p.arg!))).toContain('Enter');
    expect(from.code).toEqual(["screen.getByTestId('q').type('가방'); // s2 찾은 결과", "screen.getByTestId('q').press('Enter');", "expect(screen.getByText('찾은 결과', { exact: true })).toBeVisible();"]);
  });
});

// 실기(Fold4)에서 여섯 화면 중 둘에 가지 못한 까닭을 지어낸 책 앱으로 되살린다
describe('탐색할 때와 상태가 달라진 앱', () => {
  const g = readerGraph();
  const walk = async (id: string, kept: boolean) => {
    const engine = new ReaderEngine(kept), labels: string[] = [];
    const from = await walkToScreen(engine, graphStart(g, id), { ...FAST, onStep: (_i, _n, label) => labels.push(label) });
    return { engine, from, labels };
  };
  it('담아 둔 것이 있든 없든 모든 화면에 도착한다', async () => {
    for (const kept of [true, false]) for (const s of g.screens) expect((await walk(s.id, kept)).from.title, `${s.id} ${kept}`).toBe(s.title);
  });
  it('다음 버튼을 바로 찾을 수 있으면 껐다 켜지 않는다: 사용자가 담아 둔 것이 그대로다', async () => {
    for (const kept of [true, false]) {
      const { engine, from, labels } = await walk('s7', kept);
      expect(engine.kept).toBe(kept);
      expect(labels).toEqual(['주제', '과학', '소설 고르기', '소설 고르기']);
      expect(from.code.join('\n')).not.toContain('담기'); // 내보낸 테스트에도 하지 않은 것은 없다
    }
  });

  it('탭이 탐색 때와 다른 화면을 열 수 있으면 다른 길로 간다', async () => {
    const g9 = tabbedGraph(), labels: string[] = [];
    const from = await walkToScreen(new ReaderEngine(true), graphStart(g9, 's9'), { ...FAST, onStep: (_i, _n, label) => labels.push(label) });
    expect([from.title, labels]).toEqual(['인물', ['주제', '역사', '인물 보기']]);
  });

  it('버튼이 기록과 다른 화면을 열면 앱을 다시 띄워 다른 길로 가고, 내보낼 코드에는 도착한 길만 남긴다', async () => {
    const engine = new ReaderEngine(true);
    engine.astray = [['shelf', '검색']];
    const from = await walkToScreen(engine, graphStart(g, 's3'), FAST);
    expect([from.title, engine.sessionCalls]).toEqual(['최근 검색어', ['restart', 'restart']]);
    expect(from.code.join('\n')).toContain('주제');
    expect(from.code.join('\n')).not.toMatch(/서재|검색'/);
    // 지나는 화면에서 어긋나도(누를 버튼이 없다) 어긋난 그 이동을 피한다
    const early = new ReaderEngine(true);
    early.astray = [['explore', '서재']];
    expect((await walkToScreen(early, graphStart(g, 's3'), FAST)).title).toBe('최근 검색어');
  });

  it('다른 길로도 못 가면 처음 막힌 까닭과 해 본 길의 수를 말하고, 누르지 않을 버튼이 있는 길은 해 보지 않는다', async () => {
    const engine = new ReaderEngine(true);
    engine.astray = [['shelf', '검색'], ['topics', '']];
    await expect(walkToScreen(engine, graphStart(g, 's3'), FAST)).rejects.toThrow('마지막 단계까지 눌렀지만 ‘최근 검색어’ 화면이 나오지 않았어요. 지금은 ‘소설’ 화면이에요. 다른 길까지 모두 2번 해 봤어요');
    const shy = new ReaderEngine(true);
    shy.astray = [['shelf', '검색']];
    await expect(walkToScreen(shy, graphStart(g, 's3', { avoid: ['주제'] }), FAST)).rejects.toThrow(/나오지 않았어요(?!.*다른 길)/);
    expect(shy.sessionCalls).toEqual(['restart']);
  });

  it('준비가 정말 필요하면 한다: 펼쳐야 나오는 버튼은, 밀어서 못 찾으면 위로 돌아와 펼친다', async () => {
    const name = (n: string): GraphElement => ({ key: n, role: 'button', name: n, does: ['tap'], find: { role: 'button', name: n, exact: true } });
    let open = false, low = false, arrived = false;
    const tree = (): SemanticNode => ({ ref: '@', role: 'root', children: arrived ? [{ ref: '@d', role: 'text', text: '숨은 곳' }] : [{ ref: '@list', role: 'list', children: [...(low ? [] : [{ ref: '@m', role: 'button', name: '더 보기' }]), { ref: `@t${low}`, role: 'text', text: low ? '아래' : '위' }, ...(open && low ? [{ ref: '@h', role: 'button', name: '숨은 메뉴' }] : [])] }] });
    const engine = new FakeEngine({ root: tree(), onTap: (n) => { if (n.name === '더 보기') open = true; else arrived = true; return tree(); }, onScroll: (_n, arg) => { low = !arg?.startsWith('up'); return tree(); } });
    const act = (id: string, e?: GraphElement) => ({ id, tool: e ? 'tap' as const : 'scroll' as const, label: e?.name ?? '스크롤', element: e?.key ?? 'list', ...(e?.find ? { find: e.find } : {}) });
    const scr = (id: string, title: string, s: Partial<GraphScreen>): GraphScreen => ({ id, title, depth: 0, visits: 1, fingerprints: [id], elements: [{ key: title, role: 'text', text: title, find: { text: title, exact: true } }], actions: [], tried: [], ...s });
    const g2: ScreenGraph = {
      schema: 'sg-1', app: { platform: 'fake', id: 'com.example.b' }, root: 's1', steps: 3, moves: [{ from: 's1', to: 's2', action: 'hidden', count: 1 }],
      history: [{ launch: true, reset: false, arrived: 's1' }, { from: 's1', action: 'more', arrived: 's1' }, { from: 's1', action: 'scroll', arrived: 's1' }, { from: 's1', action: 'hidden', arrived: 's2' }],
      screens: [scr('s1', '위', { elements: [name('더 보기'), { key: 'list', role: 'list', does: ['scroll'] }], actions: [act('more', name('더 보기')), act('scroll'), act('hidden', name('숨은 메뉴'))] }), scr('s2', '숨은 곳', {})],
    };
    const labels: string[] = [];
    expect((await walkToScreen(engine, graphStart(g2, 's2'), { ...FAST, onStep: (_i, _n, l) => labels.push(l) })).title).toBe('숨은 곳');
    expect(labels).toEqual(['더 보기', '숨은 메뉴', '숨은 메뉴']);
  });
});

function setup(engine: ShopEngine, onEvent: (id: string, e: SessionEvent) => void = () => {}) {
  const events: SessionEvent[] = [];
  const executor = scriptedExecutor([{ name: 'done', input: { summary: '봤음' } }]);
  let finish!: (e: Extract<SessionEvent, { type: 'done' }>['result']) => void;
  const done = new Promise<Extract<SessionEvent, { type: 'done' }>['result']>((r) => { finish = r; });
  const m = createSessionManager({ engineFor: async () => engine, agent: async () => ({ executor }), emit: (id, e) => { events.push(e); onEvent(id, e); if (e.type === 'done') finish(e.result); }, walk: FAST });
  return { m, events, executor, done };
}

describe('세션을 화면에서 시작', () => {
  it('가는 걸음 → 턴 → 끝. 모델이 처음 보는 것은 고른 화면이다', async () => {
    const { m, events, executor, done } = setup(used());
    await m.start('D', '최근 주문을 본다', { from: graphStart(graph, idOf('주문 내역')) });
    expect(m.busy()).toBe(true);
    const r = await done;
    expect(events.map((e) => (e.type === 'walk' ? `${e.step}/${e.total} ${e.label}` : e.type))).toEqual(['1/2 내 정보', '2/2 주문 내역', 'turn', 'done']);
    expect(executor.requests[0]!.observation).toContain('최근 주문이 없어요');
    expect(r).toMatchObject({ ok: true, freshStart: true, from: { app: graph.app.id, title: '주문 내역' } });
    expect(m.busy()).toBe(false);
  });

  it('도착하지 못하면 모델을 부르지 않고 실패로 끝난다', async () => {
    const { m, executor, done } = setup(used(change(shop(), 'me', (n) => { if (n.go === 'orders') n.go = 'alarms'; })));
    await m.start('D', '최근 주문을 본다', { from: graphStart(graph, idOf('주문 내역')) });
    expect(await done).toMatchObject({ ok: false, modelCalls: 0, reason: expect.stringContaining('화면이 나오지 않았어요') });
    expect(executor.requests).toHaveLength(0);
  });

  it('가는 중에 중지하면 더 누르지 않고 목표도 시작하지 않는다', async () => {
    const engine = used();
    const { m, executor, done } = setup(engine, (id, e) => { if (e.type === 'walk' && e.step === 2) void m.stop(id); });
    await m.start('D', '최근 주문을 본다', { from: graphStart(graph, idOf('주문 내역')) });
    expect(await done).toMatchObject({ ok: false, reason: '중지됨' });
    expect(engine.performed.filter((p) => p.action === 'tap')).toHaveLength(1);
    expect(executor.requests).toHaveLength(0);
  });
});

describe('화면에서 시작한 세션 내보내기', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; });
  it('내보낸 테스트도 같은 길로 그 화면까지 간 뒤 시작한다', async () => {
    const { m, done } = setup(used());
    await m.start('D', '알림을 본다', { from: graphStart(graph, idOf('알림 설정')) });
    const code = exportTest({ goal: '알림을 본다', turns: [], judgments: [], result: await done }, { style: 'natural', testName: '알림', appId: 'com.example.other' });
    expect(code).toContain(`await app.restart('${graph.app.id}');\n  await screen.`); // 툴바의 앱이 아니라 그래프의 앱
    expect(code.indexOf('toBeVisible')).toBeLessThan(code.indexOf("agent.act('알림을 본다')"));
    dir = fs.mkdtempSync(path.join(import.meta.dirname, '.walk-'));
    const file = path.join(dir, 'exported.sinclair.ts');
    fs.writeFileSync(file, code);
    const executor = scriptedExecutor([{ name: 'done', input: { summary: '봤음' } }]);
    const report = await runTests([file], { engine: used(), timeoutMs: 500, agent: { executor } });
    expect(report.tests.map((t) => [t.name, t.result, t.error])).toEqual([['알림', 'passed', undefined]]);
    expect(executor.requests[0]!.observation).toContain('알림 설정');
  });
});
