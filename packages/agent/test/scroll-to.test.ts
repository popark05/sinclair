// 찾아서 스크롤하는 툴(mobai-adoption 02): 모델 호출 하나로 화면 밖 항목까지 간다. 녹화는 찾을 글자를 남기고 재생이 같은 찾기를 한다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import { CACHE_SCHEMA, EngineError, parseCacheEntry, type CacheEntry, type SemanticNode } from '@sinclair/protocol';
import { ACTIONS, EXPLORE_ACTIONS, replayRecording, runAct, runExplore, scriptedExecutor, type ToolCall } from '../src/index.ts';

const DETAIL: SemanticNode = { ref: '@d', role: 'root', children: [{ ref: '@d1', role: 'text', text: '항목 화면' }] };
/** 한 화면에 3개씩 보이는 목록. scroll 한 번에 2개씩 밀린다. extra 는 목록 밖에 늘 보이는 것 */
function feed(rows: string[], opts: { start?: number; extra?: SemanticNode[] } = {}) {
  let at = opts.start ?? 0;
  const draw = (): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
    ...(opts.extra ?? []),
    { ref: '@l', role: 'list', rect: { x: 0, y: 200, width: 1000, height: 1800 }, children: rows.slice(at, at + 3).map((name, i) => ({ ref: `@i${i}`, role: 'button', name, rect: { x: 0, y: 200 + i * 600, width: 1000, height: 600 } })) },
  ] });
  return new FakeEngine({ root: draw(), onTap: () => DETAIL, onScroll: (_n, arg) => { at = Math.max(0, Math.min(Math.max(0, rows.length - 3), at + (arg?.startsWith('up') ? -2 : 2))); return draw(); } });
}
const rows = (n: number) => Array.from({ length: n }, (_, i) => `설정 ${String.fromCharCode(65 + i)}`);
const find = (label: string, direction = 'down'): ToolCall => ({ name: 'scroll_to', input: { label, direction } });
const done: ToolCall = { name: 'done', input: { summary: '보임' } };
const scrollsOf = (e: FakeEngine) => e.performed.filter((p) => p.action === 'scroll');

// 끝에서 늦게 붙는 내용을 3초씩 기다리는 경우가 있어 함께 돌린다(엔진이 서로 다르다)
describe.concurrent('scroll_to', () => {
  it('한 번 불러 목록 아래의 항목까지 천천히 밀고, 몇 번 밀어 무엇을 찾았는지 알려 준다', async () => {
    const engine = feed(rows(12));
    const exec = scriptedExecutor([find('설정 J'), { name: 'tap', input: { ref: '@i1' } }, done]);
    const r = await runAct(engine, '설정 J 를 연다', { executor: exec });
    expect(r).toMatchObject({ ok: true, modelCalls: 3 });
    expect(new Set(scrollsOf(engine).map((p) => `${p.ref} ${p.arg}`))).toEqual(new Set(['@l down:slow']));
    expect(engine.performed.at(-2)!.action).toBe('scroll_to');
    expect(r.history[0]).toMatchObject({ result: 'ok', detail: expect.stringMatching(/\d번 밀어.*button "설정 J"/) });
  });

  it('녹화에 찾을 글자와 방향이 남고, 재생은 목록이 길어져도 같은 글자까지 간다', async () => {
    const r = await runAct(feed(rows(12)), '설정 J 를 연다', { executor: scriptedExecutor([find('설정 J'), (await locate(feed(rows(12)), '설정 J')), done]) });
    expect(r.recording!.actions).toEqual([{ tool: 'scroll_to', text: '설정 J', direction: 'down', summary: 'scroll_to "설정 J" down' }, expect.objectContaining({ tool: 'tap', target: { role: 'button', label: '설정 J' } })]);
    const entry = { schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {}, ...r.recording! } as CacheEntry;
    expect(parseCacheEntry(entry).ok).toBe(true);
    const longer = feed(['새 항목 1', '새 항목 2', '새 항목 3', '새 항목 4', '새 항목 5', ...rows(12)]);
    expect(await replayRecording(longer, entry, { goal: '설정 J 를 연다', quietMs: 0 })).toMatchObject({ outcome: 'replayed', executed: 2 });
  });

  it('재생에서 끝까지 봐도 없으면 그 자리에서 멈춘다(이어받기)', async () => {
    const entry: CacheEntry = { schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {}, actions: [{ tool: 'scroll_to', text: '없는 항목', direction: 'down', summary: 'scroll_to "없는 항목" down' }], end: { anchors: [] } };
    expect(await replayRecording(feed(rows(4)), entry, { goal: 'x' })).toMatchObject({ outcome: 'missed', reason: expect.stringMatching(/scroll_to "없는 항목".*끝까지/) });
  }, 15_000);

  it('끝까지 봐도 없으면 not-found 로 돌려주고, 다른 글자로 다시 찾는 것은 같은 호출의 반복이 아니다', async () => {
    const exec = scriptedExecutor([find('가'), find('나'), find('다'), find('설정 D'), done]);
    const r = await runAct(feed(rows(4)), '찾는다', { executor: exec });
    expect(r.ok).toBe(true);
    expect(r.history.slice(0, 3).map((h) => h.result)).toEqual(['error', 'error', 'error']);
    expect(r.history[0]!.detail).toMatch(/not-found: .*끝까지/);
  }, 20_000);

  it('정확히 같은 글자를 부분 일치보다 먼저 고른다', async () => {
    const engine = feed(['설정 C 도움말', '설정 C', '설정 D']);
    await ACTIONS.scroll_to.run(engine, { label: '설정 C', direction: 'down' }, {});
    expect(engine.performed).toEqual([{ ref: '@i1', action: 'scroll_to' }]);
  });

  it('검색 칸에 담긴 같은 글자는 찾은 것이 아니다', async () => {
    const engine = feed(rows(12), { extra: [{ ref: '@q', role: 'textbox', text: '설정 J', value: '설정 J' }] });
    await ACTIONS.scroll_to.run(engine, { label: '설정 J', direction: 'down' }, {});
    expect(scrollsOf(engine).length).toBeGreaterThan(1);
  });

  it('목록이 나란히 둘이면(펼친 폴더블) 넓은 쪽을 다 본 뒤 옆 목록에서도 찾는다', async () => {
    let at = 0;
    const left = rows(10);
    const draw = (): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1800, height: 2000 }, children: [
      { ref: '@left', role: 'list', rect: { x: 0, y: 0, width: 740, height: 2000 }, children: left.slice(at, at + 3).map((name, i) => ({ ref: `@i${i}`, role: 'button', name })) },
      { ref: '@right', role: 'scrollable', rect: { x: 740, y: 0, width: 1060, height: 2000 }, children: [{ ref: '@in', role: 'list', rect: { x: 740, y: 100, width: 1060, height: 1900 }, children: [{ ref: '@x', role: 'text', text: '상세' }] }] },
    ] });
    const engine = new FakeEngine({ root: draw(), onScroll: (n) => { if (n.ref !== '@left') return undefined; at = Math.min(left.length - 3, at + 2); return draw(); } });
    const t0 = Date.now();
    await expect(ACTIONS.scroll_to.run(engine, { label: '설정 J', direction: 'down' }, {})).resolves.toMatch(/밀어 찾음/);
    expect(Date.now() - t0).toBeLessThan(2_500); // 넓은 쪽 끝에서 늦게 붙는 내용을 기다리지(3초) 않고 넘어간다
    expect(new Set(scrollsOf(engine).map((p) => p.ref))).toEqual(new Set(['@right', '@left'])); // 겹친 안쪽 목록은 같은 자리라 따로 보지 않는다
  });

  it('나란한 목록 어디에도 없으면 넓은 쪽으로 돌아와 늦게 붙는 내용을 기다린다', async () => {
    const pane = (ref: string, x: number, width: number, name: string): SemanticNode => ({ ref, role: 'list', rect: { x, y: 0, width, height: 2000 }, children: [{ ref: `${ref}1`, role: 'text', text: name }] });
    const draw = (right: string): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1800, height: 2000 }, children: [pane('@left', 0, 740, '메뉴'), pane('@right', 740, 1060, right)] });
    const engine = new FakeEngine({ root: draw('불러오는 중') });
    setTimeout(() => engine.setRoot(draw('늦은 항목')), 1_800);
    await expect(ACTIONS.scroll_to.run(engine, { label: '늦은 항목', direction: 'down' }, {})).resolves.toMatch(/찾음/);
  });

  // 실기 iPhone 네이버 지도(screen-vision 18): 화면 밖 카드의 돌아가는 리뷰 문구가 먼저 걸렸고, 카드를 미는 사이 다른 문구로 바뀌었다
  it('찾은 것이 보이게 하는 사이 사라지면 포기하지 않고 이어서 찾는다', async () => {
    const rotating: SemanticNode[] = [{ ref: '@q', role: 'text', text: '설정 J 근처 맛집', rect: { x: 1200, y: 20, width: 400, height: 60 } }];
    const engine = feed(rows(10), { extra: rotating });
    const perform = engine.perform.bind(engine);
    engine.perform = async (ref, action, arg) => {
      if (ref === '@q') { rotating.length = 0; engine.setRoot({ ...(await engine.observe()).root, children: (await engine.observe()).root.children!.filter((c) => c.ref !== '@q') }); throw new EngineError('not-found', '스크롤하는 사이 사라진 노드: @q', { ref }); }
      return perform(ref, action, arg);
    };
    await expect(ACTIONS.scroll_to.run(engine, { label: '설정 J', direction: 'down' }, {})).resolves.toMatch(/밀어 찾음: button "설정 J"/);
  });

  it('찾을 때마다 사라지면 몇 번 만에 그만두고, 다른 글자로 찾으라고 알려 준다', async () => {
    const engine = feed(rows(4), { extra: [{ ref: '@q', role: 'text', text: '오늘의 특가', rect: { x: 1200, y: 20, width: 400, height: 60 } }] });
    const perform = engine.perform.bind(engine);
    let tries = 0;
    engine.perform = async (ref, action, arg) => { if (ref === '@q') { tries++; throw new EngineError('not-found', '사라짐', { ref }); } return perform(ref, action, arg); };
    await expect(ACTIONS.scroll_to.run(engine, { label: '오늘의 특가', direction: 'down' }, {})).rejects.toMatchObject({ code: 'not-found', message: expect.stringMatching(/스스로 바뀌는.*다른 글자/) });
    expect(tries).toBe(3);
  });

  it('빈 글자는 거부한다(모든 항목과 맞는다)', async () => {
    await expect(ACTIONS.scroll_to.run(feed(rows(4)), { label: '  ', direction: 'down' }, {})).rejects.toMatchObject({ code: 'not-actionable' });
  });

  it('미는 도중 중지하면 바로 멈춘다', async () => {
    const engine = feed(Array.from({ length: 200 }, (_, i) => `행 ${i}`));
    const stop = new AbortController();
    const perform = engine.perform.bind(engine);
    engine.perform = async (...a) => { await perform(...a); if (scrollsOf(engine).length === 2) stop.abort(); };
    expect(await runAct(engine, '찾는다', { executor: scriptedExecutor([find('없는 것'), done]), signal: stop.signal })).toMatchObject({ ok: false, reason: '중지됨' });
    expect(scrollsOf(engine)).toHaveLength(2);
  });

  it('찾은 글자가 개인정보면 그 act 는 녹화하지 않는다', async () => {
    const r = await runAct(feed([...rows(6), 'user@example.com']), 'user@example.com 을 찾는다', { executor: scriptedExecutor([find('user@example.com'), done]) });
    expect(r).toMatchObject({ ok: true, notRecorded: 'leak' });
    expect(r.recording).toBeUndefined();
  });

  it('탐색에서도 쓰고, 재현 단계에 무엇을 찾았는지 남는다', async () => {
    expect(EXPLORE_ACTIONS).toHaveProperty('scroll_to');
    const r = await runExplore(feed(rows(12)), '둘러본다', { executor: scriptedExecutor([find('설정 J'), { name: 'report_finding', input: { kind: 'issue', severity: 'low', summary: '문구', expected: '바름' } }, { name: 'end_exploration', input: { assessment: '봄' } }]), budget: { maxTurns: 5, timeoutMs: 30_000 } });
    expect(r.findings[0]!.steps).toEqual(['scroll_to "설정 J" down']);
  });
});

/** 그 글자까지 민 뒤 그 행을 탭하는 호출 */
async function locate(engine: FakeEngine, label: string): Promise<ToolCall> {
  await ACTIONS.scroll_to.run(engine, { label, direction: 'down' }, {});
  return { name: 'tap', input: { ref: (await engine.locate({ name: label }))[0]!.ref } };
}
