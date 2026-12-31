// 목표를 하는 세션이 지나간 화면을 같은 앱의 지도에 잇는다(spec 0008 "세션을 지도에"). 세션 자리에는 에이전트 루프처럼 보고, 누르기 직전에 다시 보고, 누르는 대본.
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP, parseScreenGraph, type DeviceLogsResult, type Engine, type GraphPlatform, type Observation, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { appOfWalk, exploreApp, fitsSession, joinSession, watchSession, type SessionWalk } from '../src/index.ts';
import { button, ButtonApp, DEMO, OUT, text } from '../src/testing/apps.ts';

const later = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const ok = (g: ScreenGraph): void => expect(parseScreenGraph(JSON.parse(JSON.stringify(g)))).toMatchObject({ ok: true });
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const labels = (n: SemanticNode): Array<[string, string]> => [[(n.name ?? n.text ?? '').trim(), n.ref] as [string, string], ...(n.children ?? []).flatMap(labels)];

/** 한 걸음: 버튼 이름, 'back', 또는 엔진으로 직접 하는 일 */
type Step = string | ((e: Engine) => Promise<void>);
async function session(app: Engine, steps: Step[], o: { platform?: GraphPlatform; think?: number; failed?: boolean } = {}): Promise<SessionWalk> {
  const watch = watchSession(app, o.platform ?? 'android', { idleMs: 0 }), { engine } = watch;
  for (const step of steps) {
    await engine.observe();
    await later(o.think ?? 5); // 모델이 고르는 동안
    const { root } = await engine.observe();
    if (typeof step === 'function') await step(engine);
    else if (step === 'back') await engine.session!.back();
    else await engine.perform(labels(root).find(([l]) => l === step)![1], 'tap');
  }
  await engine.observe();
  return watch.finish(o.failed ? { failed: true } : {});
}
const join = async (walk: SessionWalk, graph?: ScreenGraph, o: Partial<Parameters<typeof joinSession>[0]> = {}) => (await joinSession({ walk, platform: 'android', app: 'com.example.app', ...(graph ? { graph } : {}), ...o }))!;
const told = (g: ScreenGraph): string[] => g.moves.map((m) => `${g.screens.find((s) => s.id === m.from)!.title} --${g.screens.find((s) => s.id === m.from)!.actions.find((a) => a.id === m.action)!.label}--> ${g.screens.find((s) => s.id === m.to)?.title ?? m.to}${m.count > 1 ? ` x${m.count}` : ''}`);
const started = async (app: ButtonApp): Promise<ButtonApp> => { await app.session!.restart(); return app; };

describe('세션을 지도에 잇기', () => {
  it('처음이면 지나간 화면과 누른 버튼으로 지도를 만들고, 거기서 탐색을 이어 할 수 있다', async () => {
    const app = await started(new ButtonApp());
    const got = await join(await session(app, ['Settings', 'Licenses', 'back']));
    expect(told(got.graph)).toEqual(['For you --Settings--> Settings', 'Settings --Licenses--> Open source licenses', 'Open source licenses --뒤로--> Settings']);
    expect(got).toMatchObject({ screens: 3, moves: 3, passed: 3 });
    expect(got.graph).toMatchObject({ root: 's1', steps: 3, app: { platform: 'android', id: 'com.example.app' } });
    ok(got.graph);
    const { graph, endedBy } = await exploreApp({ engine: new ButtonApp(), platform: 'android', app: 'com.example.app', settleMs: 0, maxSteps: 300, resume: copy(got.graph) });
    expect(endedBy).toBe('done');
    expect(graph.screens.map((s) => s.title).sort()).toEqual(Object.values(DEMO).map(([t]) => t).sort());
    ok(graph);
  });

  it('있던 지도에는 모르는 화면과 이동만 더한다. 아는 길을 다시 가면 횟수만 는다', async () => {
    const { graph } = await exploreApp({ engine: new ButtonApp(), platform: 'android', app: 'com.example.app', settleMs: 0, maxSteps: 300 });
    const again = await join(await session(await started(new ButtonApp()), ['Settings', 'Licenses', 'back', 'back', 'Search', 'Recent: Compose']), copy(graph));
    expect([again.screens, again.moves, again.passed]).toEqual([0, 0, 5]);
    expect(again.graph.steps).toBe(graph.steps + 6);
    const part = await exploreApp({ engine: new ButtonApp(), platform: 'android', app: 'com.example.app', settleMs: 0, maxSteps: 3 });
    const more = await join(await session(await started(new ButtonApp()), ['Settings', 'Licenses']), copy(part.graph));
    expect(more.graph.screens.map((s) => s.title)).toEqual(expect.arrayContaining(['Settings', 'Open source licenses']));
    expect(new Set(more.graph.screens.map((s) => s.title)).size).toBe(more.graph.screens.length); // 같은 화면을 둘로 적지 않는다
    ok(more.graph);
  });

  it('버튼으로 적지 않는 조작(글자 넣고 Enter)으로 바뀐 화면은 어느 화면 다음에 나왔는지 적는다', async () => {
    const app = await started(new ButtonApp());
    const got = await join(await session(app, ['Settings', async (e) => { await e.perform('b0', 'press', 'Enter'); app.go('licenses'); app.setRoot(app.tree()); }]));
    const by = (t: string) => got.graph.screens.find((s) => s.title === t)!;
    expect(by('Open source licenses').after).toBe(by('Settings').id);
    expect(told(got.graph)).toEqual(['For you --Settings--> Settings']);
    ok(got.graph);
  });

  it('앱 밖으로 나갔다 온 것은 앱 밖으로, 다시 띄운 것은 띄운 것으로 적는다', async () => {
    const got = await join(await session(await started(new ButtonApp()), ['Settings', 'Privacy policy', 'back', async (e) => { await e.session!.restart('com.example.app'); }, 'Search']));
    expect(told(got.graph)).toEqual(['For you --Settings--> Settings', `Settings --Privacy policy--> ${OUTSIDE_APP}`, 'For you --Search--> Search']);
    expect(got.graph.history.filter((h) => 'launch' in h)).toHaveLength(1);
    ok(got.graph);
  });

  class Form extends ButtonApp {
    entered = '';
    constructor() { super({ home: ['주문 찾기', [['찾기', 'found']]], found: ['결과', [['열기', null]]] }, 'home', false); }
    override nodes(s: string): SemanticNode[] { return [...super.nodes(s), ...(s === 'home' ? [{ ref: 'f', role: 'textbox', name: '이름', rect: { x: 0, y: 400, width: 300, height: 40 }, ...(this.entered ? { value: this.entered } : {}) }] : [text('hello', `${this.entered} 님의 주문`, 500), text('n', '모두 1010건', 540)])]; }
    override async perform(ref: string, action: Parameters<ButtonApp['perform']>[1], arg?: string): Promise<void> { if (action === 'type') { this.entered += arg; this.setRoot(this.tree()); return; } await super.perform(ref, action, arg); }
  }
  it('세션이 넣은 글자는 지도 어디에도 없고, 그 글자가 보이는 화면은 찍지 않는다', async () => {
    const app = await started(new Form()), shots: string[] = [];
    app.observe = async (o) => ({ root: app.tree(), ...(o?.pixels ? { pixels: new Uint8Array([1]) } : {}), foreground: { app: app.appId } });
    const { graph } = await join(await session(app, [async (e) => { await e.perform('f', 'type', '홍길동'); }, '찾기']), undefined, { saveScreenshot: async (p) => { shots.push(p); } });
    expect(JSON.stringify(graph)).not.toContain('홍길동');
    expect(graph.screens.map((s) => s.elements.map((e) => e.text))).toContainEqual(expect.arrayContaining(['<입력한 글> 님의 주문']));
    expect(told(graph)).toEqual(['주문 찾기 --찾기--> 결과']); // 넣은 것은 이동으로 적지 않는다
    expect(graph.screens[0]!.tried).toEqual(['tap:|button|찾기']);
    expect(shots).toEqual(['screens/s1.png']);
    ok(graph);
  });
  it('넣은 글자가 원래 화면에 있던 말이면 지우지 않고, 긴 숫자의 일부도 지우지 않는다', async () => {
    const app = await started(new Form());
    const { graph } = await join(await session(app, [async (e) => { await e.perform('f', 'type', '10'); }, '찾기']));
    expect(JSON.stringify(graph)).toContain('1010건');
    const other = await started(new Form());
    const kept = await join(await session(other, [async (e) => { await e.perform('f', 'type', '이름'); }, '찾기']));
    expect(JSON.stringify(kept.graph)).toContain('이름');
  });

  it('키패드에서 누른 순서는 남기지 않는다', async () => {
    const keys = [...'12345678'], app = await started(new ButtonApp({ home: ['PIN 입력', [['확인', 'in'], ...keys.map((k): [string, string | null] => [k, null])]], in: ['지갑', [['보내기', null]]] }, 'home', false));
    const { graph } = await join(await session(app, ['4', '8', '1', '5', '확인']));
    expect(told(graph)).toEqual(['PIN 입력 --확인--> 지갑']);
    expect([graph.history.length, graph.screens[0]!.tried, graph.steps]).toEqual([1, ['tap:|button|확인'], 1]);
  });

  it('권한 창은 화면이 아니다: 그 앞에서 누른 버튼이 그다음 화면으로 간 것이다', async () => {
    class Asks extends ButtonApp {
      asking = false;
      override tapped(n: SemanticNode): void { if (this.asking) { this.asking = false; return; } if (n.text === 'Settings') this.asking = true; super.tapped(n); }
      override tree(): SemanticNode { const t = super.tree(); return this.asking ? { ...t, children: [button('allow', '허용', 600, { testId: 'com.android.permissioncontroller:id/permission_allow_button' })] } : t; }
    }
    const got = await join(await session(await started(new Asks()), ['Settings', '허용', 'Licenses']));
    expect(told(got.graph)).toEqual(['For you --Settings--> Settings', 'Settings --Licenses--> Open source licenses']);
  });

  class Faulty extends ButtonApp {
    lines: Array<{ time: number; text: string; error?: string; crash?: boolean }> = [];
    constructor(readonly on: string, readonly what: 'log' | 'crash') { super(); }
    override async perform(...a: Parameters<ButtonApp['perform']>): Promise<void> { await later(5); await super.perform(...a); }
    override tapped(n: SemanticNode): void { this.lines.push({ time: Date.now(), text: `press ${n.text}` }); if (n.text === this.on) { this.lines.push({ time: Date.now(), text: '주문 kim@example.com', ...(this.what === 'crash' ? { crash: true } : { error: 'HTTP 500 https://api.example.com/orders' }) }); if (this.what === 'crash') { this.outside = true; this.stack = []; return; } } super.tapped(n); }
    diagnostics = async ({ sinceMs }: { sinceMs: number }): Promise<DeviceLogsResult> => {
      const now = Date.now(), stamp = (t: number): string => new Date(t).toISOString().slice(5, 23).replace('T', ' '), seen = this.lines.filter((l) => l.time >= now - sinceMs);
      return { appId: this.appId, crashes: seen.filter((l) => l.crash).map((l) => ({ kind: 'crash', at: stamp(l.time), summary: 'java.lang.NullPointerException: 주문', detail: 'at Orders.kt:42' })), text: seen.map((l) => `${stamp(l.time)} ${l.text}`).join('\n'), truncated: false, errors: seen.flatMap((l) => (l.error ? [{ at: stamp(l.time), summary: l.error }] : [])), now: stamp(now) };
    };
  }
  it.each([['log', 'log-error', 'HTTP 500 https://api.example.com/orders'], ['crash', 'crash', 'java.lang.NullPointerException: 주문']] as const)('세션에서 난 오류(%s)도 누른 버튼에 그때의 로그와 함께 붙인다', async (what, kind, summary) => {
    const app = await started(new Faulty('Licenses', what)), logs = new Map<string, string>();
    const { graph, problems } = await join(await session(app, ['Settings', 'Dark theme', 'Licenses'], { think: 300 }), undefined, { mask: (t) => t.replaceAll('kim@example.com', '<이메일>'), saveLog: async (p, t) => { logs.set(p, t); } });
    const met = graph.problems!.filter((p) => p.kind === kind);
    expect(met).toMatchObject([{ from: 's2', summary, count: 1 }]);
    expect(met[0]!.action).toContain('Licenses');
    expect(problems).toBe(graph.problems!.length);
    const log = logs.get(met[0]!.log!)!;
    expect(log).toContain('주문 <이메일>');
    expect(log).toContain('press Licenses');
    expect(log).not.toContain('press Settings');
    ok(graph);
  }, 20_000);

  it('세션을 방해하지 않는다: 지켜보는 엔진도 같은 일을 하고, 읽는 중에 온 조작은 기다렸다 한다', async () => {
    const app = await started(new ButtonApp());
    let reading = 0, clash = false;
    const { observe, perform } = { observe: app.observe.bind(app), perform: app.perform.bind(app) };
    app.observe = async (o) => { reading++; await later(20); const r: Observation = await observe(o); reading--; return r; };
    app.perform = async (...a) => { if (reading) clash = true; await perform(...a); };
    const watch = watchSession(app, 'android', { idleMs: 0 });
    expect([watch.engine.name, watch.engine.performAt, watch.engine.act, watch.engine.keyboard === undefined]).toEqual([app.name, (app as Engine).performAt ? expect.any(Function) : undefined, undefined, (app as Engine).keyboard === undefined]);
    const { root } = await watch.engine.observe();
    await later(5);
    await watch.engine.perform(labels(root).find(([l]) => l === 'Settings')![1], 'tap');
    expect([clash, app.at]).toEqual([false, 'settings']);
    await expect(watch.engine.perform('없는 것', 'tap')).rejects.toThrow();
    await watch.finish();
  });

  it('이을 지도: 같은 앱이고 화면 너비가 같을 때만. 다룬 앱은 앞에 처음 온, 홈 화면이 아닌 앱', async () => {
    const walk = await session(await started(new ButtonApp()), ['Settings']), { graph } = await join(walk);
    expect(fitsSession(graph, walk, { platform: 'android', app: 'com.example.app' })).toBe(true);
    expect(fitsSession(graph, walk, { platform: 'android', app: 'com.example.other' })).toBe(false);
    const wide = copy(graph);
    for (const s of wide.screens) s.size!.width = 800;
    expect(fitsSession(wide, walk, { platform: 'android', app: 'com.example.app' })).toBe(false);
    const out = new ButtonApp({ home: ['Home', [['Go', OUT]]] });
    out.outside = true;
    const from = await session(out, [async (e) => { await e.session!.restart(); }]);
    expect(appOfWalk(from, (a) => a.endsWith('.launcher'))).toBe('com.example.app');
    expect(appOfWalk({ segments: [{ at: 0, seen: { root: { ref: 'r', role: 'root' }, location: 'https://shop.example.com/cart?user=kim#x', foreground: { app: 'https://shop.example.com' } } }], logs: [], typed: [], endedAt: 0 })).toBe('https://shop.example.com/cart');
  });
});
