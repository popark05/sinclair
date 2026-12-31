// 앱을 돌며 본 화면과 그 사이의 이동을 남긴다(spec 0008). QA Factory 의 탐색 규칙을 Sinclair 의 엔진 계약 위에서 다시 쓴 것.
//
// 화면마다 아직 해 보지 않은 조작을 하나씩 하고, 다 했으면 아는 길로 아직 남은 화면 중 가장 가까운 곳에 간다. 갈 수 없으면 앱을 다시 띄운다.
// 조작 수를 한곳에 다 쓰지 않게 하는 두 가지:
// - 순서: 어디서도 해 보지 않은 것 → 스크롤 → 다른 화면에서 해 본 것(탭 막대) → 뒤로. 같은 모양이 여럿이면 안 해 본 모양부터.
// - 미뤄 두기: 몇 번을 해도 새것이 없는 화면(설정 창의 선택지들)은 두었다가, 다른 곳에 남은 것이 없을 때 돌아온다.
//
// 엔진이 act 를 주면(specs/0011) 조작과 그 뒤의 화면을 한 번에 받는다. 이때는 앱을 다시 띄우는 대신 뒤로도 길로 쓰고,
// 늦게 뜬 화면을 다음 조작이 연 것으로 적었을 수 있는 이동은 끝에 다시 해 본다.
import {
  EngineError, OUTSIDE_APP, SCREEN_GRAPH_LIMITS, SCREEN_GRAPH_SCHEMA, describeSystemAlert, isBackLabel, systemAlertOf,
  type Engine, type GraphAction, type GraphMove, type GraphPlatform, type GraphScreen, type Observation, type ScreenGraph, type SemanticNode,
  type SettledAction, type SettledOptions, type SettledScreen,
} from '@sinclair/protocol';
import { BACK, candidates, recorded, withFind, type AppSettings } from './actions.ts';
import { kindOfKey, grew, leavesTitle, leftOf, likeness, onlyTabMoved, opensByName, repicked, samePage, sameScreenOtherState, tabOf, viewOf, type SeenElement, type View } from './view.ts';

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
/** 이름으로 연 닮은 화면(주제들)은 이만큼까지 따로 둔다. 그 뒤로는 하나로 본다: 이름이 수백 개인 목록이 지도를 채우지 않게 */
const MAX_NAMED = 20;
/** 이름도 글자도 없는 버튼에 남는 이름 */
const NAMELESS = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'menuitem', 'option']);
/** 켜고 끄는 것 */
const TOGGLES = new Set(['checkbox', 'switch']);
/** 아무 일 없던 조작 뒤 이만큼 안에 다음 조작이 화면을 바꿨으면, 앞 조작의 화면이 늦게 뜬 것일 수 있다 */
const LATE_MS = 3_000;
/** 의심 가는 이동을 다시 해 보는 데 쓰는 조작 수의 상한(전체의 몫) */
const RECHECK_SHARE = 0.1;
/** 의심 하나를 다시 해 보는 데 드는 조작 수의 어림: 그 화면으로 가기 + 두 조작 */
const RECHECK_STEPS = 4;
/** 떠난 화면의 조작 대상이 이만큼 남아 있으면 아직 넘어가는 중일 수 있다. 탭 막대만 같은 화면끼리는 대개 이보다 적다 */
const STILL_LEAVING = 0.5;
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
  /** fast(기본): 엔진이 act 를 주면 쓴다. steady: 쓰지 않는다(예전 방식) */
  pace?: 'fast' | 'steady';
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
/** 걸린 시간과, 빠른 길을 얼마나 썼는가 */
export interface ExploreStats {
  ms: number;
  /** act 로 한 조작 수 */
  settled: number;
  launches: number;
  /** 화면이 넘어가거나 멎기를 더 기다린 시간 */
  waitedMs: number;
  /** 누르기 직전에 화면이 바뀌어 누르지 않은 횟수 */
  moved: number;
  /** 다시 해 본 의심 가는 이동과, 그 가운데 고친 것 */
  rechecked: number;
  corrected: number;
}
export interface ExploreAppResult { graph: ScreenGraph; endedBy: ExploreEnd; detail?: string; stats: ExploreStats }

type ActionEvent = { from: string; action: string; arrived: string };
/** 방금 한 조작 */
interface Done { screen: GraphScreen; action: GraphAction; before: View; event: ActionEvent; at: number; changed: boolean }
/** 조작 없이 화면을 다시 보기 전에 보던 것 */
interface Left { screen: GraphScreen; view: View }
/** 늦게 뜬 화면을 잘못 적었을 수 있는 이동: missed 뒤에 아무 일이 없었고, 곧이어 한 blamed 가 to 를 연 것으로 적혔다 */
interface Suspect { missed: Done; blamed: Done; to: string }
/** 그림을 가져오는 일. 지금 있을 수도, 기기가 만드는 중일 수도 있다 */
type Picture = () => Promise<Uint8Array | undefined>;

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
  /** 화면 → 골라져 있던 탭들 */
  private readonly tabs = new Map<string, Set<string>>();
  /** 탭 → 그 탭에서 마지막에 본 화면 */
  private readonly lastIn = new Map<string, string>();
  /** 화면 → 처음 본 조작 대상들 */
  private readonly signatures = new Map<string, ReadonlySet<string>>();
  /** 이름만 다른 닮은 화면(다른 주제) → 그 가운데 처음 본 화면. 조작은 처음 본 화면에서 해 보고, 이 화면들의 것은 다른 곳에 남은 것이 없을 때 한다 */
  private readonly twins = new Map<string, string>();
  private twinsWait = true;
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
  private readonly stats: ExploreStats = { ms: 0, settled: 0, launches: 0, waitedMs: 0, moved: 0, rechecked: 0, corrected: 0 };
  /** 엔진의 act 가 이 기기에서 된 적이 있는가. 그때만 뒤로 길·다시 해 보기를 쓴다 */
  private fast = false;
  /** act 가 돌려준, 아직 보지 않은 화면 */
  private seen: SettledScreen | undefined;
  /** 이번 조작 전에 화면이 저절로 바뀌어 한 번 멈췄다. 또 바뀌어도 대상이 그 자리에 있으면 누른다 */
  private loose = false;
  private last: Done | undefined;
  /** 마지막으로 act 가 끝난 때 */
  private actedAt = 0;
  /** 여기까지 온 길(시작 화면부터 지금까지). 뒤로가 갈 곳을 짐작한다 */
  private trail: string[] = [];
  /** 마지막으로 앱을 띄웠을 때 뜬 화면 */
  private home: string | undefined;
  private suspects: Suspect[] = [];
  private readonly pictures: Array<Promise<void>> = [];

  constructor(private readonly o: ExploreAppOptions) {
    this.log = o.log ?? (() => {});
    this.graph = { schema: SCREEN_GRAPH_SCHEMA, app: { platform: o.platform, ...(o.name ? { name: o.name } : {}), ...(o.app ? { id: o.app } : {}) }, root: '', steps: 0, screens: [], moves: [], history: [] };
  }

  async run(): Promise<ExploreAppResult> {
    const maxSteps = this.o.maxSteps ?? 60;
    const started = Date.now();
    try {
      let current = await this.launch(this.o.reset === true);
      this.graph.root = current.id;
      await this.save();
      let relaunched = false;
      /** 새것을 해 보지 않고 아는 길을 걷기만 한 조작 수 */
      let walking = 0;
      while (this.graph.steps < maxSteps) {
        if (this.o.signal?.aborted) return this.end('stopped');
        if (this.suspects.length && this.graph.steps + Math.min(this.suspects.length * RECHECK_STEPS, Math.floor(maxSteps * RECHECK_SHARE)) >= maxSteps) {
          current = await this.recheck(current, maxSteps);
          continue;
        }
        let action = await this.next(current);
        if (action && current.tried.includes(action.id)) {
          if (++walking > this.screens.size) action = undefined; // 앱이 기록된 길을 따라가지 않는다
        } else walking = 0;
        if (!action) {
          walking = 0;
          // 미뤄 둔 화면만 남았으면 앱을 다시 띄워도 갈 곳이 늘지 않는다: 여기서 이어 한다
          if (!relaunched && !this.graph.screens.some((s) => this.open(s)) && this.unpark()) continue;
          // 뒤로 누르면 앱을 나가는 첫 화면이면 다시 띄워도 여기다. 이 화면만 다시 연다: 남은 탭이 다른 화면으로 데려간다
          if (this.fast && !relaunched && this.leaves(current.id) && untriedOf(current).length && this.streak.delete(current.id)) continue;
          if (relaunched) {
            if (this.unpark()) continue; // 미뤄 둔 화면만 남았다
            if (this.suspects.length) { current = await this.recheck(current, maxSteps); relaunched = false; continue; }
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
      this.stats.ms = Date.now() - started;
      const pictures = await Promise.allSettled(this.pictures);
      await this.save();
      const failed = pictures.find((p) => p.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }

  private end(endedBy: ExploreEnd, detail?: string): ExploreAppResult { return { graph: this.graph, endedBy, stats: this.stats, ...(detail ? { detail } : {}) }; }
  private async save(): Promise<void> { if (this.graph.root) await this.o.saveGraph?.(this.graph); }

  // ---- 조작 하나 ----

  private async step(current: GraphScreen, action: GraphAction): Promise<GraphScreen> {
    const { graph } = this;
    const n = ++graph.steps;
    const walking = current.tried.includes(action.id);
    const expected = new Set((this.out.get(current.id) ?? []).filter((m) => m.action === action.id).map((m) => m.to));
    if (this.fast && action.id === BACK.id && this.trail.length > 1) expected.add(this.trail.at(-2)!);
    const label = pair(action.tool, action.label), newLabel = !this.triedLabels.has(label);
    if (!walking) { current.tried.push(action.id); this.triedLabels.add(label); }
    const before = this.view!;
    const event: ActionEvent = { from: current.id, action: action.id, arrived: '' };
    graph.history.push(event);
    const previous = this.last;
    this.last = undefined;
    const did = await this.act(action);
    if (did === 'moved') {
      // 누르지 않았다: 하지 않은 것으로 되돌리고 지금 화면부터 본다
      graph.steps--;
      graph.history.pop();
      if (!walking) { current.tried.pop(); if (newLabel) this.triedLabels.delete(label); }
      return this.cameLate(current, previous);
    }
    this.loose = false;
    if (did !== 'done') {
      graph.history.pop();
      this.unreliable.add(pair(current.id, action.id));
      this.log(`[${n}] ${current.id}: '${action.label}' 을(를) 할 수 없어 건너뜀`);
      // 화면에 없던 것이면 보던 그대로다. 기기가 거절했으면 화면이 달라졌을 수 있어 다시 본다
      return did === 'absent' ? current : (await this.look(current.depth)) ?? this.launch(false);
    }
    const changed = this.seen?.changed, at = Date.now();
    const arrived = await this.look(current.depth + 1, { screen: current, action, before }, action.id === BACK.id ? (this.trail.at(-1) === current.id ? [this.trail.at(-2)] : []) : [...expected]);
    event.arrived = arrived?.id ?? OUTSIDE_APP;
    if (changed !== undefined) {
      this.last = { screen: current, action, before, event, at, changed: changed || arrived !== current };
      if (previous && !previous.changed && previous.screen === current && previous.action.tool === 'tap' && at - previous.at < LATE_MS && arrived !== current && !expected.has(event.arrived)) this.suspects.push({ missed: previous, blamed: this.last, to: event.arrived });
    }
    if (walking && !(arrived && expected.has(arrived.id))) this.unreliable.add(pair(current.id, action.id));
    if (!walking) this.streak.set(current.id, arrived && this.foundNew ? 0 : (this.streak.get(current.id) ?? 0) + 1);
    if (!arrived) {
      this.move(current.id, OUTSIDE_APP, action.id);
      this.log(`[${n}] ${current.id} --${action.label}--> 앱 밖`);
      // 뒤로 나갔으면 뒤로 돌아올 수 없다
      if (this.fast && action.id === BACK.id) return this.reopen([current.id]);
      const back = await this.returnToApp({ screen: current, view: before });
      // 처음 보는 화면으로 돌아왔으면, 앞에서 누른 것이 늦게 연 화면에서 나갔던 것이다: 그 이동으로 적는다. 적지 않으면 가는 길이 없는 화면이 된다
      if (!walking && previous && !previous.changed && previous.screen === current && previous.action.tool === 'tap' && at - previous.at < LATE_MS && back.visits === 1 && !('launch' in this.graph.history.at(-1)!)) {
        previous.event.arrived = back.id;
        this.forget(this.out.get(current.id)!.find((m) => m.action === action.id && m.to === OUTSIDE_APP)!);
        this.move(current.id, back.id, previous.action.id);
      }
      return back;
    }
    if (arrived.id !== current.id) this.move(current.id, arrived.id, action.id);
    this.follow(action, arrived.id);
    this.log(`[${n}] ${current.id} --${action.label}--> ${arrived.id} (${this.view!.title})`);
    return arrived;
  }

  /**
   * 화면이 저절로 바뀌어 누르지 않았다. 바로 앞의 조작이 이 화면에 머물렀었다면(아무 일 없었거나, 넘어가기 시작한 모습을 이 화면의 다른 상태로 봤다)
   * 그 조작의 화면이 늦게 뜬 것이다: 그 조작의 이동으로 적는다. 적지 않으면 가는 길이 없는 화면이 된다.
   * 아니면(광고·새로고침) 지금 화면을 다시 볼 뿐이다
   */
  private async cameLate(current: GraphScreen, previous: Done | undefined): Promise<GraphScreen> {
    this.stats.moved++;
    const left = { screen: current, view: this.view! };
    const late = previous && previous.screen === current && previous.event.arrived === current.id && (!previous.changed || Date.now() - previous.at < LATE_MS) ? previous : undefined;
    const arrived = await this.look(late ? current.depth + 1 : current.depth, late && { screen: late.screen, action: late.action, before: late.before }, [], late ? undefined : left);
    if (arrived === current) { this.loose = true; return current; }
    const to = arrived?.id ?? OUTSIDE_APP;
    this.log(`${current.id}: 누르기 전에 화면이 바뀜 → ${arrived ? `${to} (${this.view!.title})` : '앱 밖'}${late ? `, '${late.action.label}' 이(가) 늦게 연 것` : ''}`);
    if (late) { late.event.arrived = to; this.move(current.id, to, late.action.id); this.streak.set(current.id, 0); }
    if (!arrived) return this.returnToApp(left);
    if (late) this.follow(late.action, to); else this.trail = [to];
    return arrived;
  }

  /** 엔진의 act. 돌려준 화면은 다음 읽기가 쓴다. 못 하는 엔진·조작이면 undefined(아무것도 하지 않았다) */
  private async settled(what: SettledAction, options: SettledOptions = {}): Promise<SettledScreen | undefined> {
    if (this.o.pace === 'steady' || !this.o.engine.act) return undefined;
    const at = Date.now();
    const got = await this.o.engine.act(what, options);
    if (what.action === 'wait') this.stats.waitedMs += Date.now() - at;
    if (!got) return undefined;
    this.fast = true;
    if (what.action !== 'wait' && got.outcome === 'done') { this.stats.settled++; this.actedAt = Date.now(); }
    this.seen = got;
    return got;
  }

  // ---- 의심 가는 이동 ----

  /** 그 화면에서 다시 해 본다. 같은 곳으로 가면 맞는 것이고, 거기로 가는 것이 앞의 조작이면 잘못 적은 이동을 지운다(두 조작의 진짜 이동은 다시 하면서 적힌다) */
  private async recheck(start: GraphScreen, maxSteps: number): Promise<GraphScreen> {
    let current = start;
    const until = Math.min(maxSteps, this.graph.steps + Math.max(RECHECK_STEPS, Math.floor(maxSteps * RECHECK_SHARE)));
    for (const { missed, blamed, to } of this.suspects.splice(0)) {
      const at = blamed.screen;
      const wrong = (this.out.get(at.id) ?? []).find((m) => m.action === blamed.action.id && m.to === to);
      if (!wrong || wrong.count > 1) continue; // 그 뒤에 같은 길로 다시 갔다
      current = await this.goTo(current, at, until);
      if (current !== at || this.graph.steps >= until) continue;
      this.stats.rechecked++;
      current = await this.step(current, blamed.action);
      if (wrong.count > 1 || this.last?.action !== blamed.action) continue; // 맞거나, 하지 못했다
      current = await this.goTo(current, at, until);
      if (current !== at || this.graph.steps >= until) continue;
      current = await this.step(current, missed.action);
      // 앞의 조작이 정말 거기로 갈 때만 지운다. 둘 다 아니면 앱이 그 사이 달라진 것이다: 지우면 가는 길이 없는 화면이 된다
      if (!(this.out.get(at.id) ?? []).some((m) => m.action === missed.action.id && m.to === to)) continue;
      this.stats.corrected++;
      this.log(`${at.id}: '${blamed.action.label}' → ${to} 를 지움. 다시 하니 '${missed.action.label}' 이(가) 여는 화면이다`);
      this.forget(wrong);
      blamed.event.arrived = '';
      missed.event.arrived = to;
      for (const { action } of [blamed, missed]) this.unreliable.delete(pair(at.id, action.id));
    }
    this.suspects = []; // 다시 해 보다 생긴 의심까지 쫓지 않는다
    return current;
  }

  /**
   * 아는 길로 target 에 간다. 못 가면 그때 있는 화면. 길이 없어도 앱을 다시 띄우지는 않는다: 실기에서 한 번에 약 5초인데,
   * 거기서 고쳐지는 이동은 거의 없다(specs/0011)
   */
  private async goTo(from: GraphScreen, target: GraphScreen, until: number): Promise<GraphScreen> {
    let current = from;
    for (let walked = 0; current !== target && this.graph.steps < until && walked <= 2 * this.screens.size; walked++) {
      const action = this.path(current.id, (id) => id === target.id)?.first;
      if (!action) break;
      current = await this.step(current, action);
    }
    return current;
  }

  private forget(move: GraphMove): void {
    this.out.set(move.from, this.out.get(move.from)!.filter((m) => m !== move));
    this.graph.moves.splice(this.graph.moves.indexOf(move), 1);
  }

  /** 지나온 길: 이미 지난 화면이면 거기까지 걷는다(앱 안의 뒤로 버튼·탭) */
  private follow(action: GraphAction, to: string): void {
    const i = this.trail.lastIndexOf(to);
    if (i >= 0) this.trail.length = i + 1;
    else if (action.id === BACK.id) this.trail = [to];
    else this.trail.push(to);
  }

  private async act(action: GraphAction): Promise<'done' | 'absent' | 'refused' | 'moved'> {
    const { engine } = this.o;
    const element = action.tool === 'back' ? undefined : this.view?.elements.find((e) => e.key === action.element);
    if (action.tool !== 'back' && !element) return 'absent';
    try {
      if (action.tool !== 'type') {
        const did = await this.settled(element ? { action: action.tool as 'tap' | 'scroll', ref: element.node.ref } : { action: 'back' }, { loose: this.loose });
        if (did) return did.outcome;
      }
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

  /** left: 앱 밖으로 나가기 전에 보던 것. 대개 거기로 돌아온다 */
  private async returnToApp(left: Left): Promise<GraphScreen> {
    const event = { from: OUTSIDE_APP, action: BACK.id, arrived: '' };
    this.graph.history.push(event);
    this.last = undefined;
    try { if (!await this.settled({ action: 'back' }, { loose: true })) await this.o.engine.session!.back(); } catch (err) { if (!isRefusal(err)) throw err; }
    const screen = await this.look(99, undefined, [], left);
    event.arrived = screen?.id ?? OUTSIDE_APP;
    if (!screen) return this.fast ? this.reopen(this.trail) : this.launch(false);
    this.follow(BACK, screen.id);
    return screen;
  }

  /** 앱 밖에서 앱을 끝내지 않고 앞으로 부른다: 끝냈다 띄우는 것(약 5초)보다 빠르고 보던 화면이 남는다. 뒤로 끝난 앱은 첫 화면부터 뜬다. 그래도 밖이면 다시 띄운다 */
  private async reopen(places: readonly string[]): Promise<GraphScreen> {
    const event = { from: OUTSIDE_APP, action: BACK.id, arrived: '' };
    this.last = undefined;
    this.seen = undefined;
    await this.o.engine.session!.open(this.o.app);
    const screen = await this.look(99, undefined, [...[...places].reverse(), this.home]);
    if (!screen) return this.launch(false);
    event.arrived = screen.id;
    this.graph.history.push(event);
    this.follow(BACK, screen.id);
    return screen;
  }

  private async launch(reset: boolean): Promise<GraphScreen> {
    const session = this.o.engine.session;
    if (!session) throw new EngineError('unsupported-action', '앱을 띄우고 뒤로 갈 수 없는 엔진에서는 탐색할 수 없음');
    const event = { launch: true as const, reset, arrived: '' };
    this.graph.history.push(event);
    this.stats.launches++;
    this.last = undefined;
    this.seen = undefined;
    if (reset) await session.reset(this.o.app); else await session.restart(this.o.app);
    const screen = await this.look(0, undefined, reset ? [] : [this.home]);
    if (!screen) throw new EngineError('device-error', `앱을 띄웠지만 앞에 보이지 않음${this.o.app ? `: ${this.o.app}` : ''}`);
    event.arrived = screen.id;
    this.trail = [screen.id];
    this.home = screen.id;
    return screen;
  }

  // ---- 화면 보기 ----

  /** 한 번 읽는다. 권한 창은 허용하고, 앱 밖이면 undefined */
  private async read(pixels: boolean): Promise<{ view: View; observation: Observation & Pick<SettledScreen, 'pixelsLater'> } | undefined> {
    const { engine, platform, app } = this.o;
    const observe = (): Promise<Observation> => engine.observe({ foreground: true, ...(pixels ? { pixels: true } : {}) });
    let observation: Observation & Pick<SettledScreen, 'pixelsLater'> = this.seen ?? await observe();
    this.seen = undefined;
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
   * places 는 이 조작으로 갈 것으로 짐작한 곳. left 는 조작 없이 다시 보는 화면(앱 밖에서 돌아왔거나 저절로 바뀌었다): 제목과 고른 탭이 같고 닮았으면 보던 화면이다. acted 는 방금 한 조작: 모르는 화면이 스크롤 뒤이거나, 제목과 조작 대상이 거의 그대로면(팔로우 같은 켜고 끄기) 새 화면이 아니라 그 화면의 다른 모습이다
   */
  private async look(depth: number, acted?: { screen: GraphScreen; action: GraphAction; before: View }, places: ReadonlyArray<string | undefined> = [], left?: Left): Promise<GraphScreen | undefined> {
    const web = this.o.platform === 'web';
    let view!: View, picture: Picture | undefined, screen: GraphScreen | undefined;
    let stillAs = '';
    const from = this.view; // 떠난 화면
    const pressed = acted?.action.tool === 'tap' ? acted.before.elements.find((e) => e.key === acted.action.element) : undefined;
    let named = false, twin: GraphScreen | undefined;
    for (let read = 0; read < MAX_READS; read++) {
      const got = await this.read(read > 0);
      this.foundNew = false;
      if (!got) { this.view = undefined; return undefined; }
      ({ view } = got);
      this.view = view;
      const { pixels, pixelsLater } = got.observation;
      picture = pixels?.length ? async () => pixels : pixelsLater;
      // 있던 것이 다 남고 새것만 늘었거나 고른 탭만 바뀌었으면 다음 화면이 오는 중일 수 있다(아는 화면처럼 보여도): 한 번 더 기다렸다 본다
      if (this.fast && read === 0 && acted && acted.action.tool !== 'scroll' && (grew(acted.before, view) || onlyTabMoved(acted.before, view))) {
        const more = await this.settled({ action: 'wait', changeMs: this.untilArrived() });
        if (more) continue;
      }
      named = !web && pressed !== undefined && acted!.before.title !== view.title && opensByName(pressed, view.title);
      screen = this.identify(view, acted);
      twin = undefined;
      if (screen && named && !screen.titles!.includes(view.title)) [twin, screen] = [screen, undefined]; // 버튼이 모두 같은 다른 주제
      if (!screen && acted && acted.screen.location === (view.location || undefined)) {
        const { tool } = acted.action;
        if (tool === 'scroll' || ((tool === 'tap' || tool === 'type') && (sameScreenOtherState(acted.before, view, web) || repicked(acted.before, view) || (!web && pressed !== undefined && this.toggled(pressed, acted.before, view))))) {
          screen = acted.screen;
          this.alias(screen, view);
          // 처음 보는 상태는 나아간 것이다: 여러 번 골라야 넘어가는 첫 실행 화면을 미뤄 두지 않게
          this.foundNew = true;
        }
      }
      // 처음 보는 화면은 두 번 읽어 같고 불러오는 중이 아닐 때만 기록한다: 내용이 오기 전에 잡힌 목록은 다시 찾을 수 없는 화면이 된다
      if (screen || (view.fingerprint === stillAs && !view.loading)) break;
      stillAs = view.fingerprint;
      if (read + 1 >= MAX_READS) break;
      // act 가 되는 엔진은 기기 안에서 더 오래 멎었는지 보고 온다. 불러오는 중이면 바뀌기를 기다린다.
      // 화면이 넘어가는 동안(Compose 의 기본 0.7초)에는 두 화면이 함께 트리에 있고 이벤트도 없다: 떠난 화면의 제목과 조작 대상이 많이 남아 있으면 조작한 지 settleMs 가 될 때까지 기다린다
      const settleMs = this.o.settleMs ?? 1000;
      const changeMs = view.loading ? settleMs : from && leavesTitle(from, view) && leftOf(from.signature, view.signature) >= STILL_LEAVING ? this.untilArrived() : 0;
      const settled = this.fast ? await this.settled({ action: 'wait', changeMs }, { steady: true }) : undefined;
      if (!settled) await sleep(settleMs);
      else if (!settled.pixelsLater && this.o.saveScreenshot) this.seen = undefined; // 기기가 그림을 못 잡았다(Android 11 미만): 스냅샷으로 다시 읽는다
    }
    if (!screen && !web) {
      const known = (ids: ReadonlyArray<string | undefined>): GraphScreen[] => ids.flatMap((id) => this.screens.get(id ?? '') ?? []);
      // 탭은 그 탭에서 마지막에 본 화면이나, 어느 화면에서든 전에 그 탭으로 간 곳을 연다. 그 사이 담거나 팔로우해서 달라졌어도 같은 곳이다
      const tab = acted?.action.tool === 'tap' && tabOf(view) === acted.action.label ? [this.lastIn.get(tabOf(view)), ...this.graph.moves.filter((m) => m.action === acted.action.id).map((m) => m.to)] : [];
      const back = acted && (acted.action.id === BACK.id || isBackLabel(acted.action.label)) ? this.graph.moves.filter((m) => m.to === acted.screen.id).map((m) => m.from) : [];
      // 이름 없는 화살표도 지나온 화면으로 간다. 어느 버튼이 그것인지는 모르니 꽤 닮아야 한다. 탭이 다시 연 화면에서는 지나온 길이 끊겨 있어, 그 화면으로 간 적이 있는 화면도 본다
      const arrow = acted?.action.tool === 'tap' && NAMELESS.has(acted.action.label) ? this.graph.moves.filter((m) => m.to === acted.screen.id).map((m) => m.from) : [];
      screen = known([...places, ...tab, ...back]).find((s) => this.isSamePlace(view, s, acted?.screen))
        ?? (acted?.action.tool === 'tap' ? known([...[...this.trail].reverse(), ...arrow]).find((s) => s !== acted.screen && this.isSamePlace(view, s, acted.screen, LOOK_ALIKE)) : undefined)
        // 이름으로 연 화면은 어디서 열었든 그 이름의 화면이다. 그 사이 여러 주제를 팔로우했으면 버튼의 글자가 많이 다르다
        ?? (named ? this.graph.screens.find((s) => s !== acted!.screen && this.isSamePlace(view, s, undefined) && this.isKin(view, s, LOOK_ALIKE_OTHER_TITLE)) : undefined);
      if (!screen && left && this.stayed(left, view)) screen = left.screen;
      if (screen) this.alias(screen, view);
    }
    if (!screen) {
      screen = twin ?? (acted && this.sibling(view, acted.screen, acted.action, named));
      if (screen && named && !screen.titles!.includes(view.title)) {
        // 다른 주제: 화면은 따로 두되 조작은 처음 본 주제에서 해 본다
        const first = this.twins.get(screen.id) ?? screen.id;
        if ([...this.twins.values()].filter((id) => id === first).length + 1 < MAX_NAMED) {
          twin = this.create(view, depth, picture);
          this.twins.set(twin.id, first);
          this.foundNew = false; // 목록의 주제를 하나씩 여느라 조작 수를 다 쓰지 않게: 새것으로 세지 않는다
          screen = undefined;
        } else { twin = undefined; screen = this.screens.get(first)!; }
      } else twin = undefined;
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
    screen ??= twin ?? this.create(view, depth, picture);
    screen.visits++;
    this.remember(screen, view);
    this.tabs.set(screen.id, (this.tabs.get(screen.id) ?? new Set()).add(tabOf(view)));
    this.lastIn.set(tabOf(view), screen.id);
    if (!screen.selections!.some((s) => s.join('\n') === view.selection.join('\n')) && screen.selections!.length < MAX_TITLES) screen.selections!.push(view.selection);
    screen.depth = Math.min(screen.depth, depth);
    // 볼 때마다 내용이 다를 수 있다(민 목록): 처음 보는 조작을 더한다
    const known = new Set(screen.actions.map((a) => a.id));
    for (const a of candidates(view, this.o.settings)) {
      if (known.has(a.id) || screen.actions.length >= MAX_ACTIONS_PER_SCREEN) continue;
      screen.actions.push(withFind(view, a));
      if (screen !== twin) this.foundNew = true;
    }
    return screen;
  }

  private create(view: View, depth: number, picture: Picture | undefined): GraphScreen {
    const id = `s${this.graph.screens.length + 1}`;
    if (this.graph.screens.length >= SCREEN_GRAPH_LIMITS.screens) throw new EngineError('device-error', `화면이 ${SCREEN_GRAPH_LIMITS.screens}개를 넘음: 같은 화면을 가르지 못하는 앱`);
    const { saveScreenshot } = this.o;
    const screenshot = picture && saveScreenshot ? `screens/${id}.png` : undefined;
    const screen: GraphScreen = {
      id, title: view.title.slice(0, SCREEN_GRAPH_LIMITS.label), titles: [], ...(view.location ? { location: view.location } : {}), ...(view.size ? { size: view.size } : {}), depth, visits: 0,
      ...(screenshot ? { screenshot } : {}), fingerprints: [view.fingerprint], selections: [], ...(view.loading ? { loading: true } : {}), firstSeen: this.graph.history.length,
      elements: recorded(view), actions: [], tried: [],
    };
    // 그림은 뒤에서 받아 저장한다(다음 조작을 기다리게 하지 않는다). 못 받으면 그림 없는 화면이다
    if (screenshot) {
      const saved = picture!().then(async (png) => { if (png?.length) await saveScreenshot!(screenshot, png); else delete screen.screenshot; });
      saved.catch(() => {}); // 저장 실패는 끝에서 기다릴 때 알린다. 여기서 잡지 않으면 그 전에 프로세스가 죽는다
      this.pictures.push(saved);
    }
    this.graph.screens.push(screen);
    this.screens.set(id, screen);
    this.signatures.set(id, view.signature);
    this.foundNew = true;
    return screen;
  }

  /** 조작한 지 settleMs 가 될 때까지 남은 시간 */
  private untilArrived(): number { return Math.max(0, (this.o.settleMs ?? 1000) - (Date.now() - this.actedAt)); }

  /**
   * 다시 띄우거나, 뒤로 가거나, 전에 누른 것을 또 눌러서 온 화면이 짐작한 곳인가. 그 사이 한 조작으로 내용이 달라져도(고른 주제가 첫 화면에 나온다) 같은 곳이다.
   * 따로 적으면 가는 이동이 없는 화면이 하나 더 생긴다
   */
  private isSamePlace(view: View, to: GraphScreen, from: GraphScreen | undefined, alike = 0): boolean {
    if (view.loading || !to.titles!.includes(view.title) || !this.tabs.get(to.id)?.has(tabOf(view))) return false;
    // 떠난 화면도 제목이 같으면(창만 닫힌 것일 수 있다) 더 닮은 쪽이다
    const like = (s: GraphScreen): number => likeness(this.signatures.get(s.id)!, view.signature).labels;
    return like(to) >= alike && (!from?.titles!.includes(view.title) || like(to) > like(from));
  }

  /** 보던 화면인가: 제목이 같고 닮았거나, 있던 것의 일부만 먼저 왔다. 민 목록도 있어 처음 본 모습이 아니라 마지막에 본 모습과 견준다. 따로 적으면 가는 이동이 없는 화면이 된다 */
  private stayed({ screen, view: was }: Left, view: View): boolean {
    if (view.loading || screen.location !== (view.location || undefined) || tabOf(was) !== tabOf(view)) return false;
    return (was.title === view.title && likeness(was.signature, view.signature).labels >= LOOK_ALIKE_OTHER_TITLE) || grew(view, was);
  }

  private alias(screen: GraphScreen, view: View): void { if (!screen.fingerprints.includes(view.fingerprint)) screen.fingerprints.push(view.fingerprint); }

  private remember(screen: GraphScreen, view: View): void {
    const title = view.title.slice(0, SCREEN_GRAPH_LIMITS.label);
    if (!screen.titles!.includes(title) && screen.titles!.length < MAX_TITLES) screen.titles!.push(title);
  }

  /**
   * 조작 대상이 같아도 두 화면일 수 있다(빈 찜 탭과 아직 비어 있는 홈). 제목과 고른 탭이 둘 다 다를 때 가른다 — 하나만으로는 한 화면 안에서도 달라진다.
   * 버튼이 모두 같은 여러 주제 가운데서는 제목이 같은 것이다. 밀어서 제목이 가려졌으면 밀던 것이다
   */
  private identify(view: View, acted?: { screen: GraphScreen; action: GraphAction }): GraphScreen | undefined {
    const alike = this.graph.screens.filter((s) => s.fingerprints.includes(view.fingerprint));
    const found = alike.find((s) => s.titles!.includes(view.title)) ?? alike.find((s) => s.selections!.some((x) => x.join('\n') === view.selection.join('\n')));
    const first = (s: GraphScreen): string => this.twins.get(s.id) ?? s.id;
    return found && acted?.action.tool === 'scroll' && first(found) === first(acted.screen) ? acted.screen : found;
  }

  /** 방금 누른 것의 형제(같은 화면의 같은 종류, 다른 글자)가 갔던 화면 가운데 이 화면과 닮은 것. 고른 탭이 다르면 형제가 아니다(첫 화면의 '완료' 와 보관함 탭). 다르게 온 화면은 닮아도 따로 둔다. 이름으로 연 화면(named)은 떠난 화면의 형제일 수도 있다(주제에서 다른 주제로) */
  private sibling(view: View, from: GraphScreen, action: GraphAction, named: boolean): GraphScreen | undefined {
    if (action.tool !== 'tap') return undefined;
    if (named && this.isKin(view, from)) return from;
    const kind = kindOfKey(action.element!);
    for (const m of this.out.get(from.id) ?? []) {
      const s = this.screens.get(m.to), by = from.actions.find((a) => a.id === m.action);
      if (!s || s === from || by?.tool !== 'tap' || by.id === action.id || kindOfKey(by.element!) !== kind) continue;
      if (this.isKin(view, s)) return s;
    }
    return undefined;
  }

  /** 같은 종류의 화면인가: 고른 탭과 주소가 같고 조작 대상이 닮았다 */
  private isKin(view: View, s: GraphScreen, titled = LOOK_ALIKE): boolean {
    if (!this.tabs.get(s.id)?.has(tabOf(view)) || s.location !== (view.location || undefined)) return false;
    const { labels, shape } = likeness(this.signatures.get(s.id)!, view.signature);
    return (labels >= LOOK_ALIKE_OTHER_TITLE && shape >= SAME_SHAPE && (titled < LOOK_ALIKE || !s.titles!.includes(view.title))) || (s.titles!.includes(view.title) && labels >= titled);
  }

  /** 켜고 끄는 것을 눌러 이름이 같은 화면의 버튼 몇이 함께 바뀌었는가: 팔로우 하나가 그 주제를 적은 버튼 모두를 바꾼다 */
  private toggled(pressed: SeenElement, before: View, after: View): boolean {
    if ((!TOGGLES.has(pressed.role) && pressed.node.states?.checked === undefined) || before.title !== after.title || tabOf(before) !== tabOf(after)) return false;
    const { labels, shape } = likeness(before.signature, after.signature);
    return labels >= LOOK_ALIKE || shape >= SAME_SHAPE;
  }

  // ---- 고르기 ----

  private open(s: GraphScreen): boolean { return untriedOf(s).length > 0 && !(this.twinsWait && this.twins.has(s.id)) && (this.streak.get(s.id) ?? 0) < PARK_AFTER; }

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

  /** 미뤄 둔 화면을 다시 연다. 이름만 다른 화면은 그것도 다 한 뒤에 연다. 남은 것이 있는 화면이 없었으면 false */
  private unpark(): boolean {
    const left = this.graph.screens.filter((s) => untriedOf(s).length > 0 && !this.open(s));
    if (left.length && left.every((s) => this.twinsWait && this.twins.has(s.id))) this.twinsWait = false;
    this.streak.clear();
    return left.length > 0;
  }

  /** 믿을 수 있는 아는 길로, 해 볼 것이 남은 가장 가까운 화면을 향한 첫 조작 */
  private towardOpen(start: string): GraphAction | undefined { return this.path(start, (id) => id !== start && this.open(this.screens.get(id)!))?.first; }

  private path(start: string, isGoal: (id: string) => boolean): { first: GraphAction; length: number } | undefined {
    let best = this.forward(start, isGoal);
    if (!this.fast || this.trail.at(-1) !== start) return best;
    // 뒤로 k 번 간 곳에서 이어지는 길이 더 짧은가. 뒤로가 짐작과 다른 곳으로 갔던 화면에서는 쓰지 않는다
    for (let i = this.trail.length - 1, k = 1; i > 0; i--, k++) {
      const leaving = this.trail[i]!, at = this.trail[i - 1]!;
      if (this.unreliable.has(pair(leaving, BACK.id)) || this.leaves(leaving)) break;
      const rest = isGoal(at) ? 0 : this.forward(at, isGoal)?.length;
      if (rest !== undefined && (!best || k + rest < best.length)) best = { first: BACK, length: k + rest };
    }
    return best;
  }

  /** 이름만 다른 화면(둘째 주제)에서 아직 해 보지 않은 탭은 처음 본 주제에서 간 곳으로 갈 것이다. 이것이 없으면 거기서 나갈 길이 앱을 다시 띄우는 것뿐일 수 있다 */
  private borrowed(at: string): GraphMove[] {
    const first = this.twins.get(at), s = this.screens.get(at);
    if (first === undefined || !s) return [];
    return (this.out.get(first) ?? []).filter((m) => m.to !== at && s.actions.some((a) => a.id === m.action && !isBackLabel(a.label) && !NAMELESS.has(a.label)) && !s.tried.includes(m.action));
  }

  /** 뒤로 눌러 앱을 나간 적이 있는 화면인가 */
  private leaves(id: string): boolean { return (this.out.get(id) ?? []).some((m) => m.action === BACK.id && m.to === OUTSIDE_APP); }

  /** 누른 이동만으로 가는 가장 짧은 길 */
  private forward(start: string, isGoal: (id: string) => boolean): { first: GraphAction; length: number } | undefined {
    const queue: Array<{ at: string; first?: GraphAction; length: number }> = [{ at: start, length: 0 }];
    const seen = new Set([start]);
    for (let q = queue.shift(); q; q = queue.shift()) {
      if (q.first && isGoal(q.at)) return { first: q.first, length: q.length };
      for (const m of [...(this.out.get(q.at) ?? []), ...this.borrowed(q.at)]) {
        // 뒤로는 어떻게 왔는지에 따라 가는 곳이 다르다
        if (seen.has(m.to) || m.to === OUTSIDE_APP || m.action === BACK.id || this.unreliable.has(pair(m.from, m.action))) continue;
        seen.add(m.to);
        queue.push({ at: m.to, length: q.length + 1, first: q.first ?? this.screens.get(q.at)!.actions.find((a) => a.id === m.action)! });
      }
    }
    return undefined;
  }
}

/** 그 화면에서 그 조작만 안 되는 것. 기기·엔진이 멈춘 것은 아니다 */
const isRefusal = (err: unknown): boolean => err instanceof EngineError && ['not-found', 'not-actionable', 'unsupported-action'].includes(err.code);

export const exploreApp = (options: ExploreAppOptions): Promise<ExploreAppResult> => new Explorer(options).run();
