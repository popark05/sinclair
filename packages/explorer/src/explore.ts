// 앱을 돌며 본 화면과 그 사이의 이동을 남긴다(spec 0008). QA Factory 의 탐색 규칙을 Sinclair 의 엔진 계약 위에서 다시 쓴 것.
//
// 화면마다 아직 해 보지 않은 조작을 하나씩 하고, 다 했으면 아는 길로 아직 남은 화면 중 가장 가까운 곳에 간다. 갈 수 없으면 앱을 다시 띄운다.
// 조작 수를 한곳에 다 쓰지 않게 하는 두 가지:
// - 순서: 어디서도 해 보지 않은 것 → 스크롤 → 다른 화면에서 해 본 것(탭 막대) → 뒤로. 같은 모양이 여럿이면 안 해 본 모양부터.
// - 미뤄 두기: 몇 번을 해도 새것이 없는 화면(설정 창의 선택지들)은 두었다가, 다른 곳에 남은 것이 없을 때 돌아온다.
import {
  EngineError, OUTSIDE_APP, SCREEN_GRAPH_LIMITS, SCREEN_GRAPH_SCHEMA, describeSystemAlert, systemAlertOf,
  type Engine, type GraphAction, type GraphMove, type GraphPlatform, type GraphScreen, type Observation, type ScreenGraph, type SemanticNode,
} from '@sinclair/protocol';
import { BACK, candidates, recorded, withFind, type AppSettings } from './actions.ts';
import { kindOfKey, likeness, samePage, sameScreenOtherState, viewOf, type View } from './view.ts';

const MAX_ACTIONS_PER_SCREEN = 40;
/** 한 화면에서 잇따라 새것을 못 찾은 조작이 이만큼이면 미뤄 둔다 */
const PARK_AFTER = 4;
const MAX_TITLES = 8;
/** 처음 보는 화면은 두 번 읽어 같을 때 기록한다(불러오는 중이면 더 읽는다). 그 상한 */
const MAX_READS = 4;
/** 같은 제목의 두 화면을 하나로 볼, 함께 가진 조작 대상의 비율 */
const LOOK_ALIKE = 0.6;
/** 항목 이름이 제목인 화면(상품 상세)은 값을 보이는 글자가 달라 덜 겹친다. 대신 조작 대상의 종류가 거의 같아야 한다 */
const LOOK_ALIKE_OTHER_TITLE = 0.4;
const SAME_SHAPE = 0.8;
/** 권한 창은 잇따라 뜨기도 한다 */
const MAX_PERMISSIONS = 3;

export interface ChoiceContext {
  graph: ScreenGraph; screen: GraphScreen;
  /** 고를 수 있는 조작. 규칙이 고를 것 */
  untried: readonly GraphAction[]; byRule: GraphAction;
  /** 지금 화면(비밀번호 칸은 가려짐) */
  root: SemanticNode;
}
/** 다음 조작을 고른다. 고르지 못하면 undefined(규칙이 정한다) */
export type Choose = (c: ChoiceContext) => GraphAction | undefined | Promise<GraphAction | undefined>;

export interface ExploreAppOptions {
  engine: Engine;
  platform: GraphPlatform;
  /** 앱 id(패키지·번들 id·시작 URL). 없으면 엔진의 기본 앱 */
  app?: string;
  name?: string;
  settings?: AppSettings;
  /** 웹: 시작 주소와 함께 앱으로 볼 다른 호스트 */
  hosts?: readonly string[];
  /** 앱 데이터를 지우고 시작한다(되돌릴 수 없다) */
  reset?: boolean;
  /** 조작 수 상한 */
  maxSteps?: number;
  /** 처음 보는 화면을 다시 읽기까지 기다리는 시간 ms */
  settleMs?: number;
  choose?: Choose;
  log?: (line: string) => void;
  signal?: AbortSignal;
  /** 새 화면의 그림. path 는 graph.json 이 있는 폴더 기준 */
  saveScreenshot?: (path: string, png: Uint8Array) => Promise<void>;
  /** 조작마다 지금까지의 그래프(중간에 끊겨도 남게) */
  saveGraph?: (graph: ScreenGraph) => Promise<void>;
}
/** done = 갈 수 있는 곳에서 다 해 봄, budget = 조작 수를 다 씀, stopped = 멈추라고 함, system-alert = iOS 시스템 알림창이 앱을 가림(사람이 눌러야 한다) */
export type ExploreEnd = 'done' | 'budget' | 'stopped' | 'system-alert';
export interface ExploreAppResult { graph: ScreenGraph; endedBy: ExploreEnd; detail?: string }

class CoveredByAlert extends Error {}
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const untriedOf = (s: GraphScreen): GraphAction[] => s.actions.filter((a) => !s.tried.includes(a.id));
const pair = (a: string, b: string): string => JSON.stringify([a, b]);

/** Android 권한 창의 허용 버튼. 글자는 언어마다 달라 id 로만 본다. "이번만" 은 다음 실행에 다시 물어 고르지 않는다 */
const ALLOW = ['permission_allow_foreground_only_button', 'permission_allow_button'];
function permissionButton(root: SemanticNode): SemanticNode | undefined {
  const found = new Map<string, SemanticNode>();
  const visit = (n: SemanticNode): void => {
    const m = /^[\w.]*\.(?:permissioncontroller|packageinstaller):id\/(\w+)$/.exec(n.testId ?? '');
    if (m && !found.has(m[1]!)) found.set(m[1]!, n);
    for (const c of n.children ?? []) visit(c);
  };
  visit(root);
  return ALLOW.map((id) => found.get(id)).find((n) => n !== undefined);
}

class Explorer {
  private readonly graph: ScreenGraph;
  private readonly screens = new Map<string, GraphScreen>();
  private readonly out = new Map<string, GraphMove[]>();
  /** 화면 → 처음 본 조작 대상들 */
  private readonly signatures = new Map<string, ReadonlySet<string>>();
  private readonly log: (line: string) => void;
  /** 마지막으로 읽은 화면 */
  private view: View | undefined;
  /** 마지막에 읽은 화면이 새 화면이거나 새 조작을 보였는가 */
  private foundNew = false;
  private readonly triedLabels = new Set<string>();
  /** 화면 → 잇따라 새것을 못 찾은 조작 수 */
  private readonly streak = new Map<string, number>();
  /** 기록된 곳으로 가지 않은 적이 있는 이동 */
  private readonly unreliable = new Set<string>();
  /** 앞 화면 앱을 알려 주는 엔진에서, 우리 앱으로 확인된 적이 있는가 */
  private appKnown = false;
  /** 닫아도 떠 있다고 하는 키보드는 다시 닫지 않는다(뒤로 버튼이라 화면을 떠난다) */
  private keyboardStays = false;

  constructor(private readonly o: ExploreAppOptions) {
    this.log = o.log ?? (() => {});
    this.graph = { schema: SCREEN_GRAPH_SCHEMA, app: { platform: o.platform, ...(o.name ? { name: o.name } : {}), ...(o.app ? { id: o.app } : {}) }, root: '', steps: 0, screens: [], moves: [], history: [] };
  }

  async run(): Promise<ExploreAppResult> {
    const maxSteps = this.o.maxSteps ?? 60;
    try {
      let current = await this.launch(this.o.reset === true);
      this.graph.root = current.id;
      await this.save();
      let relaunched = false;
      /** 새것을 해 보지 않고 아는 길을 걷기만 한 조작 수 */
      let walking = 0;
      while (this.graph.steps < maxSteps) {
        if (this.o.signal?.aborted) return this.end('stopped');
        let action = await this.next(current);
        if (action && current.tried.includes(action.id)) {
          if (++walking > this.screens.size) action = undefined; // 앱이 기록된 길을 따라가지 않는다
        } else walking = 0;
        if (!action) {
          walking = 0;
          if (relaunched) {
            if (this.unpark()) continue; // 미뤄 둔 화면만 남았다
            this.log('시작 화면에서 갈 수 있는 곳을 다 해 봤다');
            return this.end('done');
          }
          const stuck = current.id;
          current = await this.launch(false);
          this.log(`앱을 다시 띄움: ${stuck} 에서 더 해 볼 것이 없음, 지금 ${current.id} (${current.title})`);
          relaunched = true;
          continue;
        }
        relaunched = false;
        current = await this.step(current, action);
        await this.save();
      }
      return this.end('budget');
    } catch (err) {
      if (err instanceof CoveredByAlert) return this.end('system-alert', err.message);
      throw err;
    } finally {
      await this.save();
    }
  }

  private end(endedBy: ExploreEnd, detail?: string): ExploreAppResult { return { graph: this.graph, endedBy, ...(detail ? { detail } : {}) }; }
  private async save(): Promise<void> { if (this.graph.root) await this.o.saveGraph?.(this.graph); }

  // ---- 조작 하나 ----

  private async step(current: GraphScreen, action: GraphAction): Promise<GraphScreen> {
    const { graph } = this;
    const n = ++graph.steps;
    const walking = current.tried.includes(action.id);
    const expected = new Set((this.out.get(current.id) ?? []).filter((m) => m.action === action.id).map((m) => m.to));
    if (!walking) { current.tried.push(action.id); this.triedLabels.add(pair(action.tool, action.label)); }
    const before = this.view!;
    const event = { from: current.id, action: action.id, arrived: '' };
    graph.history.push(event);
    const did = await this.act(action);
    if (did !== 'done') {
      graph.history.pop();
      this.unreliable.add(pair(current.id, action.id));
      this.log(`[${n}] ${current.id}: '${action.label}' 을(를) 할 수 없어 건너뜀`);
      // 화면에 없던 것이면 보던 그대로다. 기기가 거절했으면 화면이 달라졌을 수 있어 다시 본다
      return did === 'absent' ? current : (await this.look(current.depth)) ?? this.launch(false);
    }
    const arrived = await this.look(current.depth + 1, { screen: current, action, before });
    event.arrived = arrived?.id ?? OUTSIDE_APP;
    if (walking && !(arrived && expected.has(arrived.id))) this.unreliable.add(pair(current.id, action.id));
    if (!walking) this.streak.set(current.id, arrived && this.foundNew ? 0 : (this.streak.get(current.id) ?? 0) + 1);
    if (!arrived) {
      this.move(current.id, OUTSIDE_APP, action.id);
      this.log(`[${n}] ${current.id} --${action.label}--> 앱 밖`);
      return this.returnToApp();
    }
    if (arrived.id !== current.id) this.move(current.id, arrived.id, action.id);
    this.log(`[${n}] ${current.id} --${action.label}--> ${arrived.id} (${this.view!.title})`);
    return arrived;
  }

  private async act(action: GraphAction): Promise<'done' | 'absent' | 'refused'> {
    const { engine } = this.o;
    const element = action.tool === 'back' ? undefined : this.view?.elements.find((e) => e.key === action.element);
    if (action.tool !== 'back' && !element) return 'absent';
    try {
      if (!element) await engine.session!.back();
      else if (action.tool === 'tap') await engine.perform(element.node.ref, 'tap');
      else if (action.tool === 'scroll') await engine.perform(element.node.ref, 'scroll', 'down');
      else {
        if (element.node.value) await engine.perform(element.node.ref, 'clear');
        await engine.perform(element.node.ref, 'type', action.text ?? '');
        // Enter 는 검색 칸을 제출하고 화면 키보드를 치운다: 키보드에 덮인 버튼도 트리에는 보이는 것으로 온다
        await engine.perform(element.node.ref, 'press', 'Enter').catch((err: unknown) => { if (!isRefusal(err)) throw err; });
      }
      return 'done';
    } catch (err) {
      if (isRefusal(err)) return 'refused';
      throw err;
    }
  }

  private move(from: string, to: string, action: string): void {
    const known = this.out.get(from) ?? [];
    const same = known.find((m) => m.to === to && m.action === action);
    if (same) { same.count++; return; }
    const move: GraphMove = { from, to, action, count: 1 };
    this.out.set(from, [...known, move]);
    this.graph.moves.push(move);
  }

  private async returnToApp(): Promise<GraphScreen> {
    const event = { from: OUTSIDE_APP, action: BACK.id, arrived: '' };
    this.graph.history.push(event);
    try { await this.o.engine.session!.back(); } catch (err) { if (!isRefusal(err)) throw err; }
    const screen = await this.look(99);
    event.arrived = screen?.id ?? OUTSIDE_APP;
    return screen ?? this.launch(false);
  }

  private async launch(reset: boolean): Promise<GraphScreen> {
    const session = this.o.engine.session;
    if (!session) throw new EngineError('unsupported-action', '앱을 띄우고 뒤로 갈 수 없는 엔진에서는 탐색할 수 없음');
    const event = { launch: true as const, reset, arrived: '' };
    this.graph.history.push(event);
    if (reset) await session.reset(this.o.app); else await session.restart(this.o.app);
    const screen = await this.look(0);
    if (!screen) throw new EngineError('device-error', `앱을 띄웠지만 앞에 보이지 않음${this.o.app ? `: ${this.o.app}` : ''}`);
    event.arrived = screen.id;
    return screen;
  }

  // ---- 화면 보기 ----

  /** 한 번 읽는다. 권한 창은 허용하고, 앱 밖이면 undefined */
  private async read(pixels: boolean): Promise<{ view: View; observation: Observation } | undefined> {
    const { engine, platform, app } = this.o;
    const observe = (): Promise<Observation> => engine.observe({ foreground: true, ...(pixels ? { pixels: true } : {}) });
    let observation = await observe();
    for (let i = 0; platform === 'android' && i < MAX_PERMISSIONS; i++) {
      const allow = permissionButton(observation.root);
      if (!allow) break;
      this.log(`권한 창: '${allow.name ?? allow.text ?? ''}' 을(를) 누름`);
      await engine.perform(allow.ref, 'tap');
      observation = await observe();
    }
    // iOS 알림창은 어느 층도 스스로 누르지 않는다: 권한인지 업데이트인지 문구로만 알 수 있고, 잘못 누르면 기기가 바뀐다
    const alert = systemAlertOf(observation.root);
    if (alert) throw new CoveredByAlert(`시스템 알림창 ${describeSystemAlert(alert)} 이 앱을 가림. 기기에서 직접 누른 뒤 다시 시작한다`);
    if (platform === 'android' && engine.keyboard) {
      if (!observation.foreground?.keyboardShown) this.keyboardStays = false;
      else if (!this.keyboardStays) {
        // 막 내려가는 중일 수 있다. 다시 물어도 떠 있을 때만 닫는다
        await sleep(this.o.settleMs ?? 1000);
        if (await engine.keyboard.shown?.()) { await engine.keyboard.dismiss(); this.keyboardStays = true; }
        observation = await observe();
      }
    }
    if (!this.inApp(observation, app)) {
      // 처음에는 우리 앱을 알려 주다가 모른다고 하면 앱이 없거나(홈 화면) 묻다가 실패한 것이다: 한 번 더 본다
      if (observation.foreground?.app !== undefined) return undefined;
      observation = await observe();
      if (!this.inApp(observation, app)) return undefined;
    }
    return { view: viewOf(observation.root, platform, observation.location), observation };
  }

  private inApp(o: Observation, app: string | undefined): boolean {
    const front = o.foreground?.app;
    if (front === undefined) return !this.appKnown;
    if (app === undefined) return true;
    const ours = this.o.platform === 'web' ? this.isOurSite(front, app) : front === app;
    if (ours) this.appKnown = true;
    return ours;
  }
  private isOurSite(front: string, app: string): boolean {
    try { const f = new URL(front); return f.origin === new URL(app).origin || (this.o.hosts ?? []).some((h) => h === f.hostname || h === f.host); } catch { return front === app; }
  }

  /**
   * 화면을 읽어 기록된 화면을 찾고, 처음이면 만든다. 앱 밖이면 undefined.
   * acted 는 방금 한 조작: 모르는 화면이 스크롤 뒤이거나, 제목과 조작 대상이 거의 그대로면(팔로우 같은 켜고 끄기) 새 화면이 아니라 그 화면의 다른 모습이다
   */
  private async look(depth: number, acted?: { screen: GraphScreen; action: GraphAction; before: View }): Promise<GraphScreen | undefined> {
    const web = this.o.platform === 'web';
    let view!: View, pixels: Uint8Array | undefined, screen: GraphScreen | undefined;
    let settled = '';
    for (let read = 0; read < MAX_READS; read++) {
      const got = await this.read(read > 0);
      this.foundNew = false;
      if (!got) { this.view = undefined; return undefined; }
      ({ view } = got);
      this.view = view;
      pixels = got.observation.pixels;
      screen = this.identify(view);
      if (!screen && acted && acted.screen.location === (view.location || undefined)) {
        const { tool } = acted.action;
        if (tool === 'scroll' || ((tool === 'tap' || tool === 'type') && sameScreenOtherState(acted.before, view, web))) {
          screen = acted.screen;
          this.alias(screen, view);
          // 처음 보는 상태는 나아간 것이다: 여러 번 골라야 넘어가는 첫 실행 화면을 미뤄 두지 않게
          this.foundNew = true;
        }
      }
      // 처음 보는 화면은 두 번 읽어 같고 불러오는 중이 아닐 때만 기록한다: 내용이 오기 전에 잡힌 목록은 다시 찾을 수 없는 화면이 된다
      if (screen || (view.fingerprint === settled && !view.loading)) break;
      settled = view.fingerprint;
      if (read + 1 < MAX_READS) await sleep(this.o.settleMs ?? 1000);
    }
    if (!screen) {
      screen = acted && this.sibling(view, acted.screen, acted.action);
      if (screen) {
        // 같은 종류의 다른 항목(목록의 다음 상품): 화면 하나가 모두를 대신하고, 조작은 첫 항목에서 해 본다
        this.alias(screen, view);
        screen.visits++;
        this.remember(screen, view);
        return screen;
      }
      // 웹은 주소와 제목이 같으면 같은 화면일 때가 많다: 접었다 편 메뉴, 줄이 늘어난 장바구니. 새로 나온 조작은 더한다
      if (web) screen = this.graph.screens.find((s) => s.location === (view.location || undefined) && s.titles?.includes(view.title) && (likeness(this.signatures.get(s.id)!, view.signature).labels >= LOOK_ALIKE || samePage(this.signatures.get(s.id)!, view.signature)));
      if (screen) this.alias(screen, view);
    }
    if (!screen) screen = await this.create(view, depth, pixels);
    screen.visits++;
    this.remember(screen, view);
    if (!screen.selections!.some((s) => s.join('\n') === view.selection.join('\n')) && screen.selections!.length < MAX_TITLES) screen.selections!.push(view.selection);
    screen.depth = Math.min(screen.depth, depth);
    // 볼 때마다 내용이 다를 수 있다(민 목록): 처음 보는 조작을 더한다
    const known = new Set(screen.actions.map((a) => a.id));
    for (const a of candidates(view, this.o.settings)) {
      if (known.has(a.id) || screen.actions.length >= MAX_ACTIONS_PER_SCREEN) continue;
      screen.actions.push(withFind(view, a));
      this.foundNew = true;
    }
    return screen;
  }

  private async create(view: View, depth: number, pixels: Uint8Array | undefined): Promise<GraphScreen> {
    const id = `s${this.graph.screens.length + 1}`;
    if (this.graph.screens.length >= SCREEN_GRAPH_LIMITS.screens) throw new EngineError('device-error', `화면이 ${SCREEN_GRAPH_LIMITS.screens}개를 넘음: 같은 화면을 가르지 못하는 앱`);
    const screenshot = pixels?.length && this.o.saveScreenshot ? `screens/${id}.png` : undefined;
    if (screenshot) await this.o.saveScreenshot!(screenshot, pixels!);
    const screen: GraphScreen = {
      id, title: view.title.slice(0, SCREEN_GRAPH_LIMITS.label), titles: [], ...(view.location ? { location: view.location } : {}), ...(view.size ? { size: view.size } : {}), depth, visits: 0,
      ...(screenshot ? { screenshot } : {}), fingerprints: [view.fingerprint], selections: [], ...(view.loading ? { loading: true } : {}), firstSeen: this.graph.history.length,
      elements: recorded(view), actions: [], tried: [],
    };
    this.graph.screens.push(screen);
    this.screens.set(id, screen);
    this.signatures.set(id, view.signature);
    this.foundNew = true;
    return screen;
  }

  private alias(screen: GraphScreen, view: View): void { if (!screen.fingerprints.includes(view.fingerprint)) screen.fingerprints.push(view.fingerprint); }

  private remember(screen: GraphScreen, view: View): void {
    const title = view.title.slice(0, SCREEN_GRAPH_LIMITS.label);
    if (!screen.titles!.includes(title) && screen.titles!.length < MAX_TITLES) screen.titles!.push(title);
  }

  /** 조작 대상이 같아도 두 화면일 수 있다(빈 찜 탭과 아직 비어 있는 홈). 제목과 고른 탭이 둘 다 다를 때 가른다 — 하나만으로는 한 화면 안에서도 달라진다 */
  private identify(view: View): GraphScreen | undefined {
    return this.graph.screens.find((s) => s.fingerprints.includes(view.fingerprint) && (s.titles!.includes(view.title) || s.selections!.some((x) => x.join('\n') === view.selection.join('\n'))));
  }

  /** 방금 누른 것의 형제(같은 화면의 같은 종류, 다른 글자)가 갔던 화면 가운데 이 화면과 닮은 것. 다르게 온 화면은 닮아도 따로 둔다 */
  private sibling(view: View, from: GraphScreen, action: GraphAction): GraphScreen | undefined {
    if (action.tool !== 'tap') return undefined;
    const kind = kindOfKey(action.element!);
    for (const m of this.out.get(from.id) ?? []) {
      const s = this.screens.get(m.to), by = from.actions.find((a) => a.id === m.action);
      if (!s || s === from || by?.tool !== 'tap' || by.id === action.id || kindOfKey(by.element!) !== kind || s.location !== (view.location || undefined)) continue;
      const { labels, shape } = likeness(this.signatures.get(s.id)!, view.signature);
      if (s.titles!.includes(view.title) ? labels >= LOOK_ALIKE : labels >= LOOK_ALIKE_OTHER_TITLE && shape >= SAME_SHAPE) return s;
    }
    return undefined;
  }

  // ---- 고르기 ----

  private open(s: GraphScreen): boolean { return untriedOf(s).length > 0 && (this.streak.get(s.id) ?? 0) < PARK_AFTER; }

  private async next(current: GraphScreen): Promise<GraphAction | undefined> {
    if (!this.open(current)) return this.towardOpen(current.id);
    // 한 화면이 여러 모습을 대신할 수 있어(민 목록, 여러 항목) 지금 보이고 켜져 있는 것부터
    const here = new Set(this.view!.elements.filter((e) => !e.disabled).map((e) => e.key));
    const all = untriedOf(current);
    const present = all.filter((a) => a.tool === 'back' || here.has(a.element!));
    const untried = present.length ? present : all;
    const byRule = this.byNovelty(current, untried);
    if (!this.o.choose || untried.length === 1) return byRule;
    const chosen = await this.o.choose({ graph: this.graph, screen: current, untried, byRule, root: this.view!.root });
    return untried.find((a) => a.id === chosen?.id) ?? byRule;
  }

  private byNovelty(screen: GraphScreen, untried: readonly GraphAction[]): GraphAction {
    const elements = new Map(screen.elements.map((e) => [e.key, e]));
    const kind = (a: GraphAction): string => {
      const e = elements.get(a.element ?? '');
      return e ? `${a.tool}|${(e.testId ?? '').replace(/\d/g, '')}|${e.role}|${Math.floor((e.rect?.width ?? 0) / 16)}|${Math.floor((e.rect?.height ?? 0) / 16)}` : a.id;
    };
    const tried = new Map<string, number>();
    for (const a of screen.actions) if (screen.tried.includes(a.id)) tried.set(kind(a), (tried.get(kind(a)) ?? 0) + 1);
    const rank = (a: GraphAction): number => (a.tool === 'back' ? 3 : a.tool === 'scroll' ? 1 : this.triedLabels.has(pair(a.tool, a.label)) ? 2 : 0) * 1000 + (a.tool === 'tap' || a.tool === 'type' ? tried.get(kind(a)) ?? 0 : 0);
    return untried.reduce((best, a) => (rank(a) < rank(best) ? a : best));
  }

  /** 미뤄 둔 화면을 다시 연다. 남은 것이 있는 화면이 없었으면 false */
  private unpark(): boolean {
    const parked = this.graph.screens.some((s) => untriedOf(s).length > 0 && (this.streak.get(s.id) ?? 0) >= PARK_AFTER);
    this.streak.clear();
    return parked;
  }

  /** 믿을 수 있는 아는 길로, 해 볼 것이 남은 가장 가까운 화면을 향한 첫 조작 */
  private towardOpen(start: string): GraphAction | undefined {
    const queue: Array<{ at: string; first?: GraphAction }> = [{ at: start }];
    const seen = new Set([start]);
    for (let q = queue.shift(); q; q = queue.shift()) {
      if (q.at !== start && this.open(this.screens.get(q.at)!)) return q.first;
      for (const m of this.out.get(q.at) ?? []) {
        // 뒤로는 어떻게 왔는지에 따라 가는 곳이 다르다
        if (seen.has(m.to) || m.to === OUTSIDE_APP || m.action === BACK.id || this.unreliable.has(pair(m.from, m.action))) continue;
        seen.add(m.to);
        queue.push({ at: m.to, first: q.first ?? this.screens.get(m.from)!.actions.find((a) => a.id === m.action)! });
      }
    }
    return undefined;
  }
}

/** 그 화면에서 그 조작만 안 되는 것. 기기·엔진이 멈춘 것은 아니다 */
const isRefusal = (err: unknown): boolean => err instanceof EngineError && ['not-found', 'not-actionable', 'unsupported-action'].includes(err.code);

export const exploreApp = (options: ExploreAppOptions): Promise<ExploreAppResult> => new Explorer(options).run();
