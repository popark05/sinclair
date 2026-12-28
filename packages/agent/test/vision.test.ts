// 그림을 모델에 보내는 때와 막는 때(screen-vision 05·06). 막는 규칙은 실행기에 간 요청으로 본다: 그림이 0번이어야 한다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import type { Observation, ObserveOptions, SemanticNode } from '@sinclair/protocol';
import { decodePng, encodePng, fitImage, judgeAssert, judgeWaitFor, pictureSummary, prepareImage, runAct, runExplore, scriptedExecutor, SecretBox, type ActOptions, type StepExecutor, type ToolCall } from '../src/index.ts';

const APP = 'com.example.app';
const paint = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Uint8Array => {
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 3; rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2]; }
  return encodePng(rgb, w, h);
};
const SHOT = paint(40, 80, (x, y) => [x * 6, y * 3, 128]);
const rect = (y: number) => ({ x: 0, y, width: 40, height: 10 });
const screen = (...children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 40, height: 80 }, children });
const button = (ref: string, name: string | undefined, y: number): SemanticNode => ({ ref, role: 'button', ...(name ? { name } : {}), rect: rect(y) });
const PLAIN = screen(button('@a', '저장', 0), button('@b', '취소', 20));
/** 이름 없는 버튼이 있어 그림이 필요한 화면 */
const ICON = screen(button('@a', '저장', 0), button('@b', '취소', 20), button('@i', undefined, 40));

function engineOf(root: SemanticNode, change: (o: Observation, options: ObserveOptions | undefined, n: number) => Observation = (o) => o) {
  const engine = new FakeEngine({ root });
  const observe = engine.observe.bind(engine);
  let n = 0;
  const asked: Array<ObserveOptions | undefined> = [];
  engine.observe = async (o) => {
    asked.push(o);
    const obs = await observe(o);
    return change({ ...obs, ...(o?.pixels ? { pixels: SHOT, atomic: true } : {}), ...(o?.foreground ? { foreground: { app: APP, keyboardShown: false } } : {}) }, o, n++);
  };
  return { engine, asked };
}
const tap = (ref: string): ToolCall => ({ name: 'tap', input: { ref } });
const look: ToolCall = { name: 'look', input: {} };
const done: ToolCall = { name: 'done', input: { summary: '됨' } };
const on = { apps: [APP], act: true };
async function act(engine: FakeEngine, script: ToolCall[], opts: Omit<Partial<ActOptions>, 'vision'> & { vision?: ActOptions['vision'] | false } = {}, goal = '목표') {
  const executor = scriptedExecutor(script);
  const { vision = on, ...rest } = opts;
  const r = await runAct(engine, goal, { executor, ...(vision ? { vision } : {}), ...rest });
  return { r, requests: executor.requests, sent: executor.requests.map((q) => q.pixels !== undefined) };
}

/** 탐색(look 이 있는 쪽) */
async function explore(engine: FakeEngine, script: ToolCall[]) {
  const executor = scriptedExecutor([...script, { name: 'end_exploration', input: { assessment: '끝' } }]);
  const r = await runExplore(engine, '목표', { executor, budget: { maxTurns: 10, timeoutMs: 5000 }, vision: { apps: [APP], explore: true } });
  const last = executor.requests.at(-1)!;
  return { r, history: last.history, sent: executor.requests.map((q) => q.pixels !== undefined), tools: executor.requests.map((q) => q.tools.some((t) => t.name === 'look')) };
}

describe('보낼 그림', () => {
  it('긴 변 1440 으로 줄이고 늘리지는 않는다. 그림 픽셀 → 기기 → 그림 왕복 오차는 1px 이하(세로·가로·펼친 폴더블·웹 배율)', () => {
    for (const [w, h, screenRect] of [[904, 2316, undefined], [2316, 904, undefined], [1856, 2160, undefined], [1600, 1200, { x: 0, y: 0, width: 800, height: 600 }]] as const) {
      const im = fitImage({ width: w, height: h }, screenRect);
      expect(Math.max(im.width, im.height)).toBe(1440);
      const area = screenRect ?? { width: w, height: h };
      expect(im.toDevice({ x: im.width, y: im.height })).toEqual({ x: area.width, y: area.height });
      for (const p of [{ x: 0, y: 0 }, { x: im.width - 1, y: im.height - 1 }, { x: 333, y: 517 }]) {
        const back = im.toImage(im.toDevice(p));
        expect(Math.abs(back.x - p.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.y - p.y)).toBeLessThanOrEqual(1);
      }
    }
    expect(prepareImage(SHOT)).toMatchObject({ width: 40, height: 80 });
  });

  it('줄인 색은 덮은 넓이의 평균이고, 비었거나 풀 수 없는 그림은 undefined', () => {
    const half = decodePng(prepareImage(paint(2880, 2, (x) => (x % 2 ? [200, 0, 0] : [0, 0, x < 1440 ? 100 : 0])))!.png)!;
    expect(half).toMatchObject({ width: 1440, height: 1 });
    expect([...half.data.subarray(0, 3)]).toEqual([100, 0, 50]);
    expect(prepareImage(paint(40, 80, () => [0, 0, 0]))).toBeUndefined();
    expect(prepareImage(new Uint8Array([0xff, 0xd8, 0xff]))).toBeUndefined();
  });
});

describe('그림을 보내는 때', () => {
  it('평범한 화면에서는 0번이고 화면도 더 읽지 않는다', async () => {
    const { engine, asked } = engineOf(PLAIN, (o, _opt, n) => (n >= 2 ? { ...o, root: screen(button('@a', '저장됨', 0), button('@b', '닫기', 20)) } : o));
    const { r, sent, requests } = await act(engine, [tap('@a'), done]);
    expect(r.ok).toBe(true);
    expect(sent).toEqual([false, false]);
    expect(asked.every((o) => !o?.pixels)).toBe(true);
    expect(r).not.toHaveProperty('pictures');
    expect(requests[0]!.vision).toBe(true);
    expect(requests.map((q) => q.tools.some((t) => t.name === 'look'))).toEqual([false, false]); // act 에는 look 이 없다
  });

  it('이름 없는 컨트롤, 조작 대상이 거의 없는 화면', async () => {
    const icon = await act(engineOf(ICON).engine, [done]);
    expect(icon.sent).toEqual([true]);
    expect(icon.r.pictures).toEqual([{ turn: 0, why: ['unnamed'], sent: { width: 40, height: 80, bytes: icon.requests[0]!.pixels!.byteLength } }]);
    const canvas = await act(engineOf(screen({ ref: '@w', role: 'webview', rect: rect(0) })).engine, [done]);
    expect(canvas.r.pictures![0]!.why).toEqual(['few-controls']);
  });

  it('앞 턴이 화면을 바꾸지 못했거나(진척 없음) 안전망에 막혔으면', async () => {
    const stuck = await act(engineOf(PLAIN).engine, [tap('@a'), done, done]); // 화면이 그대로라 첫 done 은 되묻는다(screen-vision 19)
    expect(stuck.sent).toEqual([false, true, false]);
    expect(stuck.r.pictures![0]!.why).toEqual(['stuck']);
    // 모델이 고른 뒤 실행 직전(두 번째 관찰)에 대상이 사라짐
    const gone = await act(engineOf(PLAIN, (o, _opt, n) => (n >= 1 ? { ...o, root: screen(button('@c', '열기', 0), button('@b', '취소', 20)) } : o)).engine, [tap('@a'), done]);
    expect(gone.r.history[0]!.guard).toBe('gone');
    expect(gone.r.pictures![0]!.why).toEqual(['guard']);
  });

  it('look(탐색에만): 다음 턴에 그림을 받고, 세 번까지이며, 기기를 움직이지 않는다. 툴 목록은 턴마다 같다', async () => {
    const { engine } = engineOf(PLAIN);
    const { history, sent, tools, r } = await explore(engine, [look, look, look, look]);
    expect(sent).toEqual([false, true, true, true, false]);
    expect(history.map((h) => h.result)).toEqual(['ok', 'rejected', 'rejected', 'rejected']);
    expect(tools.every(Boolean)).toBe(true);
    expect(engine.performed).toEqual([]);
    expect(r.actions).toEqual([]);
    expect((await act(engineOf(PLAIN).engine, [look, done])).r.history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/모르는 툴/) });
  });

  it('그림을 이미 받은 턴의 look 은 새 그림이 아니라 거부다. 다음 턴에도 그림이 이어져 그것을 보고 고를 수 있다', async () => {
    const { engine, asked } = engineOf(ICON);
    const { history, sent, r } = await explore(engine, [look, tap('@i')]);
    expect(history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/이미 함께 받았다/) });
    expect(sent.slice(0, 2)).toEqual([true, true]);
    expect(asked.filter((o) => o?.pixels).length).toBe(r.pictures!.length); // look 이 따로 찍지 않는다
  });

  it('실행기가 매 턴 원하면(SINCLAIR_AGENT_MODEL_PIXELS) 허용한 앱에서 매 턴', async () => {
    const inner = scriptedExecutor([done]);
    const r = await runAct(engineOf(PLAIN).engine, '목표', { executor: { ...inner, pixels: true }, vision: { apps: [APP] } });
    expect(inner.requests[0]!.pixels).toBeDefined();
    expect(r.pictures![0]!.why).toEqual(['always']);
  });

  it('그림 턴에 모델이 보는 트리는 그림과 짝인 것이다', async () => {
    const { engine } = engineOf(ICON, (o, opt) => (opt?.pixels ? { ...o, root: screen(button('@a', '새 저장', 0), button('@i', undefined, 40)) } : o));
    const { requests } = await act(engine, [done]);
    expect(requests[0]!.observation).toMatch(/새 저장/);
  });

  it('탐색·act·판정 스위치는 따로다. waitFor 는 그림을 쓰지 않는다', async () => {
    expect((await act(engineOf(ICON).engine, [done], { vision: { apps: [APP], explore: true, judge: true } })).sent).toEqual([false]);
    const ex = scriptedExecutor([{ name: 'end_exploration', input: { assessment: '끝' } }]);
    const r = await runExplore(engineOf(ICON).engine, '둘러보기', { executor: ex, budget: { maxTurns: 3, timeoutMs: 5000 }, vision: { apps: [APP], explore: true } });
    expect(ex.requests[0]!.pixels).toBeDefined();
    expect(r.pictures).toHaveLength(1);
    const seen: boolean[] = [];
    const judge: StepExecutor = { pixels: true, next: () => Promise.reject(new Error('x')), judge: async (q) => { seen.push(q.pixels !== undefined); return { answer: { pass: true, reason: '참' } }; } };
    const { pixels: _p, ...needed } = judge;
    expect((await judgeAssert(engineOf(ICON).engine, '참', { executor: needed, vision: { apps: [APP], judge: true } })).pictures).toHaveLength(1);
    await judgeAssert(engineOf(PLAIN).engine, '참', { executor: needed, vision: { apps: [APP], judge: true } });
    await judgeAssert(engineOf(ICON).engine, '참', { executor: needed, vision: on });
    await judgeWaitFor(engineOf(ICON).engine, '참', { executor: judge, vision: { apps: [APP], judge: true } });
    expect(seen).toEqual([true, false, false, false]);
  });
});

describe('그림을 막는 때: 실행기에 그림이 가지 않고 까닭이 남는다', () => {
  const withNode = (n: Partial<SemanticNode>): SemanticNode => screen(...ICON.children!, { ref: '@x', role: 'text', rect: rect(60), ...n });
  const shotOnly = (f: (o: Observation) => Observation) => (o: Observation, opt: ObserveOptions | undefined) => (opt?.pixels ? f(o) : o);
  const cases: Array<[string, string, ReturnType<typeof engineOf>, Partial<ActOptions>?]> = [
    ['비밀값이 있는 테스트', 'secret', engineOf(ICON), { secrets: new SecretBox([['QA_PIN', '482913']]) }],
    ['글 가림에 걸린 화면', 'redacted', engineOf(withNode({ text: 'qa@example.com' }))],
    ['가림을 꺼도 그림은 막는다', 'redacted', engineOf(withNode({ text: 'qa@example.com' })), { pii: false }],
    ['찍는 순간 나타난 개인정보', 'redacted', engineOf(ICON, shotOnly((o) => ({ ...o, root: withNode({ text: '010-1234-5678' }) })))],
    ['비밀번호 칸', 'secure-field', engineOf(withNode({ role: 'textbox', states: { secure: true } }))],
    ['화면 키보드', 'keyboard', engineOf(ICON, shotOnly((o) => ({ ...o, foreground: { app: APP, keyboardShown: true } })))],
    ['키보드를 모르고 입력 칸에 포커스', 'keyboard', engineOf(withNode({ role: 'textbox', states: { focused: true } }), shotOnly((o) => ({ ...o, foreground: { app: APP } })))],
    ['앞 화면 앱을 모름', 'app-unknown', engineOf(ICON, shotOnly((o) => ({ ...o, foreground: {} })))],
    ['허용하지 않은 앱', 'app-not-allowed', engineOf(ICON, shotOnly((o) => ({ ...o, foreground: { app: 'com.bank', keyboardShown: false } })))],
    ['함께 보이는 다른 앱(나란히 띄운 창·알림 창)', 'app-not-allowed', engineOf(withNode({ testId: 'com.chat:id/message' }))],
    ['빈 그림', 'bad-image', engineOf(ICON, shotOnly((o) => ({ ...o, pixels: paint(40, 80, () => [0, 0, 0]) })))],
    ['그림을 주지 않는 엔진', 'bad-image', engineOf(ICON, shotOnly(({ pixels: _p, ...o }) => o))],
    ['찍지 못함', 'capture-failed', engineOf(ICON, shotOnly(() => { throw new Error('캡처 실패'); }))],
  ];
  it.each(cases)('%s → %s', async (_name, why, { engine }, opts) => {
    const { r, sent } = await act(engine, [done], opts);
    expect(r.ok).toBe(true); // 글로 계속한다
    expect(sent).toEqual([false]);
    expect(r.pictures).toEqual([{ turn: 0, why: ['unnamed'], blocked: why }]);
  });

  it('그림과 트리의 순간이 다른 기기(atomic 아님): 뒤에 다시 읽은 트리가 다르거나 막을 것이 있으면 보내지 않는다. 숫자만 바뀐 것은 같은 화면', async () => {
    const later = (root: SemanticNode) => engineOf(ICON, (o, opt, n) => (opt?.pixels ? { ...o, atomic: false } : n === 2 ? { ...o, root } : o)).engine;
    expect((await act(later(ICON), [done])).sent).toEqual([true]);
    expect((await act(later(PLAIN), [done])).r.pictures![0]!.blocked).toBe('moved');
    expect((await act(later(withNode({ text: 'qa@example.com' })), [done])).r.pictures![0]!.blocked).toBe('redacted');
    const clock = (t: string) => screen(...ICON.children!, { ref: '@t', role: 'text', name: t, rect: rect(60) });
    const ticking = engineOf(clock('남은 시간 10초'), (o, opt, n) => (opt?.pixels ? { ...o, atomic: false } : n === 2 ? { ...o, root: clock('남은 시간 9초') } : o));
    expect((await act(ticking.engine, [done])).sent).toEqual([true]);
  });

  it('막힌 화면의 look 은 까닭과 함께 거부된다', async () => {
    const { r, history } = await explore(engineOf(PLAIN, shotOnly((o) => ({ ...o, foreground: { app: 'com.bank', keyboardShown: false } }))).engine, [look]);
    expect(history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/허용하지 않은 앱/) });
    expect(pictureSummary(r.pictures)).toBe('그림 막힘 1턴(app-not-allowed)');
  });
});

describe('그림과 녹화', () => {
  const form = (icon: boolean) => screen({ ref: '@m', role: 'textbox', name: '메모', rect: rect(0) }, button('@s', '저장', 20), ...(icon ? [button('@i', undefined, 40)] : []));
  const typing: ToolCall[] = [tap('@s'), { name: 'type', input: { ref: '@m', text: '77' } }, done];

  it('첫 그림 뒤부터는 목표에 없는 입력이 gap(pixels) 이다 — 그 턴에 그림이 없어도(지난 턴 기록을 타고 온다)', async () => {
    let first = true; // 첫 턴만 아이콘이 있는 화면
    const { engine } = engineOf(form(true), (o) => (first ? o : { ...o, root: screen(...form(false).children!, { ref: '@t', role: 'text', name: '저장됨', rect: rect(60) }) }));
    const perform = engine.perform.bind(engine);
    engine.perform = async (...a) => { first = false; return perform(...a); };
    const next = await act(engine, typing);
    expect(next.sent.slice(0, 2)).toEqual([true, false]);
    expect(next.r.recording!.gap?.reason).toBe('pixels');
    expect((await act(engineOf(form(true)).engine, typing, {}, '메모에 77 을 적는다')).r.recording!.gap).toBeUndefined(); // 목표에 적힌 값
  });

  it('그림을 보낸 적이 없으면(막힌 화면 포함) 녹화는 지금과 같다', async () => {
    const off = await act(engineOf(form(true)).engine, typing, { vision: false });
    const blocked = await act(engineOf(form(true), (o, opt) => (opt?.pixels ? { ...o, foreground: {} } : o)).engine, typing);
    expect(off.r.recording!.gap).toBeUndefined();
    expect(blocked.r.recording).toEqual(off.r.recording);
    expect(off.requests.every((q) => !('vision' in q) && !('pixels' in q))).toBe(true);
  });

  it('그림을 본 뒤 목표에 없는 글자로 찾은 scroll_to 도 gap 이다', async () => {
    const rows = (icon: boolean) => screen({ ref: '@l', role: 'list', rect: { x: 0, y: 0, width: 40, height: 80 }, children: [button('@a', '첫 항목', 0), button('@b', '이벤트 카드', 20), button('@c', '끝', 40)] }, ...(icon ? [button('@i', undefined, 60)] : []));
    const find: ToolCall = { name: 'scroll_to', input: { label: '이벤트 카드', direction: 'down' } };
    expect((await act(engineOf(rows(true)).engine, [find, done])).r.recording!.gap).toEqual({ at: 0, reason: 'pixels' });
    expect((await act(engineOf(rows(true)).engine, [find, done], {}, '이벤트 카드를 찾는다')).r.recording!.gap).toBeUndefined();
    expect((await act(engineOf(rows(false)).engine, [find, done])).r.recording!.gap).toBeUndefined();
  });
});
