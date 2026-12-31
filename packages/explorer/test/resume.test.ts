// 앞의 지도에서 이어서 탐색하기(spec 0008): 여러 번 나눠 돌아도 한 번에 돈 것과 같은 지도가 되고, 이어 하는 동안 새로 정한 '누르지 않을 것' 을 지킨다.
import * as fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP, parseScreenGraph, type ScreenGraph, type SemanticNode, type SettledAction, type SettledScreen } from '@sinclair/protocol';
import { readScreenGraph, screenTests } from '@sinclair/screen-graph';
import { exploreApp, whyNotResume, type ExploreAppOptions, type ExploreAppResult } from '../src/index.ts';
import { remember, signatureOfScreen } from '../src/resume.ts';
import { fingerprintOf } from '../src/view.ts';
import { button, ButtonApp, DEMO, ShopApp, StackApp, text, WebShopApp, type Buttons } from '../src/testing/apps.ts';

const explore = (engine: StackApp, o: Partial<ExploreAppOptions> = {}): Promise<ExploreAppResult> => exploreApp({ engine, platform: 'android', app: engine.appId, settleMs: 0, maxSteps: 400, ...o });
/** 파일에 썼다 읽은 것처럼 */
const reread = (g: ScreenGraph): ScreenGraph => { const r = parseScreenGraph(JSON.parse(JSON.stringify(g))); if (!r.ok) throw new Error(r.errors.join('; ')); return r.value; };
const untried = (g: ScreenGraph): number => g.screens.reduce((n, s) => n + s.actions.filter((a) => !s.tried.includes(a.id)).length, 0);
const names = (g: ScreenGraph): string[] => g.screens.map((s) => s.title).sort();
/** steps 번씩, 다 돌 때까지. 앱은 그때마다 새로 붙인 엔진이거나(make) 쓰던 것 */
async function inPieces(make: () => StackApp, steps: number, o: Partial<ExploreAppOptions> = {}): Promise<{ graph: ScreenGraph; runs: ExploreAppResult[] }> {
  let graph: ScreenGraph | undefined;
  const runs: ExploreAppResult[] = [];
  do {
    const r = await explore(make(), { maxSteps: steps, ...o, ...(graph ? { resume: graph } : {}) });
    runs.push(r);
    graph = reread(r.graph);
  } while (runs.at(-1)!.endedBy !== 'done' && runs.length < 100);
  return { graph, runs };
}

/** act 가 되는 기기 */
const fast = <T extends new (...a: any[]) => ButtonApp>(Base: T) => class extends Base {
  async act(what: SettledAction): Promise<SettledScreen> {
    const before = JSON.stringify(this.tree());
    if (what.action === 'tap' || what.action === 'scroll') await this.perform(what.ref, what.action); else if (what.action === 'back') await this.session.back();
    return { ...(await this.observe({ foreground: true })), outcome: 'done', changed: JSON.stringify(this.tree()) !== before };
  }
};

describe('이어서 탐색하기', () => {
  it.each([['작은 앱', ButtonApp, {}], ['작은 앱(act)', fast(ButtonApp), {}], ['예시 상점', ShopApp, {}]] as const)('%s: 조금씩 나눠 돌아도 한 번에 돈 것과 같은 화면을 찾고 다 해 본다', async (_n, App, o) => {
    const whole = await explore(new App(), o);
    for (const steps of [5, 8]) {
      const app = new App(); // 폰에 깔린 앱처럼 하던 상태가 남는다
      const { graph, runs } = await inPieces(() => app, steps, o);
      expect(names(graph)).toEqual(names(whole.graph));
      expect(untried(graph)).toBe(untried(whole.graph));
      expect(graph.steps).toBeLessThan(1.4 * whole.graph.steps); // 가는 길을 다시 걷는 만큼만 더 든다
      expect(runs.length).toBeGreaterThan(2);
      for (const r of runs) expect(r.stats.steps).toBeLessThanOrEqual(steps);
      expect(graph.steps).toBe(runs.reduce((n, r) => n + r.stats.steps, 0));
      expect(graph.root).toBe(whole.graph.root);
    }
  });

  it('고른 화면만: 그 화면에 남은 것을 다 해 보고 끝난다. 새 화면은 지도에 더하지만 거기서 더 하지 않는다', async () => {
    const { graph } = await explore(new ButtonApp(), { maxSteps: 6 });
    const before = reread(graph), only = before.screens.find((s) => s.id !== before.root && s.actions.some((a) => a.id !== 'back' && !s.tried.includes(a.id)))!;
    const tried = (g: ScreenGraph) => Object.fromEntries(g.screens.map((s) => [s.id, s.tried.length]));
    const r = await explore(new ButtonApp(), { resume: reread(graph), only: only.id });
    expect(r.endedBy).toBe('done');
    const after = r.graph.screens.find((s) => s.id === only.id)!;
    expect(after.actions.filter((a) => !after.tried.includes(a.id))).toEqual([]);
    const [was, now] = [tried(before), tried(r.graph)];
    expect(Object.keys(now).filter((id) => id !== only.id && (now[id] ?? 0) > (was[id] ?? 0))).toEqual([]);
    expect(r.graph.screens.filter((s) => s.id !== only.id && s.outOfReach)).toEqual([]);
    await expect(explore(new ButtonApp(), { resume: reread(graph), only: 's99' })).rejects.toThrow('화면 흐름에 없는 화면');
  });

  it('해 본 것을 다시 하지 않는다: 두 번째는 안 해 본 것이 있는 곳으로 간다', async () => {
    const first = await explore(new ButtonApp(), { maxSteps: 5 });
    const was = new Set(first.graph.screens.flatMap((s) => s.tried.map((t) => `${s.id} ${t}`))), at = first.graph.history.length;
    const second = await explore(new ButtonApp(), { maxSteps: 5, resume: reread(first.graph) });
    const did = second.graph.history.slice(at).flatMap((e) => ('launch' in e || e.from === OUTSIDE_APP ? [] : [`${e.from} ${e.action}`]));
    expect(did).toHaveLength(5);
    expect(did.filter((d) => was.has(d)).length).toBeLessThanOrEqual(2); // 가는 길
    expect(second.graph.screens.length).toBeGreaterThan(first.graph.screens.length);
    expect(second.graph.history[at]).toMatchObject({ launch: true, reset: false });
  });

  it('지도만 보고 화면의 지문을 다시 만들 수 있다(이 기능 전에 만든 지도도)', async () => {
    for (const [app, o] of [[new ButtonApp(), {}], [new ShopApp(), { reset: true }], [new WebShopApp(), { platform: 'web' as const }]] as const) {
      const { graph } = await explore(app, { ...o, maxSteps: 60 });
      for (const s of graph.screens) expect([s.title, fingerprintOf(s.location ?? '', signatureOfScreen(s))]).toEqual([s.title, s.fingerprints[0]]);
    }
  });

  it('한 번만 뜨는 첫 실행 안내처럼 이제 갈 수 없는 화면은, 끝까지 돈 뒤에 갈 수 없음으로 남는다. 다시 보면 지운다', async () => {
    const app = new ShopApp();
    const first = await explore(app, { reset: true, maxSteps: 6 });
    const start = first.graph.root;
    const next = await explore(app, { resume: reread(first.graph) });
    expect(next.endedBy).toBe('done');
    const stuck = next.graph.screens.filter((s) => s.outOfReach);
    expect(stuck.map((s) => s.id)).toEqual([start]);
    expect(next.graph.screens.filter((s) => s.actions.some((a) => !s.tried.includes(a.id))).map((s) => s.id)).toEqual([start]);
    // 다시 이어 해도 앱을 켜 보고 금방 끝난다
    const again = await explore(app, { resume: reread(next.graph) });
    expect(again).toMatchObject({ endedBy: 'done', stats: { steps: 0 } });
    // 데이터를 지우면 안내가 다시 뜬다: 같은 화면으로 알아보고 남은 것을 한다
    const count = again.graph.screens.length;
    const reset = await explore(app, { reset: true, resume: reread(again.graph) });
    expect(reset.graph.screens).toHaveLength(count);
    expect(reset.graph.screens.some((s) => s.outOfReach)).toBe(false);
    expect(untried(reset.graph)).toBe(0);
  });

  it('고르다 끊긴 화면은 다시 골라 꺼진 버튼을 켜고, 글자를 넣어야 가는 화면은 다시 넣고 간다', async () => {
    const app = new ShopApp();
    const cut = await explore(app, { reset: true, maxSteps: 3 });
    expect(names(cut.graph)).toEqual(['관심사 고르기']);
    const { graph } = await explore(app, { resume: reread(cut.graph), maxSteps: 60 });
    expect(graph.screens.length).toBe(10);
    const found = graph.screens.find((s) => s.title === '검색 결과')!;
    const part = reread(graph);
    part.screens.find((s) => s.id === found.id)!.tried = [];
    const again = await explore(app, { resume: part });
    expect(again.graph.screens.find((s) => s.id === found.id)).toMatchObject({ tried: found.actions.map((a) => a.id).sort((a) => (a === 'back' ? 1 : -1)) });
  });

  it('사라진 화면으로 가려다 헤매지 않는다: 그 이동은 다시 쓰지 않고 다른 곳을 마저 한다', async () => {
    const before: Buttons = { home: ['Home', [['News', 'news'], ['Help', 'help']]], news: ['News', [['Event', 'event'], ['Share', null]]], event: ['Event', [['Join', null], ['Rules', null], ['Prizes', null]]], help: ['Help', [['Contact', null], ['Phone', null]]] };
    const after: Buttons = { ...before, news: ['News', [['Event', 'over'], ['Share', null]]], over: ['Closed', [['Okay', null]]] };
    const first = await explore(new ButtonApp(before), { maxSteps: 3 });
    expect(names(first.graph)).toContain('Event');
    const { graph, endedBy, stats } = await explore(new ButtonApp(after), { resume: reread(first.graph) });
    expect(endedBy).toBe('done');
    expect(stats.steps).toBeLessThan(40);
    expect(graph.screens.filter((s) => s.outOfReach).map((s) => s.title)).toEqual(['Event']);
    expect(names(graph)).toEqual(['Closed', 'Event', 'Help', 'Home', 'News']);
  });

  it('새로 적은 누르지 않을 버튼은, 앞의 지도에 있어도 누르지 않는다. 해 본 것이면 가는 길로도 쓰지 않는다', async () => {
    const pressed: string[] = [];
    class Watches extends ButtonApp { override tapped(n: SemanticNode): void { pressed.push(n.text!); super.tapped(n); } }
    const small: Buttons = { home: ['Home', [['Account', 'account'], ['Help', 'help'], ['Log out', null]]], account: ['Account', [['Delete', null], ['Name', null], ['Mail', null]]], help: ['Help', [['Contact', null]]] };
    const first = await explore(new ButtonApp(small), { maxSteps: 1 });
    expect(names(first.graph)).toEqual(['Account', 'Home']);
    const { graph } = await explore(new Watches(small), { resume: reread(first.graph), settings: { avoid: ['account', 'LOG OUT'] } });
    expect(new Set(pressed)).toEqual(new Set(['Help', 'Contact']));
    expect(graph.screens.find((s) => s.title === 'Home')!.actions.map((a) => a.label)).not.toContain('Log out');
    expect(graph.screens.find((s) => s.title === 'Account')).toMatchObject({ outOfReach: true });
    expect(parseScreenGraph(JSON.parse(JSON.stringify(graph)))).toMatchObject({ ok: true });
  });

  it('이름만 다른 화면(주제)은 이어서 해도 처음 본 것에서 먼저 한다', async () => {
    const topics = ['Compose', 'Testing', 'Wear'];
    const app: Buttons = { home: ['Topics', [...topics.map((t): [string, string] => [t, t]), ['More', 'more']]], more: ['More', [['One', null], ['Two', null]]], ...Object.fromEntries(topics.map((t) => [t, [t, [['Follow', null], ['Read', null], ['Share', null]]]])) };
    const Topics = fast(class extends ButtonApp { constructor() { super(app, 'home', false); } });
    const { graph, runs } = await inPieces(() => new Topics(), 4);
    expect(names(graph)).toEqual(['Compose', 'More', 'Testing', 'Topics', 'Wear']);
    const id = (t: string): string => graph.screens.find((s) => s.title === t)!.id;
    expect(graph.screens.map((s) => s.like)).toEqual(graph.screens.map((s) => (['Testing', 'Wear'].includes(s.title) ? id('Compose') : undefined)));
    expect(runs.length).toBeGreaterThan(3);
    const last = (from: string): number => graph.history.findLastIndex((e) => 'action' in e && e.from === id(from) && e.arrived === id(from));
    const firstIn = (from: string): number => graph.history.findIndex((e) => 'action' in e && e.from === id(from) && e.arrived === id(from));
    expect(firstIn('Testing')).toBeGreaterThan(last('More'));
  });

  it('고른 탭과 켜 둔 체크박스를 가려 기억한다', async () => {
    class Tabs extends StackApp {
      constructor() { super('home'); }
      nodes(s: string): SemanticNode[] { return [text('t', 'Reader', 0), button('mark', '북마크', 60, { role: 'checkbox', states: { checked: true } }), button('n', `알림 ${s.length}`, 120, { states: { selected: s === 'home' } }), button('x', '설정', 180, { states: { selected: s !== 'home' } })]; }
      tapped(): void {}
    }
    const { graph } = await explore(new Tabs(), { maxSteps: 2 });
    expect(graph.screens[0]!.selections).toEqual([['북마크', '알림 4']]);
    expect([...remember(reread(graph)).tabs.get('s1')!]).toEqual(['알림 4']);
  });

  it('다른 앱·플랫폼의 지도, 다른 도구가 만든 지도, 기록이 가득 찬 지도에는 이어 하지 않는다', async () => {
    const { graph } = await explore(new ButtonApp(), { maxSteps: 3 });
    const target = { platform: 'android' as const, app: 'com.example.app', steps: 60 };
    expect(whyNotResume(graph, target)).toBeUndefined();
    expect(whyNotResume(graph, { ...target, platform: 'ios' })).toMatch('플랫폼');
    expect(whyNotResume(graph, { ...target, app: 'com.example.other' })).toMatch('다른 앱');
    expect(whyNotResume({ ...graph, history: Array.from({ length: 49_950 }, () => graph.history[0]!) }, target)).toMatch('가득');
    const old = readScreenGraph(fs.readFileSync(new URL('../../screen-graph/test/fixtures/shop-graph.qa-factory.json', import.meta.url), 'utf8'));
    if (!old.ok) throw new Error(old.errors.join());
    expect(whyNotResume(old.value, { platform: 'android', app: old.value.app.id })).toMatch('싱클레어가 탐색한 화면 흐름이 아님');
    const other = new ButtonApp();
    await expect(explore(other, { app: 'com.example.other', resume: graph })).rejects.toThrow('이어서 할 수 없음: 다른 앱의 화면 흐름');
    expect(other.launches).toBe(0);
  });

  it('화면 너비가 지도와 다르면(접었다 편 폴더블) 아무것도 누르지 않고 까닭을 말한다', async () => {
    const { graph } = await explore(new ButtonApp(), { maxSteps: 3 });
    class Wide extends ButtonApp { override tree(): SemanticNode { return { ...super.tree(), rect: { x: 0, y: 0, width: 800, height: 720 } }; } }
    const resume = reread(graph), app = new Wide();
    await expect(explore(app, { resume })).rejects.toThrow('화면 너비가 앞의 탐색과 다름(앞 360, 지금 800)');
    expect(app.sessionCalls).toEqual(['restart']);
    expect(resume).toEqual(reread(graph));
  });

  it('이어서 만든 지도로 만든 테스트도 길이 끊기지 않는다', async () => {
    const { graph } = await inPieces(() => new ButtonApp(DEMO), 4);
    expect(screenTests(graph).skipped).toEqual([]);
  });
});
