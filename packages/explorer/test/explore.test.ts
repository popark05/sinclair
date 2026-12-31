import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runTests } from '@sinclair/runner';
import { EngineError, OUTSIDE_APP, parseScreenGraph, type Engine, type ScreenGraph, type SemanticNode, type SettledAction, type SettledOptions, type SettledScreen } from '@sinclair/protocol';
import { screenTests } from '@sinclair/screen-graph';
import { exploreApp, viewOf, type ExploreAppOptions } from '../src/index.ts';
import { leavesTitle } from '../src/view.ts';
import { button, ButtonApp, DEMO, OUT, ShopApp, StackApp, text, WebShopApp, type Buttons } from '../src/testing/apps.ts';

const explore = (engine: StackApp, o: Partial<ExploreAppOptions> = {}) => exploreApp({ engine, platform: 'android', app: engine.appId, settleMs: 0, maxSteps: 200, ...o });
const titles = (r: { graph: { screens: Array<{ title: string }> } }): string[] => r.graph.screens.map((s) => s.title);

describe('QA Factory 의 가짜 앱', () => {
  it('화면을 모두 찾고, 더 해 볼 것이 없으면 스스로 끝난다', async () => {
    const r = await explore(new ButtonApp());
    expect(titles(r).sort()).toEqual(Object.values(DEMO).map(([t]) => t).sort());
    expect(r.endedBy).toBe('done');
    expect(r.graph.steps).toBeLessThan(200);
    expect(r.graph.screens.every((s) => s.tried.length === s.actions.length)).toBe(true);
  });

  it('이동과 앱 밖으로 나간 것을 남기고, 형식 검사를 통과한다', async () => {
    const { graph } = await explore(new ButtonApp());
    expect(parseScreenGraph(JSON.parse(JSON.stringify(graph)))).toMatchObject({ ok: true });
    const id = (t: string): string => graph.screens.find((s) => s.title === t)!.id;
    const moves = graph.moves.map((m) => [m.from, m.to, graph.screens.find((s) => s.id === m.from)!.actions.find((a) => a.id === m.action)!.label]);
    expect(moves).toContainEqual([id('For you'), id('Settings'), 'Settings']);
    expect(moves).toContainEqual([id('Settings'), OUTSIDE_APP, 'Privacy policy']);
    expect(graph.moves.every((m) => m.from !== m.to)).toBe(true);
    expect(graph.screens.find((s) => s.id === graph.root)).toMatchObject({ title: 'For you', depth: 0 });
    expect(graph.screens.find((s) => s.title === 'Open source licenses')!.depth).toBe(2);
  });

  // 오른쪽은 QA Factory(d30cc02)가 같은 앱에서 같은 조작 수로 찾은 화면 수
  it.each([[5, 4], [8, 6], [10, 6], [12, 6], [15, 7], [20, 8], [28, 8]])('조작 %i번에 %i개보다 적지 않게 찾는다', async (maxSteps, python) => {
    const r = await explore(new ButtonApp(), { maxSteps });
    expect(r.graph.steps).toBe(maxSteps);
    expect(r.graph.screens.length).toBeGreaterThanOrEqual(python);
  });
});

/** 그래프로 만든 화면별 테스트를 같은 앱에서 돌린다. 사용자의 테스트 폴더처럼 리포 밖에 두고, `@sinclair/runner` 는 node_modules 링크로 준다 */
async function runScreenTests(graph: ScreenGraph, engine: Engine): Promise<{ made: number; failed: unknown[] }> {
  const { tests, skipped } = screenTests(graph);
  expect(skipped).toEqual([]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-explorer-'));
  try {
    fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
    fs.symlinkSync(fileURLToPath(new URL('../../runner', import.meta.url)), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
    const files = tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
    const report = await runTests(files, { engine, timeoutMs: 300 });
    return { made: tests.length, failed: report.tests.filter((t) => t.result !== 'passed').map((t) => [t.name, t.error]) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** 조작과 그 뒤의 화면을 한 번에 주는 기기(Engine.act) */
class FastApp extends ButtonApp {
  acts: Array<[string, SettledOptions]> = [];
  /** 이 단추가 여는 화면은 처음 한 번 늦게 뜬다. before: 다음 조작을 하기 직전에, after: 다음 조작을 한 뒤에 */
  late: { label: string; shows: 'before' | 'after' } | undefined;
  private pending: string | null | undefined;
  async act(what: SettledAction, options: SettledOptions = {}): Promise<SettledScreen> {
    const node = 'ref' in what ? this.tree().children!.find((n) => n.ref === what.ref)! : undefined;
    this.acts.push([node?.text ?? what.action, options]);
    const from = this.at;
    let outcome: SettledScreen['outcome'] = 'done';
    if (what.action !== 'wait' && this.pending !== undefined) {
      if (this.late!.shows === 'before') outcome = 'moved';
      this.show(this.pending);
      this.pending = undefined;
      this.late = undefined;
    } else if (node?.text !== undefined && node.text === this.late?.label) this.pending = this.app[from!]![1][Number(node.ref.slice(1))]![1];
    else if (what.action === 'tap') await this.perform(what.ref, 'tap');
    else if (what.action === 'back') await this.session.back();
    return { ...(await this.observe({ foreground: true })), outcome, changed: this.at !== from };
  }
  private show(to: string | null): void { this.go(to); this.setRoot(this.tree()); }
}

describe('조작과 화면을 한 번에 받는 기기(specs/0011)', () => {
  const named = (g: ScreenGraph): string[] => g.moves.map((m) => { const s = g.screens.find((x) => x.id === m.from)!; return `${s.title} --${s.actions.find((a) => a.id === m.action)!.label}--> ${g.screens.find((x) => x.id === m.to)?.title ?? m.to}`; }).sort();
  const small: Buttons = { home: ['Home', [['List', 'list'], ['Help', 'help']]], list: ['List', [['Alpha', 'a'], ['Beta', null]]], a: ['Alpha page', [['Copy', null]]], help: ['Help', [['Contact', null]]] };

  it('같은 화면과 이동을 찾고, 앱을 덜 다시 띄운다', async () => {
    const [old, now] = [new FastApp(), new FastApp()];
    const steady = await explore(old, { pace: 'steady' });
    const fast = await explore(now);
    expect(fast.endedBy).toBe('done');
    expect(titles(fast).sort()).toEqual(titles(steady).sort());
    const taps = (g: ScreenGraph): string[] => named(g).filter((m) => !m.includes('--뒤로-->'));
    expect(taps(fast.graph)).toEqual(taps(steady.graph));
    expect(now.launches).toBeLessThan(old.launches);
    expect(fast.stats).toMatchObject({ launches: now.launches, moved: 0, corrected: 0 });
    expect(fast.stats.settled).toBeGreaterThanOrEqual(fast.graph.steps);
    // 처음 보는 화면은 더 오래 멎었는지 보고 기록한다
    expect(now.acts.some(([what, o]) => what === 'wait' && o.steady)).toBe(true);
    expect(old.acts).toEqual([]);
    expect(steady.stats.settled).toBe(0);
  });

  it('누르기 직전에 늦은 화면이 뜨면 누르지 않고, 그 화면은 앞에서 누른 것의 이동으로 적는다', async () => {
    const engine = new FastApp(small);
    engine.late = { label: 'Alpha', shows: 'before' };
    const r = await explore(engine, { maxSteps: 40 });
    expect(r.stats.moved).toBe(1);
    expect(named(r.graph).filter((m) => m.startsWith('List --') && m.endsWith('Alpha page'))).toEqual(['List --Alpha--> Alpha page']);
    // 하지 않은 조작은 세지도 적지도 않고, 나중에 다시 한다
    expect(r.graph.history.filter((h) => 'action' in h && h.from !== OUTSIDE_APP)).toHaveLength(r.graph.steps);
    expect(engine.acts.filter(([what]) => what === 'Beta')).toHaveLength(2);
    expect(r.graph.screens.every((s) => s.tried.length === s.actions.length)).toBe(true);
  });

  it('늦은 화면을 다음에 누른 것의 이동으로 잘못 적었으면, 끝에 다시 해 보고 고친다', async () => {
    const engine = new FastApp(small);
    engine.late = { label: 'Alpha', shows: 'after' };
    const r = await explore(engine, { maxSteps: 40 });
    expect(r.stats).toMatchObject({ rechecked: 1, corrected: 1 });
    expect(named(r.graph).filter((m) => m.startsWith('List --') && m.endsWith('Alpha page'))).toEqual(['List --Alpha--> Alpha page']);
    expect(parseScreenGraph(JSON.parse(JSON.stringify(r.graph)))).toMatchObject({ ok: true });
  });

  it('다시 해 봐서 맞는 이동은 그대로 둔다. 다시 해 보는 데 쓰는 조작은 상한 안이다', async () => {
    const r = await explore(new FastApp({ ...small, list: ['List', [['Beta', null], ['Alpha', 'a']]] }), { maxSteps: 40 });
    expect(r.stats).toMatchObject({ rechecked: 1, corrected: 0 });
    expect(named(r.graph)).toContain('List --Alpha--> Alpha page');
    const short = await explore(new FastApp(), { maxSteps: 12 });
    expect(short.graph.steps).toBe(12);
  });

  // 여기부터 여섯은 실기에서 가는 길이 없는 화면이 생긴 까닭들이다: 시작 화면에서 오는 이동이 없으면 그 화면의 테스트를 만들지 못한다
  const unreached = (g: ScreenGraph): string[] => screenTests(g).skipped.map((s) => JSON.stringify(s));

  it('다시 해 보니 그 사이 앱이 달라져 둘 다 거기로 가지 않으면, 적은 이동을 지우지 않는다', async () => {
    class Once extends FastApp { n = 0; override go(to: string | null | undefined): void { super.go(to === 'a' && this.n++ > 0 ? 'help' : to); } }
    const r = await explore(new Once({ ...small, list: ['List', [['Beta', null], ['Alpha', 'a']]] }), { maxSteps: 40 });
    expect(r.stats).toMatchObject({ rechecked: 1, corrected: 0 });
    expect(named(r.graph)).toContain('List --Alpha--> Alpha page');
  });

  it('두 화면이 겹쳐 있는 넘어가는 동안의 모습은 기록하지도, 떠난 화면으로 보지도 않는다', async () => {
    /** 새 화면으로 간 직후에는 떠난 화면의 것이 그대로 남아 있고, 기다려야 사라진다(Compose 의 화면 전환) */
    class Fades extends FastApp {
      waits: number[] = [];
      private leaving: SemanticNode[] = [];
      override tree(): SemanticNode { const t = super.tree(); return { ...t, children: [...(this.leaving ?? []), ...t.children!] }; }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        const from = this.at, before = this.leaving.length ? [] : super.tree().children!;
        if (what.action === 'wait') { this.waits.push(what.changeMs ?? 0); if (what.changeMs) this.leaving = []; this.setRoot(this.tree()); }
        const seen = await super.act(what, o);
        if (what.action === 'wait' || !this.at || this.at === from) return seen;
        this.leaving = before.map((n) => ({ ...n, ref: `old-${n.ref}` }));
        this.setRoot(this.tree());
        return { ...seen, ...(await this.observe({ foreground: true })) };
      }
    }
    const engine = new Fades(small);
    const r = await explore(engine, { maxSteps: 40, settleMs: 1000 });
    expect(titles(r).sort()).toEqual(['Alpha page', 'Help', 'Home', 'List']);
    expect(r.graph.screens.every((s) => s.elements.filter((e) => e.key.startsWith('|text')).length === 1)).toBe(true);
    expect(unreached(r.graph)).toEqual([]);
    expect(Math.max(...engine.waits)).toBeLessThanOrEqual(1000);
  });

  it('이 화면의 다른 모습으로 본 뒤에 늦은 화면이 떠도, 앞에서 누른 것의 이동으로 적는다', async () => {
    /** 처음 Alpha 를 누르면 목록이 조금 달라지기만 하고, 다음에 누르기 직전에 Alpha page 가 뜬다 */
    class Hint extends FastApp {
      hint = false; armed = true;
      override nodes(s: string): SemanticNode[] { return [...super.nodes(s), ...(this.hint && s === 'list' ? [button('hint', 'Opening', 600)] : [])]; }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        const node = 'ref' in what ? this.tree().children!.find((n) => n.ref === what.ref) : undefined;
        if (this.armed && node?.text === 'Alpha') { this.armed = false; this.hint = true; this.setRoot(this.tree()); return { ...(await this.observe({ foreground: true })), outcome: 'done', changed: true }; }
        if (this.hint && what.action !== 'wait') { this.hint = false; this.go('a'); this.setRoot(this.tree()); return { ...(await this.observe({ foreground: true })), outcome: 'moved', changed: true }; }
        return super.act(what, o);
      }
    }
    const r = await explore(new Hint(small), { maxSteps: 40 });
    expect(r.stats.moved).toBe(1);
    expect(r.graph.moves.find((m) => r.graph.screens.find((s) => s.id === m.to)?.title === 'Alpha page')).toMatchObject({ action: expect.stringContaining('Alpha') });
    expect(unreached(r.graph)).toEqual([]);
  });

  it('누른 것 없이 저절로 넘어간 화면은 어느 화면을 보다 나왔는지 적고, 거기서 누른 것도 이동으로 남긴다', async () => {
    /** 목록을 열고 나서 누르기 직전에 안내 페이지로 넘어간다(다른 주소로 넘겨주는 웹 페이지). refuses 면 기기는 화면이 바뀐 것을 모르고 누를 것이 없다고만 한다 */
    class Redirect extends FastApp {
      armed = true;
      constructor(readonly refuses: boolean) { super({ ...small, moved: ['Moved here', [['Terms', 'terms']]], terms: ['Terms page', []] }); }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        if (this.armed && this.at === 'list' && what.action !== 'wait') { this.armed = false; this.go('moved'); this.setRoot(this.tree()); if (this.refuses) throw new EngineError('not-actionable', '없음'); return { ...(await this.observe({ foreground: true })), outcome: 'moved', changed: true }; }
        return super.act(what, o);
      }
    }
    for (const refuses of [false, true]) {
      const { graph } = await explore(new Redirect(refuses), { maxSteps: 40 });
      const id = (t: string): string => graph.screens.find((s) => s.title === t)!.id;
      expect(graph.screens.find((s) => s.title === 'Moved here')!.after, String(refuses)).toBe(id('List'));
      expect(graph.screens.filter((s) => s.after)).toHaveLength(1);
      expect(named(graph)).toContain('Moved here --Terms--> Terms page');
      // 누르지 않은 것을 누른 것으로 적지 않는다
      expect(graph.moves.filter((m) => m.to === id('Moved here') && m.action !== 'back')).toEqual([]);
      expect(parseScreenGraph(JSON.parse(JSON.stringify(graph)))).toMatchObject({ ok: true });
      expect(parseScreenGraph({ ...JSON.parse(JSON.stringify(graph)), screens: graph.screens.map((s) => (s.after ? { ...s, after: 's99' } : s)) })).toMatchObject({ ok: false });
    }
  });

  it('기기가 거절한 까닭이 앞에서 누른 것이 늦게 연 화면이면, 그 이동으로 적는다', async () => {
    const engine = new FastApp(small), act = engine.act.bind(engine);
    engine.late = { label: 'Alpha', shows: 'before' };
    engine.act = async (what, o) => { const got = await act(what, o); if (got.outcome === 'moved') throw new EngineError('not-actionable', '없음'); return got; };
    const r = await explore(engine, { maxSteps: 40 });
    expect(named(r.graph)).toContain('List --Alpha--> Alpha page');
    expect(unreached(r.graph)).toEqual([]);
    expect(r.graph.screens.some((s) => s.after)).toBe(false);
  });

  it('다시 띄우거나 뒤로 가거나 또 눌러서 온 곳은 내용이 달라졌어도 같은 화면이다. 제목이나 고른 탭이 다르면 아니다', async () => {
    /** 고른 주제에 따라 첫 화면과 보관함의 버튼이 거의 다 달라지는 앱 */
    class Reader extends FastApp {
      picked = false;
      override nodes(s: string): SemanticNode[] {
        const tabs = ['home', 'saved'].map((k, i) => button(`tab-${k}`, k === 'home' ? 'For you' : 'Saved', 640, { rect: { x: i * 180, y: 640, width: 180, height: 60 }, ...(s === k ? { states: { selected: true } } : {}) }));
        const rows = (words: string[]): SemanticNode[] => words.map((w, i) => button(`r-${w}`, w, 120 + 60 * i));
        if (s === 'saved') return [text('t', 'Library', 0), ...rows(this.picked ? ['Remove', 'Sort', 'Share all', 'Export'] : ['Browse']), ...tabs];
        if (s === 'about') return [text('t', 'About', 0), ...rows(['Follow'])];
        return [text('t', 'Reader', 0), ...rows(this.picked ? ['About', 'Science', 'History', 'Travel', 'Cooking'] : ['About', 'Pick one', 'Skip']), ...tabs];
      }
      override tapped({ ref }: SemanticNode): void { if (ref.startsWith('tab-')) this.stack = [ref.slice(4)]; else if (ref === 'r-About') this.stack.push('about'); else if (ref === 'r-Follow') this.picked = true; }
    }
    const r = await explore(new Reader(), { maxSteps: 60 });
    expect(titles(r).sort()).toEqual(['About', 'Library', 'Reader']);
    // 달라진 뒤에 나온 버튼도 해 볼 것에 더한다
    expect(r.graph.screens[0]!.actions.map((x) => x.label)).toEqual(expect.arrayContaining(['Skip', 'Cooking']));
    expect(unreached(r.graph)).toEqual([]);
  });

  it('담아서 켜진 체크박스는 고른 탭이 아니고, 탭이 다시 연 화면은 그 탭에서 마지막에 본 화면이다', async () => {
    /** 탭마다 보던 화면이 남고, 첫 화면의 Sync 를 누르면 보관함과 주제 화면의 버튼이 거의 다 달라지는 앱 */
    class Tabs extends FastApp {
      saved = false; tab = 'home';
      kept: Record<string, string[]> = {};
      override launch(reset: boolean): void { this.kept = {}; this.tab = 'home'; super.launch(reset); }
      override nodes(s: string): SemanticNode[] {
        const tabs = [['home', 'For you'], ['library', 'Library']].map(([k, w], i) => button(`tab-${k}`, w!, 640, { rect: { x: i * 180, y: 640, width: 180, height: 60 }, ...(this.tab === k ? { states: { selected: true } } : {}) }));
        const rows = (words: string[]): SemanticNode[] => words.map((w, i) => button(`r-${w}`, w, 120 + 60 * i, w === 'Saved it' ? { role: 'checkbox', states: { checked: true } } : {}));
        if (s === 'library') return [text('t', 'My library', 0), ...rows(this.saved ? ['Saved it', 'Sort', 'Share all', 'Export'] : ['Browse']), ...tabs];
        if (s === 'topic') return [text('t', 'Topic', 0), ...rows(this.saved ? ['Saved it', 'Notes', 'Related', 'Quiz'] : ['Read']), ...tabs];
        return [text('t', 'Reader', 0), ...rows(['Open topic', 'Sync']), ...tabs];
      }
      override tapped({ ref }: SemanticNode): void {
        if (ref.startsWith('tab-')) { this.kept[this.tab] = this.stack; this.tab = ref.slice(4); this.stack = this.kept[this.tab] ?? [this.tab]; }
        else if (ref === 'r-Open topic') this.stack.push('topic');
        else if (ref === 'r-Sync') this.saved = true;
      }
    }
    const r = await explore(new Tabs(), { maxSteps: 60 });
    expect(titles(r).sort()).toEqual(['My library', 'Reader', 'Topic']);
    expect(unreached(r.graph)).toEqual([]);
  });

  it('아무 일 없던 버튼 다음에 앱 밖으로 나갔다가 처음 보는 화면으로 돌아오면, 그 버튼이 늦게 연 화면이다', async () => {
    const engine = new FastApp({ home: ['Home', [['Slow', 'page'], ['Other', null]]], page: ['Page', [['Link', OUT]]] });
    /** Slow 를 누르면 다음에 누른 뒤에야 Page 가 뜨고, 그 누름은 Page 의 Link 에 닿는다 */
    let held = false;
    const act = engine.act.bind(engine);
    engine.act = async (what, o) => {
      const node = 'ref' in what ? engine.tree().children!.find((n) => n.ref === what.ref) : undefined;
      if (node?.text === 'Slow' && !held) { held = true; return { ...(await engine.observe({ foreground: true })), outcome: 'done', changed: false }; }
      if (node?.text === 'Other' && held && engine.stack.length === 1) { engine.stack.push('page'); engine.go(OUT); engine.setRoot(engine.tree()); return { ...(await engine.observe({ foreground: true })), outcome: 'done', changed: true }; }
      return act(what, o);
    };
    const r = await explore(engine, { maxSteps: 20 });
    expect(named(r.graph)).toContain('Home --Slow--> Page');
    expect(named(r.graph)).not.toContain('Home --Other--> outside');
    expect(unreached(r.graph)).toEqual([]);
    expect(parseScreenGraph(JSON.parse(JSON.stringify(r.graph)))).toMatchObject({ ok: true });
  });

  it('앱 밖에서 돌아온 화면은, 내용이 달라져 있어도 떠난 화면이다', async () => {
    /** 찾은 기사 목록. 기사(앱 밖)를 읽고 돌아오면 목록의 버튼이 여럿 달라져 있다 */
    class Results extends FastApp {
      read = false;
      override nodes(s: string): SemanticNode[] {
        if (s === 'home') return [text('t', 'Reader', 0), button('b-results', 'Find', 60), button('b-about', 'About', 120)];
        if (s === 'about') return [text('t', 'About', 0), button('b-x', 'Version', 60)];
        return [text('t', 'Updates', 0), ...['Clear', 'Sort', 'Back', ...(this.read ? ['Hide', 'Mute', 'Share all'] : ['Follow', 'Listen'])].map((w, i) => button(`b-${w}`, w, 60 + 60 * i)), button('b-article', 'Read the article', 480)];
      }
      override tapped({ ref }: SemanticNode): void { if (ref === 'b-article') { this.read = true; this.outside = true; } else if (ref === 'b-results' || ref === 'b-about') this.stack.push(ref.slice(2)); }
    }
    const r = await explore(new Results(), { maxSteps: 40 });
    expect(titles(r).sort()).toEqual(['About', 'Reader', 'Updates']);
    expect(r.graph.history.filter((e) => 'from' in e && e.from === 'outside').map((e) => r.graph.screens.find((s) => s.id === e.arrived)?.title)).toContain('Updates');
    expect(unreached(r.graph)).toEqual([]);
  });

  it('앱 밖에서 돌아온 화면의 일부만 먼저 왔어도 떠난 화면이다', async () => {
    /** 돌아온 직후 두 번 읽을 동안은 탭과 버튼 하나만 있다 */
    class Partial extends FastApp {
      half = 0;
      override nodes(s: string): SemanticNode[] { const all = super.nodes(s); return this.half > 0 && s === 'list' ? all.slice(1, 2) : all; }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        const out = this.outside;
        if (!out && this.half > 0 && this.half-- === 1) { this.setRoot(this.tree()); return { ...(await this.observe({ foreground: true })), outcome: what.action === 'wait' ? 'done' : 'moved', changed: true }; }
        const seen = await super.act(what, o);
        if (!out || this.outside) return seen;
        this.half = 2;
        this.setRoot(this.tree());
        return { ...seen, ...(await this.observe({ foreground: true })) };
      }
    }
    const r = await explore(new Partial({ home: ['Home', [['List', 'list']]], list: ['List', [['Alpha', null], ['Website', OUT], ['Beta', null]]] }), { maxSteps: 20 });
    expect(titles(r).sort()).toEqual(['Home', 'List']);
    expect(unreached(r.graph)).toEqual([]);
  });

  it('뒤로 눌러 끝난 앱을 다시 부르면 첫 화면이다. 그 사이 내용이 달라졌어도 새 화면으로 적지 않는다', async () => {
    /** 담기를 누르면 첫 화면의 버튼이 거의 다 바뀐다. 첫 화면에서 뒤로 가면 앱이 끝난다 */
    class Ends extends FastApp {
      kept = false;
      override nodes(s: string): SemanticNode[] { return s === 'home' ? [text('t', 'Reader', 0), ...['Open topic', ...(this.kept ? ['Latest', 'Saved', 'Share', 'Mute'] : ['Skip', 'Pick'])].map((w, i) => button(`b-${w}`, w, 60 + 60 * i))] : [text('t', 'Topic', 0), button('b-Keep', 'Keep', 60)]; }
      override tapped({ ref }: SemanticNode): void { if (ref === 'b-Open topic') this.stack.push('topic'); else if (ref === 'b-Keep') { this.kept = true; this.stack = ['topic']; } }
    }
    const r = await explore(new Ends(), { maxSteps: 12 });
    expect(r.graph.history.some((e) => 'from' in e && e.arrived === 'outside')).toBe(true);
    expect(titles(r).sort()).toEqual(['Reader', 'Topic']);
    expect(unreached(r.graph)).toEqual([]);
  });

  /** 처음에는 주제를 고르는 첫 화면, 고른 뒤에는 기사 목록인 첫 화면. 제목과 탭은 같다. 주제 화면에서 팔로우를 바꾸면 목록의 버튼이 달라진다. 탭마다 보던 화면이 남는다 */
  class Feed extends FastApp {
    done = false; other = false; tab = 'home';
    kept: Record<string, string[]> = {};
    override launch(reset: boolean): void { this.kept = {}; this.tab = 'home'; super.launch(reset); }
    override nodes(s: string): SemanticNode[] {
      const tabs = [['home', 'For you'], ['saved', 'Saved'], ['topics', 'Interests']].map(([k, w], i) => button(`tab-${k}`, w!, 640, { rect: { x: i * 120, y: 640, width: 120, height: 60 }, ...(this.tab === k ? { role: 'group', states: { selected: true } } : {}) }));
      const rows = (words: string[]): SemanticNode[] => words.map((w, i) => button(`r-${w}`, w, 60 + 50 * i, { rect: { x: 16, y: 60 + 50 * i, width: 328, height: 40 } }));
      const page: Record<string, [string, string[]]> = {
        home: ['Reader', this.done ? ['Find', ...(this.other ? ['Maps weekly', 'Maps guide', 'Maps videos'] : ['Kotlin weekly', 'Kotlin guide']), 'Kotlin'] : ['Find', 'Pick one', 'Pick two', 'Pick three', 'Pick four', 'Pick five', 'Done']],
        saved: ['Library', ['Sort']], topics: ['All topics', ['Order', 'Filter']], find: ['Recent', ['Clear']], topic: ['Kotlin', ['Follow']],
      };
      return [text('t', page[s]![0], 0), ...rows(page[s]![1]), ...tabs];
    }
    override tapped({ ref }: SemanticNode): void {
      if (ref.startsWith('tab-')) { this.kept[this.tab] = this.stack; this.tab = ref.slice(4); this.stack = this.kept[this.tab] ?? [this.tab]; }
      else if (ref === 'r-Done') this.done = true; else if (ref === 'r-Follow') this.other = true; else if (ref === 'r-Kotlin') this.stack.push('topic'); else if (ref === 'r-Find') this.stack.push('find');
    }
  }

  it('다시 띄운 첫 화면은, 첫 화면으로 본 적 있는 것들 가운데 가장 닮은 것이다', async () => {
    const app = new Feed(), r = await explore(app, { maxSteps: 40 });
    const [pick, list] = r.graph.screens.filter((s) => s.title === 'Reader');
    expect([pick, list].map((s) => s?.actions.some((a) => a.label === 'Kotlin'))).toEqual([false, true]);
    // 목록이 달라진 채로 다시 띄운다
    await app.session.restart(app.appId);
    const again = await explore(app, { maxSteps: 2, resume: r.graph });
    expect(again.graph.history.filter((e) => 'launch' in e).at(-1)).toMatchObject({ arrived: list!.id });
    expect(pick!.actions.some((a) => a.label.startsWith('Maps'))).toBe(false);
  });

  it('미뤄 둔 화면에서 갈 길이 없으면, 앱을 다시 띄우기 전에 거기 남은 뒤로를 해 본다', async () => {
    /** 옆 화면에서 뒤로 가면 지나온 적 없는 화면이 나와, 지나온 길이 거기서 끊긴다 */
    class Aside extends FastApp {
      override go(to: string | null | undefined): void { if (to === 'side') this.stack.push('aisle', 'side'); else super.go(to); }
    }
    const dead = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'].map((w): [string, null] => [w, null]);
    const r = await explore(new Aside({ home: ['Home', [['Hub', 'hub'], ['Other', 'other']]], hub: ['Hub page', [['Jump', 'side'], ...dead]], side: ['Side', [['Copy', null]]], aisle: ['Aisle', [['Print', null]]], other: ['Other page', [['Edit', null], ['Rename', null]]] }), { maxSteps: 14 });
    expect(titles(r)).toContain('Other page');
    expect(r.stats.launches).toBe(1);
  });

  it('고르기 단추로 고른 것만 달라진 화면은 같은 화면이다. 누른 것이 아닌 것이 골라졌어도 그 이동을 적지 않는다', async () => {
    /** Compose 의 고르기 행: 고른 행은 누를 수 없어 group 으로 온다. Android 테마에서는 색 고르기가 없다 */
    class Theme extends FastApp {
      picked: Record<string, string> = { brand: 'Default', color: 'Yes', mode: 'Dark' };
      constructor(private slips: number) { super(); }
      override nodes(s: string): SemanticNode[] {
        if (s === 'home') return [text('t', 'Reader', 0), button('b-settings', 'Settings', 60)];
        const rows: Array<[string, string[]]> = [['brand', ['Default', 'Android']], ...(this.picked.brand === 'Default' ? [['color', ['Yes', 'No']] as [string, string[]]] : []), ['mode', ['System default', 'Light', 'Dark']]];
        return [text('t', 'Theme settings', 0), ...rows.flatMap(([k, words]) => words.map((w) => ({ ...button(`${k}:${w}`, w, 0), ...(this.picked[k] === w ? { role: 'group', states: { checked: true } } : {}) }))).map((n, i) => ({ ...n, rect: { x: 16, y: 60 + 60 * i, width: 328, height: 56 } }))];
      }
      override tapped({ ref }: SemanticNode): void {
        const [k, w] = ref.split(':');
        if (ref === 'b-settings') this.stack.push('settings');
        else if (w === 'Android' && this.slips-- > 0) this.picked.mode = 'System default'; // 실기 지도에서 한 번 나온 것: 까닭은 모른다
        else if (w) this.picked[k!] = w;
      }
    }
    const run = async (slips: number) => { const { graph } = await explore(new Theme(slips), { maxSteps: 40 }); return { graph, settings: graph.screens.filter((s) => s.title === 'Theme settings') }; };
    const { graph, settings } = await run(0);
    // 색 고르기가 있는 것과 없는 것
    expect(settings.map((s) => s.elements.some((e) => e.text === 'Yes'))).toEqual([true, false]);
    expect(named(graph).filter((m) => m.startsWith('Theme') && !m.endsWith('Reader'))).toEqual(['Theme settings --Android--> Theme settings', 'Theme settings --Default--> Theme settings']);
    expect(unreached(graph)).toEqual([]);
    const slipped = await run(1);
    expect(slipped.settings).toHaveLength(1);
    expect(named(slipped.graph)).not.toContain('Theme settings --Android--> Theme settings');
  });

  it('미뤄 둔 화면만 남았으면 앱을 다시 띄우지 않고 이어 한다', async () => {
    const many = Array.from({ length: 9 }, (_, i): [string, null] => [`Option ${String.fromCharCode(65 + i)}`, null]);
    const r = await explore(new FastApp({ home: ['Home', [['Settings', 'settings']]], settings: ['Settings', many] }), { maxSteps: 11 });
    expect(r.stats.launches).toBe(1);
    expect(r.graph.screens.find((s) => s.title === 'Settings')!.tried.length).toBeGreaterThan(7);
  });

  it('의심 가는 이동을 다시 해 보려고 앱을 다시 띄우지는 않는다', async () => {
    // 목록을 떠난 뒤로는 앞으로만 가는 앱: 돌아가는 길은 앱을 다시 띄우는 것뿐이다
    class NoBack extends FastApp { override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> { return what.action === 'back' ? { ...(await this.observe({ foreground: true })), outcome: 'done', changed: false } : super.act(what, o); } }
    const pages = Object.fromEntries(Array.from({ length: 60 }, (_, i) => { const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)); return [`p${i}`, [`Page ${c}`, [[`Next ${c}`, `p${i + 1}`]]]]; })) as Buttons;
    const app = new NoBack({ home: ['Home', [['List', 'list']]], list: ['List', [['Alpha', 'p0'], ['Beta', null]]], ...pages });
    app.late = { label: 'Alpha', shows: 'after' };
    const r = await explore(app, { maxSteps: 60 });
    expect(named(r.graph)).toContain('List --Beta--> Page AA');
    expect(r.stats).toMatchObject({ launches: 1, rechecked: 0 });
  });

  it('늘 있는 버튼이 많아도 떠난 화면의 제목이 없으면 넘어오기를 더 기다리지 않는다', () => {
    const view = (title: string, ...labels: string[]) => viewOf({ ref: 'r', role: 'root', rect: { x: 0, y: 0, width: 360, height: 720 }, children: [text('t', title, 0), ...labels.map((l, i) => (l.startsWith('=') ? text(`x${i}`, l.slice(1), 60 + 60 * i) : button(`b${i}`, l, 60 + 60 * i)))] }, 'android');
    const list = view('List', 'Home', 'Search', 'Alpha');
    expect(leavesTitle(list, view('Alpha page', 'Home', 'Search', 'Copy'))).toBe(false);
    expect(leavesTitle(list, view('Alpha page', 'Home', 'Search', 'Copy', '=List'))).toBe(true);
    expect(leavesTitle(list, view('Alpha page', 'Home', '=Alpha page', 'Copy'))).toBe(true);
  });

  it('버튼 하나로 첫 화면이 보관함을 닮아져도, 고른 탭이 다르면 보관함으로 보지 않는다', async () => {
    /** Done 을 누르면 관심사 칸이 사라지고, 보관함처럼 기사와 주제 버튼만 남는다 */
    class Home extends FastApp {
      done = false;
      override nodes(s: string): SemanticNode[] {
        const tabs = [['home', 'For you'], ['saved', 'Saved']].map(([k, w], i) => button(`tab-${k}`, w!, 640, { rect: { x: i * 180, y: 640, width: 180, height: 60 }, ...(s === k ? { states: { selected: true } } : {}) }));
        const rows = (words: string[]): SemanticNode[] => words.map((w, i) => button(`r-${w}`, w, 120 + 60 * i));
        if (s === 'saved') return [text('t', 'Saved items', 0), ...rows(['Search', 'Settings', 'Bookmark', 'Share']), ...tabs];
        return [text('t', 'Reader', 0), ...rows(this.done ? ['Search', 'Settings', 'Bookmark', 'Listen'] : ['Search', 'Settings', 'News', 'Music', 'Sports', 'Travel', 'Done']), ...tabs];
      }
      override tapped({ ref }: SemanticNode): void { if (ref.startsWith('tab-')) this.stack = [ref.slice(4)]; else if (ref === 'r-Done') this.done = true; }
    }
    const r = await explore(new Home(), { maxSteps: 40 });
    expect(r.graph.screens.find((s) => s.title === 'Saved items')!.titles).toEqual(['Saved items']);
    expect(titles(r).filter((t) => t === 'Saved items')).toHaveLength(1);
    expect(unreached(r.graph)).toEqual([]);
  });

  it('탭 막대만 먼저 바뀐 모습은 아는 화면과 같아 보여도 도착한 화면이 아니다', async () => {
    /** 두 탭이 저마다 보던 화면을 남긴다. 탭을 누르면 고른 탭이 먼저 바뀌고, 내용은 기다려야 온다 */
    class Rail extends FastApp {
      tab = 'home'; shown: string | undefined;
      kept: Record<string, string[]> = {};
      override nodes(s: string): SemanticNode[] {
        const at = this.shown ?? s;
        const tabs = [['home', 'For you'], ['saved', 'Saved']].map(([k, w], i) => button(`tab-${k}`, w!, 640, { rect: { x: i * 180, y: 640, width: 180, height: 60 }, ...(this.tab === k ? { states: { selected: true } } : {}) }));
        const page: Record<string, [string, string[]]> = { home: ['Reader', ['Find', 'News']], saved: ['Library', ['Find', 'Sort']], find: ['Recent searches', ['Back', 'Clear']], news: ['News page', ['Back', 'Share', 'Listen']] };
        return [text('t', page[at]![0], 0), ...page[at]![1].map((w, i) => button(`r-${w}`, w, 120 + 60 * i)), ...tabs];
      }
      override tapped({ ref }: SemanticNode): void {
        if (ref.startsWith('tab-')) { this.kept[this.tab] = this.stack; this.tab = ref.slice(4); this.stack = this.kept[this.tab] ?? [this.tab]; }
        else if (ref === 'r-Find') this.stack.push('find'); else if (ref === 'r-News') this.stack.push('news'); else if (ref === 'r-Back') this.stack.pop();
      }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        const from = this.at, tab = this.tab;
        if (this.shown) { this.shown = undefined; this.setRoot(this.tree()); if (what.action !== 'wait') return { ...(await this.observe({ foreground: true })), outcome: 'moved', changed: true }; }
        const seen = await super.act(what, o);
        if (this.tab === tab) return seen;
        this.shown = from;
        this.setRoot(this.tree());
        return { ...seen, ...(await this.observe({ foreground: true })) };
      }
    }
    const r = await explore(new Rail(), { maxSteps: 40, settleMs: 1000 });
    expect(r.stats.moved).toBe(0);
    for (const m of r.graph.moves) {
      const [from, to] = [m.from, m.to].map((id) => r.graph.screens.find((s) => s.id === id)) as [ScreenGraph['screens'][number], ScreenGraph['screens'][number] | undefined];
      if (to && ['For you', 'Saved'].includes(from.actions.find((a) => a.id === m.action)!.label)) expect(to.title).not.toBe(from.title);
    }
  });

  it('제목이 모두 같아도 버튼이 다른 화면은 따로 둔다', async () => {
    const same: Buttons = { a: ['App', [['Next', 'b'], ['One', null], ['Two', null]]], b: ['App', [['Continue', 'c'], ['Three', null], ['Four', null]]], c: ['App', [['Finish', 'd'], ['Five', null], ['Six', null]]], d: ['App', [['Seven', null], ['Eight', null], ['Nine', null]]] };
    const r = await explore(new FastApp(same, 'a'), { maxSteps: 40 });
    expect(r.graph.screens).toHaveLength(4);
  });

  it('앱 밖에서 뒤로 눌러 돌아오지 못하면, 끝내지 않고 앞으로 불러 보던 화면에서 이어 간다', async () => {
    /** 바깥 앱이 두 겹이라 뒤로 한 번으로는 돌아오지 못한다 */
    class Deep extends FastApp {
      deep = false;
      override go(to: string | null | undefined): void { super.go(to); this.deep = this.outside; }
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        if (what.action === 'back' && this.deep) { this.deep = false; return { ...(await this.observe({ foreground: true })), outcome: 'done', changed: true }; }
        return super.act(what, o);
      }
    }
    const app = new Deep({ home: ['Home', [['List', 'list']]], list: ['List', [['Website', '<external>'], ['Beta', null]]] });
    const r = await explore(app, { maxSteps: 4 });
    expect(app.sessionCalls.filter((c) => c === 'open')).toHaveLength(1);
    expect(r.stats.launches).toBe(1);
    expect(r.graph.history.filter((e) => 'from' in e && e.from === 'outside').map((e) => e.arrived)).toEqual(['outside', 's2']);
  });

  it('저절로 바뀌는 화면이라 한 번 멈췄으면, 다음에는 누를 것이 그 자리에 있는지만 본다', async () => {
    class Ticks extends FastApp {
      stopped = false;
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        if (what.action === 'tap' && !o.loose && !this.stopped) { this.stopped = true; this.acts.push(['멈춤', o]); return { ...(await this.observe({ foreground: true })), outcome: 'moved', changed: true }; }
        return super.act(what, o);
      }
    }
    const engine = new Ticks(small);
    const r = await explore(engine, { maxSteps: 40 });
    expect(engine.acts.slice(0, 3).map(([what, o]) => [what, o.loose])).toEqual([['멈춤', false], ['List', true], ['wait', undefined]]);
    expect(r.endedBy).toBe('done');
    expect(titles(r).sort()).toEqual(['Alpha page', 'Help', 'Home', 'List']);
  });

  it('기기가 못 한다고 하면(undefined) 예전 방식으로 하고, 결과가 같다', async () => {
    class Old extends FastApp { override async act(): Promise<never> { return undefined as never; } }
    const [a, b] = [await explore(new Old()), await explore(new ButtonApp())];
    expect(JSON.stringify(a.graph)).toBe(JSON.stringify(b.graph));
    expect(a.stats.settled).toBe(0);
  });

  it('그림은 뒤에서 받아 저장하고 끝나기 전에 모두 기다린다. 못 받은 화면은 그림 없이, 저장이 실패하면 그래프를 남기고 오류', async () => {
    class Later extends FastApp {
      n = 0; done = 0;
      override async act(what: SettledAction, o: SettledOptions = {}): Promise<SettledScreen> {
        const seen = await super.act(what, o), n = ++this.n;
        return o.steady ? { ...seen, pixelsLater: async () => { await new Promise((ok) => setTimeout(ok, 30)); this.done++; return n % 2 ? new Uint8Array([n]) : undefined; } } : seen;
      }
    }
    const shots = new Set<string>(), engine = new Later();
    const r = await explore(engine, { saveScreenshot: async (p) => { shots.add(p); } });
    expect(engine.done).toBeGreaterThan(1);
    expect(shots.size).toBeLessThan(r.graph.screens.length);
    expect(r.graph.screens.flatMap((s) => s.screenshot ?? []).sort()).toEqual([...shots].sort());
    // 그림을 못 잡는 기기(Android 11 미만)는 스냅샷으로 찍는다
    const plain = await explore(new FastApp(), { saveScreenshot: async () => {} });
    expect(plain.graph.screens.every((s) => s.screenshot)).toBe(true);
    let steps = 0;
    await expect(explore(new Later(), { saveGraph: async (g) => { steps = g.steps; }, saveScreenshot: async () => { throw new Error('디스크가 참'); } })).rejects.toThrow('디스크가 참');
    expect(steps).toBeGreaterThan(5);
  });
});

describe('예시 상점', () => {
  const shop = (o: Partial<ExploreAppOptions> = {}) => explore(new ShopApp(), { reset: true, settings: { inputs: { default: '머그컵' } }, ...o });

  it.each([[10, 4], [15, 6], [20, 7], [30, 8], [35, 9], [40, 10], [52, 10], [80, 10]])('조작 %i번에 QA Factory 의 %i개보다 적지 않게 찾는다', async (maxSteps, python) => {
    expect((await shop({ maxSteps })).graph.screens.length).toBeGreaterThanOrEqual(python);
  });

  it('상품 상세 셋은 한 화면이다', async () => {
    const { graph } = await shop();
    expect(graph.screens.find((s) => s.title === '린넨 셔츠')!.titles).toEqual(['린넨 셔츠', '캔버스 가방', '머그컵']);
  });

  it('돌아서 만든 그래프로 만든 테스트가 같은 앱에서 모두 통과한다', async () => {
    const { graph } = await shop();
    expect(await runScreenTests(graph, new ShopApp())).toEqual({ made: 10, failed: [] });
  });

  it('요소마다 그 화면에서 하나로 정해지는 질의를 남긴다', async () => {
    const { graph } = await shop();
    const home = graph.screens.find((s) => s.title === '오늘의 상품')!;
    expect(home.elements.filter((e) => e.does?.includes('tap')).every((e) => e.find)).toBe(true);
    expect(home.actions.find((a) => a.label === '린넨 셔츠')!.find).toEqual({ text: '린넨 셔츠', exact: true });
  });
});

describe('조작 수를 아끼는 규칙', () => {
  const options = Array.from({ length: 8 }, (_, i): [string, null] => [`Option ${String.fromCharCode(65 + i)}`, null]);

  it('선택지만 가득한 화면은 미뤄 두고 깊은 화면으로 간다', async () => {
    const app: Buttons = { home: ['Home', [['Settings', 'settings'], ['Deep', 'd1']]], settings: ['Settings', options], d1: ['Level one', [['Next', 'd2']]], d2: ['Level two', [['Further', 'd3']]], d3: ['Level three', []] };
    const r = await explore(new ButtonApp(app), { maxSteps: 10 });
    expect(titles(r)).toContain('Level three');
    const settings = r.graph.screens.find((s) => s.title === 'Settings')!;
    expect(settings.actions.length).toBeGreaterThan(settings.tried.length);
  });

  it('다른 곳에 남은 것이 없으면 미뤄 둔 화면을 마저 한다', async () => {
    const r = await explore(new ButtonApp({ home: ['Home', [['Settings', 'settings']]], settings: ['Settings', options] }), { maxSteps: 100 });
    expect(r.endedBy).toBe('done');
    expect(r.graph.screens.every((s) => s.tried.length === s.actions.length)).toBe(true);
  });

  it('같은 모양을 더 누르기 전에 다른 모양을 누른다(하나 고르고 완료)', async () => {
    class Onboarding extends StackApp {
      picked = new Set<string>();
      topics = ['Headlines', 'UI', 'Compose', 'Architecture', 'View', 'Testing'];
      constructor() { super('welcome'); }
      nodes(s: string): SemanticNode[] {
        if (s === 'feed') return [text('t', 'Feed', 0), button('a', 'Article', 60)];
        return [text('t', 'Welcome', 0), ...this.topics.map((t, i) => button(`p${i}`, t, 60 + 30 * i, { rect: { x: 0, y: 60 + 30 * i, width: 100, height: 20 } })), button('done', 'Done', 400, this.picked.size ? {} : { states: { disabled: true } })];
      }
      tapped({ ref }: SemanticNode): void { if (ref === 'done') this.stack.push('feed'); else if (ref.startsWith('p')) this.picked.add(ref); }
    }
    expect(titles(await explore(new Onboarding(), { maxSteps: 2 }))).toContain('Feed');
  });

  it('avoid 에 적은 것은 누르지도, 할 수 있는 조작으로 적지도 않는다', async () => {
    const { graph } = await explore(new ButtonApp(), { settings: { avoid: ['privacy POLICY'] } });
    expect(graph.screens.flatMap((s) => s.actions).some((a) => a.label === 'Privacy policy')).toBe(false);
  });

  it('기록과 다른 곳으로 간 이동은 다음에 길로 쓰지 않는다', async () => {
    // 처음에는 A 를 열고 그 뒤로는 늘 B 를 연다(마지막에 본 것을 다시 여는 탭)
    class Tab extends ButtonApp { n = 0; override go(to: string | null | undefined): void { super.go(to === 'a' && this.n++ > 0 ? 'b' : to); } }
    const r = await explore(new Tab({ home: ['Home', [['Go', 'a']]], a: ['Screen A', options.slice(0, 6)], b: ['Screen B', []] }), { maxSteps: 60 });
    expect(r.endedBy).toBe('done'); // A 에 남은 것이 있어도 헛걸음을 되풀이하지 않고 끝난다
    expect(titles(r)).toEqual(['Home', 'Screen A', 'Screen B']);
  });
});

describe('같은 화면인가', () => {
  it('이름이 바뀌는 켜고 끄기는 한 화면이고, 제목이 다르면 따로다', async () => {
    class Follow extends StackApp {
      following = false;
      constructor() { super('topic'); }
      nodes(s: string): SemanticNode[] { return s === 'topic' ? [text('t', 'Compose', 0), button('f', this.following ? 'Following' : 'Follow', 50), button('a', 'About', 120)] : [text('t', 'About', 0), button('l', 'Licenses', 50), button('x', 'About', 120)]; }
      tapped({ ref }: SemanticNode): void { if (ref === 'f') this.following = !this.following; else if (ref === 'a') this.stack.push('about'); }
    }
    const r = await explore(new Follow(), { maxSteps: 30 });
    expect(titles(r).sort()).toEqual(['About', 'Compose']);
    const topic = r.graph.screens.find((s) => s.title === 'Compose')!;
    expect(topic.actions.map((a) => a.label)).toEqual(expect.arrayContaining(['Follow', 'Following']));
    expect(topic.fingerprints).toHaveLength(2);
  });

  it('민 목록은 같은 화면이고, 새로 나온 항목은 해 볼 것에 더한다', async () => {
    class Feed extends StackApp {
      card = 'First';
      constructor() { super('feed'); }
      nodes(): SemanticNode[] { return [{ ref: 'list', role: 'list', rect: { x: 0, y: 0, width: 360, height: 700 }, children: [button('c', this.card, 10)] }]; }
      tapped(): void {}
      override async perform(...a: Parameters<StackApp['perform']>): Promise<void> { await super.perform(...a); if (a[1] === 'scroll') { this.card = 'Second'; this.setRoot(this.tree()); } }
    }
    const r = await explore(new Feed(), { maxSteps: 6 });
    expect(r.graph.screens).toHaveLength(1);
    expect(r.graph.screens[0]!.actions.map((a) => a.label)).toEqual(expect.arrayContaining(['First', 'Second']));
  });

  const shared: Array<[string, null]> = [['Share', null], ['Rename', null], ['Flavor Profile', null], ['Recipe', null]];
  it('제목이 누른 항목의 이름인 상세 화면은 닮아도 따로 두고, 이름이 아니면 하나로 묶는다. 모양이 다른 화면은 가른다', async () => {
    const r = await explore(new ButtonApp({
      home: ['Donuts', [['Classic', 'classic'], ['Custard', 'custard'], ['Third one', 'third'], ['Sales', 'sales']]],
      classic: ['The Classic', [...shared, ['Dough, Plain', null], ['Topping, Sprinkles', null]]],
      custard: ['Custard', [...shared, ['Dough, Lemonade', null], ['Topping, Lemon Lines', null]]],
      third: ['Maple bar', [...shared, ['Dough, Maple', null], ['Topping, Maple Lines', null]]],
      sales: ['Sales History', [['Month', null], ['Year', null], ['Share', null]]],
    }, 'home', false), { maxSteps: 60 });
    expect(titles(r)).toEqual(['Donuts', 'The Classic', 'Custard', 'Sales History']);
    expect(r.graph.screens[1]!.titles).toEqual(['The Classic', 'Maple bar']);
  });

  /** Now in Android 를 닮은 앱: 주제 화면은 버튼이 모두 같고 제목만 다르다. 탭마다 보던 화면이 남고, 주제 화면의 뒤로 화살표에는 이름이 없다 */
  class Topics extends FastApp {
    tab = 'home'; followed = new Set<string>();
    kept: Record<string, string[]> = {};
    constructor(readonly names = ['Compose', 'Android TV', 'Testing'], readonly many = false) { super(); }
    override launch(reset: boolean): void { this.kept = {}; this.tab = 'home'; super.launch(reset); }
    override nodes(s: string): SemanticNode[] {
      const tabs = [['home', 'For you'], ['list', 'Interests']].map(([k, w], i) => button(`tab-${k}`, w!, 640, { rect: { x: i * 180, y: 640, width: 180, height: 60 }, ...(this.tab === k ? { states: { selected: true } } : {}) }));
      const toggle = (n: string, y: number): SemanticNode => { const on = this.followed.has(n); return button(`f-${n}`, on ? 'Unfollow' : 'Follow', y, { role: 'checkbox', states: on ? { checked: true } : {} }); };
      if (s === 'home') return [text('t', 'Reader', 0), button('news', 'News', 60), ...tabs];
      if (s === 'news') return [text('t', 'News', 0), button('share', 'Share', 60), ...tabs];
      if (s === 'list') return [text('t', 'Interests', 0), ...this.names.flatMap((n, i) => [button(`go-${n}`, n, 60 + 40 * i, { rect: { x: 0, y: 60 + 40 * i, width: 200, height: 30 } }), { ...toggle(n, 60 + 40 * i), rect: { x: 220, y: 60 + 40 * i, width: 100, height: 30 } }]), ...tabs];
      const all = this.many ? ['one', 'two', 'three'].map((w, i) => button(`m-${w}`, `${w}: ${this.followed.has(s) ? 'followed' : 'not followed'}`, 200 + 60 * i)) : [];
      return [button('up', '', 0, { rect: { x: 0, y: 0, width: 40, height: 40 } }), text('t', s, 50), toggle(s, 100), button('open', 'Read more', 150), ...all, ...tabs];
    }
    override tapped({ ref }: SemanticNode): void {
      if (ref.startsWith('tab-')) { const to = ref.slice(4); if (to === this.tab) return; this.kept[this.tab] = this.stack; this.tab = to; this.stack = this.kept[to] ?? [to]; }
      else if (ref.startsWith('go-')) this.stack.push(ref.slice(3));
      else if (ref.startsWith('f-')) { if (!this.followed.delete(ref.slice(2))) this.followed.add(ref.slice(2)); }
      else if (ref === 'up') this.stack.pop();
      else if (ref === 'news') this.stack.push('news');
    }
  }
  const one = (g: ScreenGraph, title: string): ScreenGraph['screens'][number] => { const all = g.screens.filter((s) => s.title === title); expect(all.map((s) => s.title)).toEqual([title]); return all[0]!; };

  it('버튼이 모두 같아도 주제마다 다른 화면이고, 만든 테스트는 그 주제로 간다', async () => {
    const { graph } = await explore(new Topics(), { maxSteps: 40 });
    expect(titles({ graph }).sort()).toEqual(['Android TV', 'Compose', 'Interests', 'News', 'Reader', 'Testing']);
    for (const n of ['Compose', 'Android TV', 'Testing']) expect(one(graph, n).titles).toEqual([n]);
    expect(parseScreenGraph(JSON.parse(JSON.stringify(graph)))).toMatchObject({ ok: true });
    expect(await runScreenTests(graph, new Topics())).toEqual({ made: 6, failed: [] });
  });

  it('조작은 처음 본 주제에서 해 보고, 다른 주제의 것은 다른 곳에 남은 것이 없을 때 한다', async () => {
    const { graph } = await explore(new Topics(), { maxSteps: 200 });
    const first = graph.history.findIndex((h) => 'action' in h && h.from === one(graph, 'Android TV').id && h.action.includes('Read more'));
    const rest = graph.history.map((h, i) => ('action' in h && [one(graph, 'Compose').id, one(graph, 'News').id].includes(h.from) && h.action.includes(h.from === one(graph, 'News').id ? 'Share' : 'Read more') ? i : -1));
    expect(first).toBeGreaterThan(Math.max(...rest));
  });

  it('이름으로 여는 화면이 아주 많으면 정한 수까지만 따로 둔다', async () => {
    const names = Array.from({ length: 30 }, (_, i) => `Topic ${String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))}`);
    class Long extends Topics { override tree(): SemanticNode { return { ...super.tree(), rect: { x: 0, y: 0, width: 360, height: 2000 } }; } }
    const { graph } = await explore(new Long(names), { maxSteps: 400 });
    expect(graph.screens.filter((s) => s.title.startsWith('Topic ')).length).toBe(20);
  });

  it('탭이 다시 연 주제에서 이름 없는 화살표로 돌아온 목록은, 그 사이 팔로우해서 달라졌어도 전에 본 목록이다', async () => {
    // 실기 지도에서 Interests 가 둘로 나뉜 순서: 목록 → 주제 → 팔로우 → 다른 탭 → 다시 Interests(주제가 열림) → 화살표
    const order = ['Interests', 'Compose', 'Follow', 'For you', 'News', 'Interests', 'button'];
    let at = 0;
    const { graph } = await explore(new Topics(), { maxSteps: order.length, choose: ({ untried, screen }) => screen.actions.find((a) => a.label === order[at] && (at++, true)) ?? untried[0] });
    expect(graph.history.map((h) => ('action' in h ? h.arrived : '')).at(-1)).toBe(one(graph, 'Interests').id);
  });

  it('팔로우 하나로 버튼 여럿의 글자가 함께 바뀌어도 같은 화면이다', async () => {
    const { graph } = await explore(new Topics(['Compose'], true), { maxSteps: 40 });
    expect(one(graph, 'Compose').fingerprints.length).toBeGreaterThan(1);
  });

  it('조작 대상이 같아도 제목과 고른 탭이 둘 다 다르면 다른 화면이다', async () => {
    class Tabs extends StackApp {
      constructor() { super('home'); }
      nodes(s: string): SemanticNode[] { return [text('t', s === 'home' ? 'Now in Android' : 'Saved', 0), ...['home', 'saved'].map((k, i) => button(k, k, 600, { rect: { x: i * 180, y: 600, width: 180, height: 60 }, ...(s === k ? { states: { selected: true } } : {}) }))]; }
      tapped({ ref }: SemanticNode): void { this.stack = [ref]; }
    }
    expect(titles(await explore(new Tabs()))).toEqual(['Now in Android', 'Saved']);
  });

  it('불러오는 중에 잡힌 모습은 기록하지 않는다. 끝나지 않으면 그 순간으로만 적는다', async () => {
    class Slow extends ButtonApp {
      reads = 0;
      constructor(readonly spins: number) { super({ home: ['Home', [['Feed', 'feed']]], feed: ['Feed', [['Article', null]]] }); }
      override go(to: string | null | undefined): void { super.go(to); this.reads = 0; }
      override async observe(o?: Parameters<ButtonApp['observe']>[0]) {
        const seen = await super.observe(o);
        if (this.at !== 'feed' || this.reads++ >= this.spins) return seen;
        return { ...seen, root: { ...seen.root, children: [text('title', 'Feed', 40), { ref: 'p', role: 'slider', rect: { x: 100, y: 300, width: 100, height: 100 } }] } };
      }
    }
    const once = await explore(new Slow(1), { maxSteps: 20 });
    expect(titles(once)).toEqual(['Home', 'Feed']);
    expect(once.graph.screens[1]!.actions.map((a) => a.label)).toContain('Article');
    expect(once.graph.screens[1]!.loading).toBeUndefined();
    const forever = await explore(new Slow(Infinity), { maxSteps: 4 });
    expect(forever.graph.screens[1]).toMatchObject({ title: 'Feed', loading: true });
  });
});

describe('입력과 창', () => {
  class Search extends StackApp {
    value = '';
    constructor(readonly secure = false) { super('search'); }
    nodes(s: string): SemanticNode[] {
      if (s === 'topic') return [text('t', 'Compose 소개', 0)];
      return [text('t', '검색', 0), { ref: 'q', role: 'textbox', testId: 'searchField', placeholder: '무엇을 찾나요', rect: { x: 0, y: 60, width: 300, height: 40 }, ...(this.value ? { value: this.value } : {}), ...(this.secure ? { states: { secure: true } } : {}) }, ...(this.value === 'Compose' ? [button('r', '결과 보기', 120)] : [])];
    }
    tapped({ ref }: SemanticNode): void { if (ref === 'r') this.stack.push('topic'); }
    override async perform(...a: Parameters<StackApp['perform']>): Promise<void> {
      await super.perform(...a);
      if (a[1] === 'type') this.value += a[2]; else if (a[1] === 'clear') this.value = ''; else return;
      this.keyboardShown = false;
      this.setRoot(this.tree());
    }
  }

  it('칸마다 정한 글자를 한 번 넣고, 그래야 나오는 화면까지 간다. 칸에 담긴 글자는 기록하지 않는다', async () => {
    const engine = new Search();
    const r = await explore(engine, { settings: { inputs: { default: 'x', SEARCH: 'Compose' } } });
    expect(titles(r)).toContain('Compose 소개');
    expect(engine.performed.filter((p) => p.action === 'type')).toHaveLength(1);
    expect(engine.performed.some((p) => p.action === 'press' && p.arg === 'Enter')).toBe(true);
    expect(r.graph.screens[0]!.elements.find((e) => e.role === 'textbox')).toEqual({ key: 'searchField|textbox|무엇을 찾나요', role: 'textbox', testId: 'searchField', placeholder: '무엇을 찾나요', rect: { x: 0, y: 60, width: 300, height: 40 }, does: ['type'], find: { testId: 'searchField' } });
  });

  it('비밀번호 칸에는 넣지 않는다', async () => {
    const engine = new Search(true);
    const r = await explore(engine, { settings: { inputs: { default: 'hunter2' } } });
    expect(engine.performed.some((p) => p.action === 'type')).toBe(false);
    expect(JSON.stringify(r.graph)).not.toContain('hunter2');
  });

  it('Android 권한 창은 "앱 사용 중에만 허용" 을 누르고 화면으로 적지 않는다', async () => {
    class Asks extends ButtonApp {
      asked = false;
      override tree(): SemanticNode {
        if (this.asked || this.at !== 'settings') return super.tree();
        const b = (id: string, name: string, y: number): SemanticNode => button(id, name, y, { testId: `com.android.permissioncontroller:id/${id}` });
        return { ref: '@', role: 'root', children: [b('permission_deny_button', '허용 안함', 0), b('permission_allow_one_time_button', '이번만 허용', 60), b('permission_allow_foreground_only_button', '앱 사용 중에만 허용', 120)] };
      }
      override tapped(n: SemanticNode): void { if (n.ref.startsWith('permission_')) this.asked = true; else super.tapped(n); }
    }
    const engine = new Asks();
    const r = await explore(engine);
    expect(engine.performed.filter((p) => p.ref.startsWith('permission_')).map((p) => p.ref)).toEqual(['permission_allow_foreground_only_button']);
    expect(titles(r).sort()).toEqual(Object.values(DEMO).map(([t]) => t).sort());
  });

  it('iOS 시스템 알림창은 누르지 않고, 거기까지의 그래프를 남기고 멈춘다', async () => {
    class Alerts extends ButtonApp {
      override tree(): SemanticNode {
        const t = super.tree();
        return this.at === 'search' ? { ...t, children: [{ ref: 'alert', role: 'dialog', testId: 'system-alert', name: '알림을 보내려고 합니다', children: [button('no', '허용 안 함', 0), button('yes', '허용', 60)] }, ...t.children!] } : t;
      }
    }
    const engine = new Alerts();
    const saved: number[] = [];
    const r = await explore(engine, { platform: 'ios', saveGraph: async (g) => { saved.push(g.screens.length); } });
    expect(r).toMatchObject({ endedBy: 'system-alert', detail: expect.stringContaining('허용 안 함') });
    expect(engine.performed.some((p) => p.ref === 'yes' || p.ref === 'no')).toBe(false);
    expect(saved.at(-1)).toBe(r.graph.screens.length);
    expect(parseScreenGraph(r.graph).ok).toBe(true);
  });

  it('떠 있는 화면 키보드는 한 번만 닫는다. 닫아도 떠 있다고 하면 다시 누르지 않는다(뒤로 버튼이라 화면을 떠난다)', async () => {
    class Stuck extends ButtonApp { dismissed = 0; constructor() { super(); this.keyboardShown = true; this.keyboard.dismiss = async () => { this.dismissed++; }; } }
    const engine = new Stuck();
    await explore(engine, { maxSteps: 10 });
    expect(engine.dismissed).toBe(1);
  });

  it('기기가 조작을 거절하면 다시 보고 계속하고, 기기가 사라지면 거기까지 남기고 오류로 끝난다', async () => {
    const { EngineError } = await import('@sinclair/protocol');
    class Flaky extends ButtonApp {
      constructor(readonly code: 'not-actionable' | 'device-unavailable') { super(); }
      override async perform(...a: Parameters<StackApp['perform']>): Promise<void> { if (this.at === 'home' && a[0] === 'b2') throw new EngineError(this.code, '안 됨'); await super.perform(...a); }
    }
    const refused = await explore(new Flaky('not-actionable'));
    expect(titles(refused)).not.toContain('Search');
    expect(titles(refused)).toContain('Settings');
    let last = 0;
    await expect(explore(new Flaky('device-unavailable'), { saveGraph: async (g) => { last = g.screens.length; } })).rejects.toThrow('안 됨');
    expect(last).toBeGreaterThan(1);
  });

  it('iOS 의 고칠 수 없는 글은 입력칸으로 보인다: 거절당해도 멈추지 않고 이어 가고, 그 뒤에 찾은 화면의 같은 글에는 입력하지 않는다. 빈 칸에는 계속 입력한다', async () => {
    const { EngineError } = await import('@sinclair/protocol');
    const box = (ref: string, y: number, extra: Partial<SemanticNode>): SemanticNode => ({ ref, role: 'textbox', rect: { x: 16, y, width: 328, height: 120 }, ...extra });
    class Guide extends ButtonApp {
      typed: string[] = [];
      constructor() {
        super({
          home: ['Guide', [['Camera', 'camera'], ['Maps', 'maps'], ['Search tips', 'search']]],
          camera: ['Camera', [['Take a photo', 'photo'], ['Record a video', null]]], photo: ['Take a photo', [['Use the flash', null]]],
          maps: ['Maps', [['Find a place', null], ['Offline areas', null], ['Transit', null]]],
          search: ['Search tips', [['Recent', null], ['Popular', null]]],
        });
      }
      override nodes(screen: string): SemanticNode[] {
        const about: Record<string, string> = { camera: 'Open the camera and hold it still.', photo: 'Press the shutter once.', maps: 'Type where you want to go.' };
        return [...super.nodes(screen), ...(about[screen] ? [box('about', 500, { value: about[screen] })] : []), ...(screen === 'search' ? [box('query', 500, {})] : [])];
      }
      override async perform(...[ref, action, arg]: Parameters<StackApp['perform']>): Promise<void> {
        if (ref === 'about') { this.typed.push(this.at!); throw new EngineError('not-actionable', '입력할 수 있는 칸이 아님'); }
        if (ref === 'query' && action === 'type') { this.typed.push(this.at!); return; }
        await super.perform(ref, action, arg);
      }
    }
    const engine = new Guide();
    const r = await explore(engine, { platform: 'ios' });
    expect(r.endedBy).toBe('done');
    expect(titles(r).sort()).toEqual(['Camera', 'Guide', 'Maps', 'Search tips', 'Take a photo']);
    expect(engine.typed).toContain('photo');
    expect(engine.typed).not.toContain('maps');
    expect(engine.typed).toContain('search');
    expect(parseScreenGraph(r.graph).ok).toBe(true);
    expect(JSON.stringify(r.graph)).not.toContain('shutter');
  });

  it('새 화면의 그림은 한 장씩, 멈추라고 하면 하던 조작까지만', async () => {
    const shots: string[] = [];
    const stop = new AbortController();
    const r = await explore(new ButtonApp(), { signal: stop.signal, saveScreenshot: async (p, png) => { shots.push(p); expect(png.length).toBeGreaterThan(0); if (shots.length === 3) stop.abort(); } });
    expect(r.endedBy).toBe('stopped');
    expect(shots).toEqual(['screens/s1.png', 'screens/s2.png', 'screens/s3.png']);
    expect(r.graph.screens.map((s) => s.screenshot)).toEqual(shots);
  });

  it('앱을 벗어나 돌아오지 못하면 다시 띄운다', async () => {
    class Leaves extends ButtonApp { constructor() { super({ home: ['Home', [['Away', OUT], ['Other', 'other']]], other: ['Other', []] }); Object.assign(this.session, { back: async () => { if (!this.outside) { this.stack.pop(); this.setRoot(this.tree()); } } }); } }
    const engine = new Leaves();
    const r = await explore(engine);
    expect(titles(r)).toEqual(['Home', 'Other']);
    expect(r.graph.history.filter((h) => 'launch' in h).length).toBe(engine.launches);
  });
});

describe('샘플 웹 상점(흉내)', () => {
  const shop = (o: Partial<ExploreAppOptions> = {}) => explore(new WebShopApp(), { platform: 'web', reset: true, maxSteps: 150, ...o });
  it('세 화면을 찾고 끝까지 돈다. 담은 것이 달라도 장바구니는 한 화면이다', async () => {
    const r = await shop();
    expect(r.endedBy).toBe('done');
    expect(r.graph.screens.map((s) => [s.title, s.location])).toEqual([['상품 목록', '/fixed/'], ['장바구니', '/fixed/#/cart'], ['주문 완료', '/fixed/#/done']]);
    // 빈 장바구니에서 처음 봤어도, 담은 뒤에 나온 조작까지 해 본다
    const cart = r.graph.screens[1]!;
    expect(cart.actions.map((a) => a.label)).toEqual(expect.arrayContaining(['사과 더하기', '사과 삭제', '결제하기']));
    // 비운 뒤에 사라진 줄의 버튼은 누르지 못했으니 해 본 것이 아니다
    expect(cart.actions.filter((a) => !cart.tried.includes(a.id)).every((a) => /빼기|더하기|삭제|결제하기|뒤로/.test(a.label))).toBe(true);
    expect(cart.outOfReach).toBe(true);
  });
  it('담은 것이 있어야 갈 수 있는 화면도, 그래프로 만든 테스트가 처음 갔을 때처럼 담고 간다', async () => {
    expect(await runScreenTests((await shop()).graph, new WebShopApp())).toEqual({ made: 3, failed: [] });
  });
  it('다른 사이트로 나가면 앱 밖이다. 앱의 다른 호스트로 적은 곳은 아니다', async () => {
    class Leaves extends WebShopApp {
      override nodes(at: string): SemanticNode[] { return at === 'help' ? [{ ref: 'h', role: 'heading', name: '도움말', rect: { x: 0, y: 0, width: 100, height: 40 } }] : [...super.nodes(at), button('help', '도움말', 650, { role: 'link', name: '도움말' })]; }
      override tapped(n: SemanticNode): void { if (n.ref === 'help') this.stack.push('help'); else super.tapped(n); }
      override async observe(o?: Parameters<WebShopApp['observe']>[0]) { const s = await super.observe(o); return this.at === 'help' ? { ...s, location: 'https://help.example.com/a', ...(o?.foreground ? { foreground: { app: 'https://help.example.com' } } : {}) } : s; }
    }
    const run = (o: Partial<ExploreAppOptions>) => explore(new Leaves(), { platform: 'web', maxSteps: 150, ...o });
    expect(titles(await run({}))).not.toContain('도움말');
    expect(titles(await run({ hosts: ['help.example.com'] }))).toContain('도움말');
  });
});
