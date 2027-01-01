// 앱을 돌며 본 화면과 그 사이의 이동을 남긴다(spec 0008). QA Factory 의 탐색 규칙을 Sinclair 의 엔진 계약 위에서 다시 쓴 것.
//
// 화면마다 아직 해 보지 않은 조작을 하나씩 하고, 다 했으면 아는 길로 아직 남은 화면 중 가장 가까운 곳에 간다. 갈 수 없으면 앱을 다시 띄운다.
// 조작 수를 한곳에 다 쓰지 않게 하는 두 가지:
// - 순서: 어디서도 해 보지 않은 것 → 스크롤 → 다른 화면에서 해 본 것(탭 막대) → 뒤로. 같은 모양이 여럿이면 안 해 본 모양부터.
// - 미뤄 두기: 몇 번을 해도 새것이 없는 화면(설정 창의 선택지들)은 두었다가, 다른 곳에 남은 것이 없을 때 돌아온다.
//
// 엔진이 act 를 주면(specs/0011) 조작과 그 뒤의 화면을 한 번에 받는다. 이때는 앱을 다시 띄우는 대신 뒤로도 길로 쓰고,
// 늦게 뜬 화면을 다음 조작이 연 것으로 적었을 수 있는 이동은 끝에 다시 해 본다.
//
// 앞의 지도(resume)를 주면 거기에 이어서 한다(resume.ts). 앱이 죽거나 오류 화면이 뜨면 누른 버튼과 함께 남긴다(problems.ts).
import {
  EngineError, OUTSIDE_APP, SCREEN_GRAPH_LIMITS, SCREEN_GRAPH_SCHEMA, describeSystemAlert, isBackLabel, systemAlertOf,
  type Engine, type GraphAction, type GraphEvent, type GraphMove, type GraphPlatform, type GraphProblem, type GraphScreen, type Observation, type ScreenGraph, type SemanticNode,
  type SettledAction, type SettledOptions, type SettledScreen,
} from '@sinclair/protocol';
import { ValueButtons } from '@sinclair/screen-graph';
import { restartScreen } from '@sinclair/screen-graph/path';
import { avoidsLabel, BACK, candidates, recorded, withFind, type AppSettings } from './actions.ts';
import { errorDialog, errorNotice, FaultReader, liveLogs, permissionButton, type LogSource, hideTokens, looksEmpty, looksPlain, sameError, type Fault } from './problems.ts';
import { hideTyped, withoutTyped, type Did, type SessionWalk } from './session-watch.ts';
import { pair, remember, whyNotResume, type Memory } from './resume.ts';
import { SameScreens, titledByField } from './same-screen.ts';
import { kindOfKey, grew, leavesTitle, leftOf, likeness, onlyTabMoved, opensByName, repicked, samePage, sameScreenOtherState, signatureOf, tabOf, viewOf, type SeenElement, type View } from './view.ts';

const MAX_ACTIONS_PER_SCREEN = 40;
/** 한 화면에서 잇따라 새것을 못 찾은 조작이 이만큼이면 미뤄 둔다 */
const PARK_AFTER = 4;
const MAX_TITLES = 8;
/** 꺼진 버튼을 켜 보려고 한 화면에서 잇따라 다시 해 보는 조작의 상한 */
const MAX_SETUP = 5;
const DEFAULT_STEPS = 60;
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
/** 앱 오류 창은 조작한 지 몇 초 뒤에 뜨기도 한다(응답 없음은 5초): 이만큼 앞의 기록까지 그 앱의 것인지 본다 */
const DIALOG_LOOKBACK_MS = 30_000;
/** 조작 몇 번마다 앱 로그를 모아 읽는다. Android 는 한 번 읽는 데 0.3초쯤 들어 조작마다 읽지 않는다 */
const SWEEP_STEPS = 10;
/** 지도의 화면 너비와 이만큼 넘게 다르면 다른 크기의 화면이다(접었다 편 폴더블, 돌린 폰, 다른 기기) */
const SAME_WIDTH = 0.05;

export interface ChoiceContext {
  graph: ScreenGraph; screen: GraphScreen;
  /** 고를 수 있는 조작. 규칙이 고를 것 */
  untried: readonly GraphAction[]; byRule: GraphAction;
  /** 지금 화면(비밀번호 칸은 가려짐) */
  root: SemanticNode;
}
/** 다음 조작을 고른다. 고르지 못하면 undefined(규칙이 정한다) */
export type Choose = (c: ChoiceContext) => GraphAction | undefined | Promise<GraphAction | undefined>;

/**
 * 고른 화면과 거기로 앱을 데려가는 법. 탐색이 스스로 찾아가지 않는다: 기록과 다른 곳에 도착해도 그 화면을 새로 적고 거기서 이어 가게 된다.
 * goTo 는 도착을 확인하고 돌아온다. 못 가면 어디서 왜 막혔는지를 말로 던진다. fresh 가 아니면 이미 그 화면일 때 그대로 두어도 된다('there')
 */
export interface ChosenScreen { screen: string; goTo(o: { fresh: boolean }): Promise<'there' | 'walked'> }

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
  /** 이 지도에 이어서 한다. 받은 그래프를 고친다. 이어 할 수 없는 지도면 던진다(whyNotResume) */
  resume?: ScreenGraph;
  /** 이 화면의 안 해 본 조작만 한다(resume 과 함께). 새 화면을 만나면 지도에 더하지만 거기서 더 하지는 않는다. 지도에 없는 화면이면 던진다 */
  only?: ChosenScreen;
  /** 조작 수 상한. 이어서 할 때는 이번에 더 할 수 */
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
  /** 오류가 난 순간의 기록. path 는 graph.json 이 있는 폴더 기준. 없으면 기록을 남기지 않는다 */
  saveLog?: (path: string, text: string) => Promise<void>;
  /** 기록과 오류의 사유에서 개인정보를 가린다(토큰·비밀번호는 탐색이 스스로 가린다) */
  mask?: (text: string) => string;
  /** 조작마다 지금까지의 그래프(중간에 끊겨도 남게) */
  saveGraph?: (graph: ScreenGraph) => Promise<void>;
}
/** done = 갈 수 있는 곳에서 다 해 봄, budget = 조작 수를 다 씀, stopped = 멈추라고 함, system-alert = iOS 시스템 알림창이 앱을 가림(사람이 눌러야 한다), unreached = 고른 화면(only)에 가지 못함 */
export type ExploreEnd = 'done' | 'budget' | 'stopped' | 'system-alert' | 'unreached';
/** 걸린 시간과, 빠른 길을 얼마나 썼는가 */
export interface ExploreStats {
  ms: number;
  /** 이번에 한 조작 수(이어서 하면 그래프의 steps 는 앞의 것까지 센다) */
  steps: number;
  /** act 로 한 조작 수 */
  settled: number;
  launches: number;
  /** 처음 말고, 도중에 앱을 다시 띄우는 데 든 시간 */
  relaunchMs: number;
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
/** 언제 무엇을 했나: 로그의 오류가 어느 버튼의 것인지 시각으로 찾는다 */
interface Moment { at: number; by?: { screen: GraphScreen; action: GraphAction }; arrived?: GraphScreen; /** 이 조작의 오류를 이미 남겼다(그 기록에 로그가 있다) */ marked?: boolean }
/** 조작 없이 화면을 다시 보기 전에 보던 것 */
interface Left { screen: GraphScreen; view: View }
/** 늦게 뜬 화면을 잘못 적었을 수 있는 이동: missed 뒤에 아무 일이 없었고, 곧이어 한 blamed 가 to 를 연 것으로 적혔다 */
interface Suspect { missed: Done; blamed: Done; to: string }
/** 그림을 가져오는 일. 지금 있을 수도, 기기가 만드는 중일 수도 있다 */
type Picture = () => Promise<Uint8Array | undefined>;

class CoveredByAlert extends Error {}
class Unreached extends Error {}
/** 고른 화면에 갈 때마다 누르기도 전에 화면이 저절로 바뀌면 이만큼만 다시 간다 */
const MAX_FRUITLESS = 3;
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const leftOn = (s: GraphScreen): GraphAction[] => s.actions.filter((a) => !s.tried.includes(a.id));

class Explorer {
  private readonly graph: ScreenGraph;
  private readonly screens: Memory['screens'];
  private readonly out: Memory['out'];
  private readonly tabs: Memory['tabs'];
  private readonly lastIn: Memory['lastIn'];
  private readonly signatures: Memory['signatures'];
  /** 조작은 처음 본 화면에서 해 보고, 이름만 다른 화면들의 것은 다른 곳에 남은 것이 없을 때 한다 */
  private readonly twins: Memory['twins'];
  private twinsWait = true;
  private readonly log: (line: string) => void;
  /** 마지막으로 읽은 화면 */
  private view: View | undefined;
  /** 마지막에 읽은 화면이 새 화면이거나 새 조작을 보였는가 */
  private foundNew = false;
  private readonly triedLabels: Memory['triedLabels'];
  /** 고른 값이 이름이나 제목에 나오는 화면을 알아본다 */
  private readonly same: SameScreens;
  /** 마지막에 그 화면을 봤을 때 없거나 꺼져 있던, 해 보지 않은 조작. 누를 수 없으니 해 본 것으로 치지 않고, 다시 보일 때 한다 */
  private readonly hidden = new Set<string>();
  /** 꺼진 버튼을 켜 보려고 다시 한 조작 */
  private readonly woken = new Set<string>();
  /** 화면 → 잇따라 새것을 못 찾은 조작 수 */
  private readonly streak = new Map<string, number>();
  private readonly unreliable: Memory['unreliable'];
  /** 입력을 거절하고 담긴 글도 그대로인 칸의 모양: 고칠 수 없는 글이다(iOS 의 TextView). 다른 화면의 글이 담긴 같은 모양에는 입력하지 않는다 */
  private readonly readOnly = new Set<string>();
  /** 앞 화면 앱을 알려 주는 엔진에서, 우리 앱으로 확인된 적이 있는가 */
  private appKnown = false;
  /** 닫아도 떠 있다고 하는 키보드는 다시 닫지 않는다(뒤로 버튼이라 화면을 떠난다) */
  private keyboardStays = false;
  private readonly stats: ExploreStats = { ms: 0, steps: 0, settled: 0, launches: 0, relaunchMs: 0, waitedMs: 0, moved: 0, rechecked: 0, corrected: 0 };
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
  /** 고른 화면에 마지막으로 갔을 때의 조작 수와, 그 뒤로 아무것도 누르지 못하고 다시 간 횟수 */
  private brought = { steps: -1, times: 0 };
  /** 마지막으로 앱을 띄웠을 때 뜬 화면 */
  private home: string | undefined;
  private suspects: Suspect[] = [];
  private readonly writes: Array<Promise<void>> = [];
  private readonly faults: FaultReader;
  /** 방금 치운, 우리 앱의 오류 창 */
  private dialog: Fault | undefined;
  /** 마지막 조작이나 띄우기를 시작한 때 */
  private startedAt = Date.now();
  /** 지난 세션을 잇는 중이면 그 조작이 끝난 때 */
  private endedAt: number | undefined;
  private readonly moments: Moment[] = [];
  /** 여기까지의 로그는 모아 읽었다 */
  private sweptAt = Date.now();
  private sweptSteps = 0;
  /** 화면 → 그림이 단색에 가까운가(이번에 처음 본 화면만) */
  private readonly plain = new Map<string, Promise<boolean | undefined>>();
  /** 이어서 할 때, 처음 띄운 화면이 지도와 같은 너비인지 볼 값 */
  private width: number | undefined;

  constructor(private readonly o: ExploreAppOptions, logs: LogSource = liveLogs(o.engine, o.platform)) {
    this.log = o.log ?? (() => {});
    this.faults = new FaultReader(logs, o.platform);
    const why = o.resume && whyNotResume(o.resume, { platform: o.platform, app: o.app, steps: o.maxSteps ?? DEFAULT_STEPS });
    if (why) throw new EngineError('unsupported-action', `이어서 할 수 없음: ${why}`);
    if (o.only !== undefined && !o.resume?.screens.some((s) => s.id === o.only!.screen)) throw new EngineError('unsupported-action', `화면 흐름에 없는 화면: ${o.only.screen}`);
    this.graph = o.resume ?? { schema: SCREEN_GRAPH_SCHEMA, app: { platform: o.platform, ...(o.name ? { name: o.name } : {}), ...(o.app ? { id: o.app } : {}) }, root: '', steps: 0, screens: [], moves: [], history: [] };
    ({ screens: this.screens, out: this.out, tabs: this.tabs, lastIn: this.lastIn, signatures: this.signatures, twins: this.twins, triedLabels: this.triedLabels, unreliable: this.unreliable } = remember(this.graph, o.settings));
    this.same = new SameScreens(this.graph, this.signatures);
    if (o.resume) {
      this.home = o.reset ? this.graph.root : restartScreen(this.graph);
      this.width = this.screens.get(this.graph.root)!.size?.width;
    }
  }

  async run(): Promise<ExploreAppResult> {
    const share = this.o.maxSteps ?? DEFAULT_STEPS, before = this.graph.steps, maxSteps = before + share;
    const started = Date.now();
    try {
      let current = this.o.only ? await this.bring(this.o.only, false) : await this.launch(this.o.reset === true);
      this.graph.root ||= current.id;
      await this.save();
      let relaunched = false;
      /** 새것을 해 보지 않고 아는 길을 걷기만 한 조작 수 */
      let walking = 0;
      while (this.graph.steps < maxSteps) {
        if (this.o.signal?.aborted) return await this.end('stopped');
        if (this.suspects.length && this.graph.steps + Math.min(this.suspects.length * RECHECK_STEPS, Math.floor(share * RECHECK_SHARE)) >= maxSteps) {
          current = await this.recheck(current, maxSteps);
          continue;
        }
        let action = await this.next(current);
        if (action && current.tried.includes(action.id)) {
          if (++walking > this.screens.size + MAX_SETUP) action = undefined; // 앱이 기록된 길을 따라가지 않는다
        } else walking = 0;
        if (!action) {
          walking = 0;
          // 고른 화면의 것을 다 했으면 거기로 다시 갈 까닭이 없다
          if (this.o.only && !this.suspects.length && !leftOn(this.screens.get(this.o.only.screen)!).length) return await this.end('done');
          // 미뤄 둔 화면만 남았으면 앱을 다시 띄워도 갈 곳이 늘지 않는다: 여기서 이어 한다
          if (!relaunched && !this.graph.screens.some((s) => this.open(s)) && this.unpark()) continue;
          // 뒤로 누르면 앱을 나가는 첫 화면이면 다시 띄워도 여기다. 이 화면만 다시 연다: 남은 탭이 다른 화면으로 데려간다
          if (this.fast && !relaunched && this.leaves(current.id) && this.untriedOf(current).length && this.streak.delete(current.id)) continue;
          // 다시 띄우는 것은 조작 서넛만큼 걸린다. 미뤄 둔 이 화면에 해 보지 않은 탭이나 뒤로가 있으면 그것이 나가는 길이고, 어차피 해 볼 것이다
          action = this.fast && !relaunched && !this.o.only ? this.wayOut(current) : undefined;
        }
        if (!action) {
          if (relaunched) {
            if (this.unpark()) continue; // 미뤄 둔 화면만 남았다
            if (this.suspects.length) { current = await this.recheck(current, maxSteps); relaunched = false; continue; }
            this.log(this.o.only ? '고른 화면에서 할 수 있는 것을 다 해 봤다' : '시작 화면에서 갈 수 있는 곳을 다 해 봤다');
            for (const s of this.graph.screens) if (this.wanted(s) && leftOn(s).length) s.outOfReach = true;
            return await this.end('done');
          }
          const stuck = current.id;
          const at = Date.now();
          current = await this.restart();
          this.stats.relaunchMs += Date.now() - at;
          this.log(`${this.o.only ? '고른 화면으로 다시 감' : '앱을 다시 띄움'}: ${stuck} 에서 더 해 볼 것이 없음, 지금 ${current.id} (${current.title})`);
          relaunched = true;
          continue;
        }
        relaunched = false;
        current = await this.step(current, action);
        if (this.graph.steps - this.sweptSteps >= SWEEP_STEPS && this.o.platform !== 'ios') await this.sweep();
        await this.save();
      }
      return await this.end('budget');
    } catch (err) {
      if (err instanceof CoveredByAlert) return await this.end('system-alert', err.message);
      if (err instanceof Unreached) {
        if (this.o.signal?.aborted) return await this.end('stopped');
        this.log(`고른 화면에 가지 못함: ${err.message}`);
        const chosen = this.screens.get(this.o.only!.screen)!;
        if (leftOn(chosen).length) chosen.outOfReach = true;
        return await this.end('unreached', err.message);
      }
      throw err;
    } finally {
      this.stats.ms = Date.now() - started;
      this.stats.steps = this.graph.steps - before;
      const writes = await Promise.allSettled(this.writes);
      await this.save();
      const failed = writes.find((p) => p.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }

  private async end(endedBy: ExploreEnd, detail?: string): Promise<ExploreAppResult> {
    await this.sweep();
    return { graph: this.graph, endedBy, stats: this.stats, ...(detail ? { detail } : {}) };
  }
  /** 지금까지의 그래프와 이번에 지나간 화면 수(walk 뒤) */
  get result(): ScreenGraph { return this.graph; }
  get passed(): number { return new Set(this.moments.flatMap((m) => m.arrived ?? [])).size; }
  private async save(): Promise<void> { if (this.graph.root) await this.o.saveGraph?.(this.graph); }

  // ---- 지난 세션을 잇기(session-watch.ts) ----

  /** 세션이 지나간 화면과 한 조작을 지도에 더한다. 기기는 쓰지 않는다: 화면은 적어 둔 것에서 온다(o.engine 이 show 로 받은 것을 준다) */
  async walk({ segments, endedAt, logs }: Omit<SessionWalk, 'typed'>, show: (o: Observation | undefined) => void): Promise<void> {
    const { graph } = this;
    this.sweptAt = segments[0]!.at;
    let current: GraphScreen | undefined, outside = false;
    for (const [i, s] of segments.entries()) {
      const from = current, before = from && this.view, did = from && before ? this.actionOf(s.did, before) : undefined, action = did && (this.same.known(from!, did) ?? did);
      const moment: Moment = { at: this.startedAt = s.at, ...(from && action ? { by: { screen: from, action } } : {}) };
      this.moments.push(moment);
      this.endedAt = segments[i + 1]?.at ?? endedAt;
      const launched = s.did?.tool === 'launch';
      const event: GraphEvent | undefined = launched ? { launch: true, reset: false, arrived: '' } : from && action ? { from: from.id, action: action.id, arrived: '' } : outside && s.did?.tool === 'back' ? { from: OUTSIDE_APP, action: BACK.id, arrived: '' } : undefined;
      if (event) graph.history.push(event);
      if (from && action) {
        graph.steps++;
        if (!from.actions.some((a) => a.id === action.id)) from.actions.push(withFind(before!, action));
        if (!from.tried.includes(action.id)) from.tried.push(action.id);
        this.triedLabels.add(pair(action.tool, action.label));
      }
      if (s.dialog && !logs.length) this.problem({ kind: s.dialog.kind, by: 'dialog', summary: s.dialog.title }, moment.by); // 기록을 읽었으면 거기에 까닭이 있다
      if (!s.seen) {
        // 화면을 보지 못했다: 앱이 죽었거나, 화면을 보지 않고 이어서 조작했다
        if (s.dialog && from && action) { if (event) event.arrived = OUTSIDE_APP; this.move(from.id, OUTSIDE_APP, action.id); }
        current = undefined;
        this.view = undefined;
        continue;
      }
      show(s.seen);
      const known = from && action ? (this.out.get(from.id) ?? []).filter((m) => m.action === action.id).map((m) => m.to) : [];
      const places = launched ? [this.home] : action?.id === BACK.id ? [this.trail.at(-2), ...known] : known;
      const arrived = await this.look(launched || !from ? 0 : from.depth + 1, from && action ? { screen: from, action, before: before! } : undefined, places, from && !action && !launched ? { screen: from, view: before! } : undefined);
      outside = !arrived;
      if (event) event.arrived = arrived?.id ?? OUTSIDE_APP;
      else if (arrived && from) this.cameAfter(arrived, from);
      if (from && action && arrived !== from) this.move(from.id, arrived?.id ?? OUTSIDE_APP, action.id);
      if (arrived) {
        graph.root ||= arrived.id;
        moment.arrived = arrived;
        if (from && action) this.follow(action, arrived.id); else this.trail = [arrived.id];
        if (launched) this.home = arrived.id;
        if (arrived !== from || action) await this.notice(arrived, before, from && { screen: from, ...(action ? { action } : {}) });
      }
      current = arrived;
    }
    await this.sweep();
    const writes = await Promise.allSettled(this.writes);
    const failed = writes.find((w) => w.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** 세션의 조작을 지도의 조작으로. 누른 것이 안쪽 글자면 그것을 담은 버튼이다 */
  private actionOf(did: Did | undefined, view: View): GraphAction | undefined {
    if (did?.tool === 'back') return BACK;
    if (did?.tool !== 'tap' && did?.tool !== 'scroll') return undefined;
    const { tool, ref } = did, holding: string[] = [];
    const to = (n: SemanticNode): boolean => { if (n.ref !== ref && !n.children?.some(to)) return false; holding.push(n.ref); return true; };
    to(view.root); // 안쪽부터
    const seen = holding.flatMap((r) => view.elements.find((e) => e.node.ref === r) ?? []);
    const e = seen.find((x) => x.does.includes(tool)) ?? (tool === 'tap' ? seen[0] : view.elements.find((x) => x.role === 'root'));
    if (!e) return undefined;
    const id = `${tool}:${e.key}`, name = e.label || e.node.testId?.split('/').pop() || e.role;
    return candidates(view).find((a) => a.id === id) ?? { id, tool, label: `${tool === 'scroll' ? '스크롤: ' : ''}${name}`.slice(0, SCREEN_GRAPH_LIMITS.label), element: e.key };
  }

  // ---- 조작 하나 ----

  private async step(current: GraphScreen, action: GraphAction): Promise<GraphScreen> {
    const { graph } = this;
    const n = ++graph.steps;
    const walking = current.tried.includes(action.id);
    const expected = new Set((this.out.get(current.id) ?? []).filter((m) => m.action === action.id).map((m) => m.to));
    // 고르는 화면에서 고르면 연 곳으로 돌아간다: 전에 다른 화면에서 열었을 때 간 곳이 아니다
    const returns = this.same.returns(current.id, action.id) && this.trail.at(-1) === current.id ? this.trail.at(-2) : undefined;
    if (returns !== undefined) { expected.clear(); expected.add(returns); }
    if (this.fast && action.id === BACK.id && this.trail.length > 1) expected.add(this.trail.at(-2)!);
    const label = pair(action.tool, action.label), newLabel = !this.triedLabels.has(label);
    if (!walking) { current.tried.push(action.id); this.triedLabels.add(label); }
    const before = this.view!;
    const event: ActionEvent = { from: current.id, action: action.id, arrived: '' };
    graph.history.push(event);
    const previous = this.last;
    this.last = undefined;
    const previousAt = this.startedAt;
    const moment: Moment = { at: this.startedAt = Date.now(), by: { screen: current, action } };
    this.moments.push(moment);
    const did = await this.act(action);
    if (did === 'moved') {
      // 누르지 않았다: 하지 않은 것으로 되돌리고 지금 화면부터 본다
      graph.steps--;
      graph.history.pop();
      this.moments.pop();
      if (!walking) { current.tried.pop(); if (newLabel) this.triedLabels.delete(label); }
      this.startedAt = previousAt;
      this.stats.moved++;
      return this.cameLate(current, previous);
    }
    this.loose = false;
    if (did !== 'done') {
      graph.history.pop();
      this.unreliable.add(pair(current.id, action.id));
      this.log(`[${n}] ${current.id}: '${action.label}' 을(를) 할 수 없어 건너뜀`);
      // 화면에 없던 것이면 보던 그대로다. 기기가 거절했으면 화면이 달라졌을 수 있어 다시 본다
      if (did === 'absent') return current;
      // 앞에서 한 조작이 늦게 앱을 죽였거나 다음 화면을 열었으면 누를 것이 없어 거절된다
      this.startedAt = previousAt;
      const now = await this.cameLate(current, previous);
      this.loose = false;
      if (action.tool === 'type') {
        const [was, is] = [before, this.view].map((v) => v?.elements.find((e) => e.key === action.element));
        if (was?.node.value && was.node.value === is?.node.value) this.readOnly.add(signatureOf(was));
      }
      return now;
    }
    const changed = this.seen?.changed, at = Date.now();
    const arrived = await this.look(current.depth + 1, { screen: current, action, before }, action.id === BACK.id ? (this.trail.at(-1) === current.id ? [this.trail.at(-2)] : []) : [...expected]);
    // 죽은 앱을 Android 가 곧바로 아래 화면으로 다시 띄우기도 한다: 그러면 앱은 앞에 있고, 닫은 것도 아닌데 지나온 화면이다
    const died = !arrived || (!walking && this.fellBack(action, current, arrived)) ? await this.whyGone(this.startedAt) : undefined;
    if (died) {
      event.arrived = OUTSIDE_APP;
      if (walking) this.unreliable.add(pair(current.id, action.id));
      this.move(current.id, OUTSIDE_APP, action.id);
      this.problem(died, { screen: current, action });
      this.log(`[${n}] ${current.id} --${action.label}--> 앱이 ${died.kind === 'anr' ? '응답 없음' : '죽음'}: ${died.summary}`);
      return this.restart();
    }
    event.arrived = arrived?.id ?? OUTSIDE_APP;
    if (arrived) moment.arrived = arrived;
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
    await this.notice(arrived, before, { screen: current, action });
    this.log(`[${n}] ${current.id} --${action.label}--> ${arrived.id} (${this.view!.title})`);
    return arrived;
  }

  /**
   * 화면이 저절로 바뀌어 누르지 않았거나 기기가 거절했다. 바로 앞의 조작이 이 화면에 머물렀었다면(아무 일 없었거나, 넘어가기 시작한 모습을 이 화면의 다른 상태로 봤다)
   * 그 조작의 화면이 늦게 뜬 것이다: 그 조작의 이동으로 적는다. 적지 않으면 가는 길이 없는 화면이 된다.
   * 아니면(광고·새로고침·넘겨주는 웹 페이지) 지금 화면을 다시 보고, 처음 보는 화면이면 어느 화면을 보다 나왔는지만 적는다
   */
  private async cameLate(current: GraphScreen, previous: Done | undefined): Promise<GraphScreen> {
    const left = { screen: current, view: this.view! };
    const late = previous && previous.screen === current && previous.event.arrived === current.id && (!previous.changed || Date.now() - previous.at < LATE_MS) ? previous : undefined;
    const arrived = await this.look(late ? current.depth + 1 : current.depth, late && { screen: late.screen, action: late.action, before: late.before }, [], late ? undefined : left);
    const by = late ?? (previous?.screen === current ? previous : { screen: current });
    if (arrived) await this.notice(arrived, left.view, by);
    if (arrived === current) { this.loose = true; return current; }
    const died = arrived ? undefined : await this.whyGone(this.startedAt);
    if (died) {
      if (late) { late.event.arrived = OUTSIDE_APP; this.move(current.id, OUTSIDE_APP, late.action.id); }
      this.problem(died, by);
      this.log(`${current.id}: 누르기 전에 앱이 ${died.kind === 'anr' ? '응답 없음' : '죽음'}${late ? `, '${late.action.label}' 이(가) 늦게 낸 것` : ''}: ${died.summary}`);
      return this.restart();
    }
    const to = arrived?.id ?? OUTSIDE_APP;
    this.log(`${current.id}: 누르기 전에 화면이 바뀜 → ${arrived ? `${to} (${this.view!.title})` : '앱 밖'}${late ? `, '${late.action.label}' 이(가) 늦게 연 것` : ''}`);
    if (late) { late.event.arrived = to; this.move(current.id, to, late.action.id); this.streak.set(current.id, 0); }
    if (!arrived) return this.returnToApp(left);
    if (late) this.follow(late.action, to); else { this.trail = [to]; this.cameAfter(arrived, current); }
    return arrived;
  }

  /** 누른 버튼 없이 current 다음에 처음 나온 화면이면 그렇다고 적는다. 적지 않으면 어디서 왔는지 모르는 화면이 된다 */
  private cameAfter(arrived: GraphScreen, current: GraphScreen): void { if (arrived !== current && arrived.visits === 1) arrived.after = current.id; }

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

  // ---- 오류 ----

  /** 앱이 앞에 없는 까닭이 죽은 것이면 그 사유. 치운 오류 창이 있으면 그것 */
  private async whyGone(since: number): Promise<Fault | undefined> {
    const { dialog } = this;
    this.dialog = undefined;
    return dialog ?? (await this.faults.since(since))?.at(-1);
  }

  /** 뒤로·탭·닫기가 아닌 것을 눌렀는데 지나온 화면이 떴는가. 저장·완료 버튼도 이렇지만, 그때는 기록을 한 번 읽을 뿐이다 */
  private fellBack(action: GraphAction, from: GraphScreen, to: GraphScreen): boolean {
    return this.o.platform === 'android' && action.tool === 'tap' && to !== from && this.trail.lastIndexOf(to.id) >= 0 && !isBackLabel(action.label) && tabOf(this.view!) !== action.label;
  }

  /** 오류라고 말하거나 거의 빈 화면이면 그때의 로그와 함께 남긴다 */
  private async notice(screen: GraphScreen, before: View | undefined, by?: { screen: GraphScreen; action?: GraphAction }): Promise<void> {
    const pressed = by?.action?.element === undefined ? undefined : before && this.same.elementOf(before, by.action.element)?.label;
    const words = errorNotice(this.view!, { before, here: screen === by?.screen, pressed });
    const empty = !words && screen !== by?.screen && await this.isEmpty(screen);
    if (!words && !empty) return;
    const detail = await this.faults.logSince(this.startedAt, this.endedAt);
    this.problem({ ...(words ? { kind: 'error-screen', by: 'words', summary: words } : { kind: 'blank', by: 'empty', summary: '보이는 것이 거의 없는 화면' }), ...(detail ? { detail } : {}) }, by, screen);
    this.log(`    ${words ? '오류로 보이는' : '비어 보이는'} 화면 ${screen.id}${words ? `: ${words}` : ''}`);
  }
  private async isEmpty(screen: GraphScreen): Promise<boolean> {
    if (!looksEmpty(this.view!)) return false;
    // 그림은 처음 볼 때만 있다. 앞에서 본 화면이면 그때 정한 대로
    const plain = this.plain.get(screen.id);
    return plain ? (await plain.catch(() => undefined)) !== false : (this.graph.problems ?? []).some((p) => p.kind === 'blank' && p.screen === screen.id);
  }

  /**
   * 앱 로그를 모아 읽어, 화면만 보고는 몰랐던 것을 그때 누른 버튼에 붙인다: 로그에만 남은 오류와, 앱이 죽었다가 곧바로 다시 떠서 놓친 크래시.
   * 마지막 조작의 것은 늦게 올 수 있어 다음에 한 번 더 읽는다
   */
  private async sweep(): Promise<void> {
    // 이 컴퓨터의 시각으로 옮긴 값은 기기에 묻는 데 걸린 만큼(수십 ms) 이르다. 누르자마자 나는 오류는 앞 버튼의 것이기 쉬워 그대로 둔다
    const at = (when: number): number => Math.max(0, this.moments.findLastIndex((m) => m.at < when));
    const got = await this.faults.sweep(this.sweptAt, (when) => { const i = at(when); return [this.moments[i]?.at ?? when, this.moments[i + 1]?.at ?? this.endedAt ?? Date.now()]; });
    this.sweptAt = this.moments.at(-1)?.at ?? this.sweptAt;
    this.sweptSteps = this.graph.steps;
    for (const { at: when, ...fault } of got?.faults ?? []) this.problem(fault, when === undefined ? undefined : this.moments[at(when)]?.by);
    for (const { at: when, summary, detail } of got?.errors ?? []) {
      const m = this.moments[at(when)];
      if (m?.marked) continue; // 화면에도 보인 오류다
      this.problem({ kind: 'log-error', by: 'log', summary, detail }, m?.by, m?.arrived);
    }
  }

  private problem({ detail, summary: said, ...what }: Pick<GraphProblem, 'kind' | 'by' | 'summary'> & { detail?: string }, by?: { screen: GraphScreen; action?: GraphAction }, screen?: GraphScreen): void {
    const hide = (t: string): string => hideTokens(this.o.mask?.(t) ?? t), summary = hide(said).slice(0, SCREEN_GRAPH_LIMITS.problemText);
    const all = (this.graph.problems ??= []);
    if (what.kind !== 'log-error') { const now = this.moments.at(-1); if (now) now.marked = true; }
    const at = { ...(by ? { from: by.screen.id } : {}), ...(by?.action ? { action: by.action.id } : {}), ...(screen ? { screen: screen.id } : {}) };
    // 같은 버튼에서 또 난 것. 버튼을 모르면 사유까지 같아야 같은 것이다. 로그의 오류는 어디서든 같은 말이면 처음 난 곳의 것으로 센다: 되풀이해 묻는 요청이 모든 버튼에 붙지 않게
    const same = all.find((p) => p.kind === what.kind && (p.kind === 'log-error' ? sameError(p.summary, summary) : p.from === at.from && p.action === at.action && p.screen === at.screen && (at.action !== undefined || p.summary === summary)));
    if (same) same.count++;
    else if (all.length < SCREEN_GRAPH_LIMITS.problems) {
      const log = detail && this.o.saveLog ? `logs/p${all.length + 1}.txt` : undefined;
      if (log) { const saved = this.o.saveLog!(log, hide(detail!)); saved.catch(() => {}); this.writes.push(saved); }
      all.push({ ...what, summary, ...at, ...(log ? { log } : {}), count: 1 });
    }
  }

  // ---- 의심 가는 이동 ----

  /** 그 화면에서 다시 해 본다. 같은 곳으로 가면 맞는 것이고, 거기로 가는 것이 앞의 조작이면 잘못 적은 이동을 지운다(두 조작의 진짜 이동은 다시 하면서 적힌다) */
  private async recheck(start: GraphScreen, maxSteps: number): Promise<GraphScreen> {
    let current = start;
    const until = Math.min(maxSteps, this.graph.steps + Math.max(RECHECK_STEPS, Math.floor((this.o.maxSteps ?? DEFAULT_STEPS) * RECHECK_SHARE)));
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
      const found = this.path(current.id, (id) => id === target.id);
      if (!found || (this.o.only && found.length > 1)) break;
      current = await this.step(current, found.first);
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
    const element = action.tool === 'back' || !this.view ? undefined : this.same.elementOf(this.view, action.element!);
    // 이어서 할 때 새로 적은 '누르지 않을 것' 은 앞의 지도에 조작으로 남아 있을 수 있다
    if (action.tool !== 'back' && (!element || avoidsLabel(element.label, this.o.settings ?? {}))) return 'absent';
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
    if (!screen) return this.fast ? this.reopen(this.trail) : this.restart();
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
    if (!screen) return this.restart();
    event.arrived = screen.id;
    this.graph.history.push(event);
    this.follow(BACK, screen.id);
    return screen;
  }

  /** 갈 길이 없거나 앱이 앞에 없을 때 처음 자리로. 고른 화면만 할 때는 그 화면이 처음 자리다 */
  private restart(): Promise<GraphScreen> { return this.o.only ? this.bring(this.o.only) : this.launch(false); }

  /**
   * 앱을 고른 화면에 데려다 놓는다(goTo 가 다시 띄우고 걸어간다). 가는 길은 탐색한 것으로 세지도 적지도 않는다: 지도에 이미 있는 길이다.
   * 다시 띄웠다는 것만 남겨, 앞에서 이 화면에 한 것이 이어지는 것으로 읽히지 않게 한다
   */
  private async bring({ screen, goTo }: ChosenScreen, fresh = true): Promise<GraphScreen> {
    const target = this.screens.get(screen)!, { brought } = this;
    this.brought = { steps: this.graph.steps, times: brought.steps === this.graph.steps ? brought.times + 1 : 0 };
    if (this.brought.times >= MAX_FRUITLESS) throw new Unreached('그 화면에 갈 때마다, 버튼을 누르기 전에 화면이 저절로 바뀌어요');
    this.last = undefined;
    this.seen = undefined;
    const moment: Moment = { at: this.startedAt = Date.now() };
    this.moments.push(moment);
    this.log(`고른 화면으로 감: ${target.id} (${target.title})`);
    if (this.width) this.sameWidth((await this.o.engine.observe()).root); // 크기가 다르면 가다가 막히고, 그 까닭은 딴 말이 된다
    let how: 'there' | 'walked' = 'walked';
    try { how = await goTo({ fresh }); } catch (err) {
      if (err instanceof EngineError && err.code === 'device-error') throw err;
      const died = await this.whyGone(this.startedAt).catch(() => undefined);
      if (died) this.problem(died);
      throw new Unreached(died ? `가는 길에 앱이 ${died.kind === 'anr' ? '멈췄어요' : '꺼졌어요'}` : err instanceof Error ? err.message : String(err), { cause: err });
    } finally {
      if (how === 'walked') { this.graph.history.push({ launch: true, reset: false, arrived: '' }); this.stats.launches++; }
    }
    const got = await this.read(false);
    if (!got) throw new Unreached('화면에는 도착했지만 앱이 곧바로 닫혔거나 다른 앱에 가려졌어요');
    this.view = got.view;
    // 어느 화면인지는 goTo 가 확인했다. 내용이 달라져 지문이 다를 수 있으니 다시 찾지 않는다
    this.alias(target, got.view);
    this.met(target, got.view);
    this.trail = [target.id];
    moment.arrived = target;
    return target;
  }

  private async launch(reset: boolean): Promise<GraphScreen> {
    const session = this.o.engine.session;
    if (!session) throw new EngineError('unsupported-action', '앱을 띄우고 뒤로 갈 수 없는 엔진에서는 탐색할 수 없음');
    const event = { launch: true as const, reset, arrived: '' };
    this.graph.history.push(event);
    this.stats.launches++;
    this.last = undefined;
    this.seen = undefined;
    const moment: Moment = { at: this.startedAt = Date.now() };
    this.moments.push(moment);
    if (reset) await session.reset(this.o.app); else await session.restart(this.o.app);
    const screen = await this.look(0, undefined, reset && !this.o.resume ? [] : [this.home]);
    if (!screen) {
      const died = await this.whyGone(this.startedAt);
      if (died) { this.problem(died); throw new EngineError('device-error', `앱을 띄우자마자 죽음: ${died.summary}`); }
    }
    if (!screen) throw new EngineError('device-error', `앱을 띄웠지만 앞에 보이지 않음${this.o.app ? `: ${this.o.app}` : ''}`);
    event.arrived = screen.id;
    this.trail = [screen.id];
    this.home = screen.id;
    moment.arrived = screen;
    await this.notice(screen, undefined);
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
    for (let i = 0; platform === 'android' && i < MAX_PERMISSIONS; i++) {
      const dialog = errorDialog(observation.root);
      if (!dialog) break;
      // 이 창은 다른 앱의 것일 수도 있다: 기록을 읽을 수 있으면 우리 앱의 기록이 있을 때만 우리 것이다
      const read = await this.faults.since(Math.min(this.startedAt, Date.now() - DIALOG_LOOKBACK_MS));
      const mine = read ? read.at(-1) : { kind: dialog.kind, by: 'dialog' as const, summary: dialog.title };
      const button = mine ? dialog.close ?? dialog.wait! : dialog.wait ?? dialog.close!;
      this.log(`앱 오류 창 '${dialog.title}'${mine ? '' : '(다른 앱)'}: '${button.name ?? button.text ?? ''}' 을(를) 누름`);
      await engine.perform(button.ref, 'tap');
      if (mine) { this.dialog = mine; return undefined; }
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
    this.sameWidth(observation.root);
    return { view: viewOf(observation.root, platform, observation.location), observation };
  }

  private sameWidth(root: SemanticNode): void {
    const width = root.rect?.width;
    if (this.width && width && Math.abs(width - this.width) > this.width * SAME_WIDTH) {
      if (this.graph.history.at(-1)?.arrived === '') this.graph.history.pop(); // 아무것도 하지 않았다
      throw new EngineError('unsupported-action', `이어서 할 수 없음: 화면 너비가 앞의 탐색과 다름(앞 ${this.width}, 지금 ${Math.round(width)}). 접거나 펴거나 돌려 맞춘 뒤 다시 하거나, 처음부터 새로 탐색한다`);
    }
    this.width = undefined;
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
    const pressed = acted?.action.tool === 'tap' ? this.same.elementOf(acted.before, acted.action.element!) : undefined;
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
      // 제목이 칸에 담긴 글이면(도넛의 이름) 이름마다 다른 화면이 아니라, 이름도 고치는 화면 하나다
      named = !web && pressed !== undefined && acted!.before.title !== view.title && !titledByField(view) && opensByName(pressed, view.title);
      if (acted && pressed) this.same.learn(acted.screen, pressed, view);
      screen = this.identify(view, acted) ?? this.same.find(view, acted && { ...acted, pressed }, this.graph.screens.filter((s) => this.tabs.get(s.id)?.has(tabOf(view))));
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
      const arrow = acted?.action.tool === 'tap' && (NAMELESS.has(acted.action.label) || this.same.isChooser(acted.screen.id)) ? this.graph.moves.filter((m) => m.to === acted.screen.id).map((m) => m.from) : [];
      screen = known([...places, ...tab, ...back]).find((s) => this.isSamePlace(view, s, acted?.screen));
      // 첫 화면은 여럿일 수 있다(고르기 전과 뒤): 마지막에 뜬 것이 아니라 지금 모습과 가장 닮은 것이다
      if (screen && !acted && screen.id === this.home) screen = this.closest(view, screen);
      screen = screen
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
          twin.like = first;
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
      if (web) screen = this.graph.screens.find((s) => s.location === (view.location || undefined) && s.titles?.includes(view.title) && (this.same.likeness(s, view).labels >= LOOK_ALIKE || samePage(this.signatures.get(s.id)!, view.signature)));
      if (screen) this.alias(screen, view);
    }
    screen ??= twin ?? this.create(view, depth, picture);
    screen.depth = Math.min(screen.depth, depth);
    if (this.met(screen, view) && screen !== twin) this.foundNew = true;
    return screen;
  }

  /** 이 화면을 이 모습으로 봤다. 처음 보는 조작이 있으면 더하고 true */
  private met(screen: GraphScreen, view: View): boolean {
    screen.visits++;
    this.remember(screen, view);
    this.tabs.set(screen.id, (this.tabs.get(screen.id) ?? new Set()).add(tabOf(view)));
    this.lastIn.set(tabOf(view), screen.id);
    this.same.met(screen, view);
    if (!screen.selections!.some((s) => s.join('\n') === view.selection.join('\n')) && screen.selections!.length < MAX_TITLES) screen.selections!.push(view.selection);
    // 볼 때마다 내용이 다를 수 있다(민 목록): 처음 보는 조작을 더한다
    const known = new Set(screen.actions.map((a) => a.id));
    let more = false;
    for (const a of candidates(view, this.o.settings, this.readOnly)) {
      if (known.has(a.id) || this.same.known(screen, a) || screen.actions.length >= MAX_ACTIONS_PER_SCREEN) continue;
      screen.actions.push(withFind(view, a));
      more = true;
    }
    return more;
  }

  private create(view: View, depth: number, picture: Picture | undefined): GraphScreen {
    // 묶어서 빠진 번호가 있는 지도(group.ts)에 이어 할 수 있다: 개수가 아니라 가장 큰 번호 다음이다
    const id = `s${this.graph.screens.reduce((n, s) => Math.max(n, Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)), this.graph.screens.length) + 1}`;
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
      const got = picture!();
      this.plain.set(id, got.then((png) => (png?.length ? looksPlain(png) : undefined)));
      this.plain.get(id)!.catch(() => {});
      const saved = got.then(async (png) => { if (png?.length) await saveScreenshot!(screenshot, png); else delete screen.screenshot; });
      saved.catch(() => {}); // 저장 실패는 끝에서 기다릴 때 알린다. 여기서 잡지 않으면 그 전에 프로세스가 죽는다
      this.writes.push(saved);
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
    if (view.loading || !this.same.titleFits(view, to) || !this.tabs.get(to.id)?.has(tabOf(view))) return false;
    // 떠난 화면도 제목이 같으면(창만 닫힌 것일 수 있다) 더 닮은 쪽이다
    const like = (s: GraphScreen): number => this.same.likeness(s, view).labels;
    return like(to) >= alike && (!from?.titles!.includes(view.title) || like(to) > like(from));
  }

  /** 제목과 고른 탭이 s 와 같은 화면들 가운데 지금 모습과 가장 닮은 것. 똑같이 닮았으면 s */
  private closest(view: View, s: GraphScreen): GraphScreen {
    const like = (x: GraphScreen): number => this.same.likeness(x, view).labels;
    return this.graph.screens.filter((x) => this.isSamePlace(view, x, undefined)).reduce((best, x) => (like(x) > like(best) ? x : best), s);
  }

  /** 보던 화면인가: 제목이 같고 닮았거나, 있던 것의 일부만 먼저 왔다. 민 목록도 있어 처음 본 모습이 아니라 마지막에 본 모습과 견준다. 따로 적으면 가는 이동이 없는 화면이 된다 */
  private stayed({ screen, view: was }: Left, view: View): boolean {
    if (view.loading || screen.location !== (view.location || undefined) || tabOf(was) !== tabOf(view)) return false;
    return ((was.title === view.title || this.same.titleFits(view, screen)) && likeness(was.signature, view.signature).labels >= LOOK_ALIKE_OTHER_TITLE) || grew(view, was);
  }

  private alias(screen: GraphScreen, view: View): void { if (!screen.fingerprints.includes(view.fingerprint)) screen.fingerprints.push(view.fingerprint); }

  private remember(screen: GraphScreen, view: View): void {
    delete screen.outOfReach;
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
    const { labels, shape } = this.same.likeness(s, view);
    return (labels >= LOOK_ALIKE_OTHER_TITLE && shape >= SAME_SHAPE && (titled < LOOK_ALIKE || !s.titles!.includes(view.title))) || (this.same.titleFits(view, s) && labels >= titled);
  }

  /** 켜고 끄는 것을 눌러 이름이 같은 화면의 버튼 몇이 함께 바뀌었는가: 팔로우 하나가 그 주제를 적은 버튼 모두를 바꾼다 */
  private toggled(pressed: SeenElement, before: View, after: View): boolean {
    if ((!TOGGLES.has(pressed.role) && pressed.node.states?.checked === undefined) || before.title !== after.title || tabOf(before) !== tabOf(after)) return false;
    const { labels, shape } = likeness(before.signature, after.signature);
    return labels >= LOOK_ALIKE || shape >= SAME_SHAPE;
  }

  // ---- 고르기 ----

  private wanted(s: GraphScreen): boolean { return this.o.only === undefined || s.id === this.o.only.screen; }
  /** 이번에 할 수 있는, 해 보지 않은 조작 */
  private untriedOf(s: GraphScreen): GraphAction[] { return !this.wanted(s) ? [] : leftOn(s).filter((a) => !this.hidden.has(pair(s.id, a.id))); }
  private open(s: GraphScreen): boolean { return this.untriedOf(s).length > 0 && !(this.twinsWait && this.twins.has(s.id)) && (this.streak.get(s.id) ?? 0) < PARK_AFTER; }

  private async next(current: GraphScreen): Promise<GraphAction | undefined> {
    // 한 화면이 여러 모습을 대신할 수 있어(민 목록, 여러 항목) 지금 보이고 켜져 있는 것만
    for (const a of leftOn(current)) if (a.tool === 'back' || this.same.elementOf(this.view!, a.element!)?.disabled === false) this.hidden.delete(pair(current.id, a.id)); else this.hidden.add(pair(current.id, a.id));
    if (this.o.only && !this.wanted(current)) return this.backToChosen(current.id, this.o.only.screen);
    if (!this.open(current)) return this.madeReady(current, this.towardOpen(current.id));
    const untried = this.untriedOf(current);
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
    const left = this.graph.screens.filter((s) => this.untriedOf(s).length > 0 && !this.open(s));
    if (left.length && left.every((s) => this.twinsWait && this.twins.has(s.id))) this.twinsWait = false;
    this.streak.clear();
    return left.length > 0;
  }

  /** 고른 화면으로 한 번에 돌아가는 조작(뒤로, 그 화면을 여는 버튼). 더 멀면 걷지 않는다: 다른 화면들을 헤매지 않게 restart 가 확인하며 데려간다 */
  private backToChosen(from: string, chosen: string): GraphAction | undefined {
    const found = this.untriedOf(this.screens.get(chosen)!).length ? this.path(from, (id) => id === chosen) : undefined;
    if (found?.length !== 1) return undefined;
    const { first } = found;
    return first.tool === 'back' || this.same.elementOf(this.view!, first.element!)?.disabled === false ? first : undefined;
  }

  /** 믿을 수 있는 아는 길로, 해 볼 것이 남은 가장 가까운 화면을 향한 첫 조작 */
  private towardOpen(start: string): GraphAction | undefined { return this.path(start, (id) => id !== start && this.open(this.screens.get(id)!))?.first; }

  /** 해 보지 않은 조작 가운데 이 화면을 떠날 것: 다른 화면에서 해 볼 것이 남은 쪽으로 데려간 것(탭), 없으면 뒤로 */
  private wayOut(current: GraphScreen): GraphAction | undefined {
    const left = this.untriedOf(current);
    const leads = (a: GraphAction): boolean => this.graph.moves.some((m) => m.action === a.id && m.to !== current.id && m.to !== OUTSIDE_APP && !this.unreliable.has(pair(m.from, m.action)) && (this.open(this.screens.get(m.to)!) || this.towardOpen(m.to) !== undefined));
    return left.find((a) => a.tool === 'tap' && !isBackLabel(a.label) && !NAMELESS.has(a.label) && leads(a)) ?? left.find((a) => a.id === BACK.id);
  }

  /**
   * 가는 길의 버튼이 지금 없거나 꺼져 있으면, 그것을 켤 만한 조작을 먼저 다시 한다. 다시 띄우면 칸은 비고 고른 것은 풀려 있어, 그러지 않으면 그 뒤의 화면에 다시 갈 수 없다.
   * 갈 길이 없으면 이 화면의 꺼져 있는, 해 보지 않은 버튼을 켜 본다(고르다 끊긴 첫 실행 안내의 '완료'). 한 번 도는 동안 조작마다 한 번만
   */
  private madeReady(current: GraphScreen, action: GraphAction | undefined): GraphAction | undefined {
    const at = (a: GraphAction): SeenElement | undefined => (a.element === undefined ? undefined : this.same.elementOf(this.view!, a.element));
    if (action) return action.tool !== 'tap' || at(action)?.disabled === false ? action : this.again(current, at(action) !== undefined) ?? action;
    if (!leftOn(current).some((a) => at(a)?.disabled)) return undefined;
    const redo = this.again(current, true, this.woken);
    if (redo) this.woken.add(pair(current.id, redo.id));
    return redo;
  }

  /** 이 화면에 머물던 조작 가운데 다시 할 것: 비어 있는 칸에 글자 넣기, 그다음(taps) 켜져 있지 않은 것 누르기. 여기 온 뒤에 한 것과 except 는 뺀다 */
  private again(current: GraphScreen, taps: boolean, except: ReadonlySet<string> = new Set()): GraphAction | undefined {
    const { history } = this.graph, done = new Set<string>();
    for (let i = history.length - 1; i >= 0; i--) { const e = history[i]!; if ('launch' in e || e.from !== current.id || e.arrived !== current.id) break; done.add(e.action); }
    if (done.size >= MAX_SETUP) return undefined;
    const stays = new Set(history.flatMap((e) => ('launch' in e || e.from !== current.id || e.arrived !== current.id ? [] : [e.action])));
    const can = current.actions.filter((a) => {
      const e = stays.has(a.id) && !done.has(a.id) && !except.has(pair(current.id, a.id)) ? this.same.elementOf(this.view!, a.element ?? '') : undefined;
      return e && !e.disabled && !e.selected && !avoidsLabel(e.label, this.o.settings ?? {}) && (a.tool === 'type' ? e.node.value !== a.text : taps && a.tool === 'tap');
    });
    return can.find((a) => a.tool === 'type') ?? can[0];
  }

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

  /** 고르는 화면에서 나가는 이동. 고르면 어느 것이든 연 곳으로 돌아간다: 전에 어디로 갔는지와 상관없이, 지금 보이는 것 하나로 */
  private pickedBack(at: string): GraphMove | undefined {
    const to = this.same.isChooser(at) && this.trail.at(-1) === at ? this.trail.at(-2) : undefined, screen = this.screens.get(at)!;
    const pick = to === undefined ? undefined : (this.out.get(at) ?? []).find((m) => this.same.returns(at, m.action) && this.view?.elements.some((e) => !e.disabled && e.key === screen.actions.find((a) => a.id === m.action)?.element));
    return pick && { ...pick, to: to! };
  }

  /** 뒤로 눌러 앱을 나간 적이 있는 화면인가 */
  private leaves(id: string): boolean { return (this.out.get(id) ?? []).some((m) => m.action === BACK.id && m.to === OUTSIDE_APP); }

  /** 누른 이동만으로 가는 가장 짧은 길 */
  private forward(start: string, isGoal: (id: string) => boolean): { first: GraphAction; length: number } | undefined {
    const queue: Array<{ at: string; first?: GraphAction; length: number }> = [{ at: start, length: 0 }];
    const seen = new Set([start]);
    for (let q = queue.shift(); q; q = queue.shift()) {
      if (q.first && isGoal(q.at)) return { first: q.first, length: q.length };
      const back = q.at === start ? this.pickedBack(start) : undefined;
      for (const m of [...(back ? [back] : []), ...(this.out.get(q.at) ?? []), ...this.borrowed(q.at)]) {
        // 뒤로는 어떻게 왔는지에 따라 가는 곳이 다르다
        if (seen.has(m.to) || m.to === OUTSIDE_APP || m.action === BACK.id || (m !== back && (this.unreliable.has(pair(m.from, m.action)) || this.same.returns(m.from, m.action)))) continue;
        seen.add(m.to);
        queue.push({ at: m.to, length: q.length + 1, first: q.first ?? this.screens.get(q.at)!.actions.find((a) => a.id === m.action)! });
      }
    }
    return undefined;
  }
}

/** 그 화면에서 그 조작만 안 되는 것. 기기·엔진이 멈춘 것은 아니다 */
const isRefusal = (err: unknown): boolean => err instanceof EngineError && ['not-found', 'not-actionable', 'unsupported-action'].includes(err.code);

export const exploreApp = async (options: ExploreAppOptions): Promise<ExploreAppResult> => new Explorer(options).run();

export interface JoinSessionOptions extends Pick<ExploreAppOptions, 'platform' | 'app' | 'name' | 'settings' | 'hosts' | 'log' | 'saveScreenshot' | 'saveLog' | 'mask'> {
  walk: SessionWalk;
  /** 이 지도에 잇는다(고친다). 없으면 새 지도 */
  graph?: ScreenGraph;
}
export interface JoinSessionResult { graph: ScreenGraph; /** 새로 더한 것 */ screens: number; moves: number; problems: number; /** 이 앱에서 지나간 화면 수 */ passed: number }

/** 이 지도에 이 세션을 이을 수 있는가: 같은 앱의 지도이고 화면 너비가 같다(다르면 아는 화면이 모두 새 화면이 된다) */
export function fitsSession(graph: ScreenGraph, walk: SessionWalk, target: { platform: GraphPlatform; app?: string | undefined }): boolean {
  const width = walk.segments.map((s) => s.seen?.root.rect?.width).find(Boolean), of = graph.screens.find((s) => s.id === graph.root)?.size?.width;
  return !whyNotResume(graph, { ...target, steps: walk.segments.length }) && (!width || !of || Math.abs(width - of) <= of * SAME_WIDTH);
}

/** 끝난 세션(watchSession 의 finish)을 지도에 잇는다. 지나간 화면이 없으면 undefined */
export async function joinSession({ walk, graph: prior, mask, ...o }: JoinSessionOptions): Promise<JoinSessionResult | undefined> {
  const segments = withoutTyped(walk);
  if (!segments.some((s) => s.seen)) return undefined;
  const before = { screens: prior?.screens.length ?? 0, moves: prior?.moves.length ?? 0, problems: prior?.problems?.length ?? 0 };
  let shown: Observation | undefined;
  const engine = { name: 'session', spiVersion: 1, actions: [], observe: async () => shown!, locate: async () => [], perform: async () => {} } as unknown as Engine;
  const explorer = new Explorer({ ...o, engine, settleMs: 0, maxSteps: segments.length, ...(prior ? { resume: prior } : {}), mask: (t) => { const own = hideTyped(t, walk.typed); return mask?.(own) ?? own; } }, recordedLogs(walk));
  await explorer.walk({ ...walk, segments }, (seen) => { shown = seen; });
  const { result: graph, passed } = explorer;
  return graph.root ? { graph, screens: graph.screens.length - before.screens, moves: graph.moves.length - before.moves, problems: (graph.problems?.length ?? 0) - before.problems, passed } : undefined;
}

/** 세션 동안 몇 번에 나눠 읽은 로그를 하나로. 겹쳐 읽은 줄은 한 번만 */
function recordedLogs({ logs }: SessionWalk): LogSource {
  const last = logs.at(-1);
  if (!last) return async () => undefined;
  const seen = new Set<string>(), lines: string[] = [];
  for (const { log } of logs) {
    const mine = new Set<string>();
    let again = false; // 시각이 없는 줄은 앞줄에 이어진 것이다
    for (const l of log.text.split('\n')) { if (/^\d\d-\d\d /.test(l)) { again = seen.has(l); mine.add(l); } if (!again) lines.push(l); }
    for (const l of mine) seen.add(l);
  }
  const all = { ...last.log, text: lines.join('\n'), crashes: logs.flatMap((l) => l.log.crashes), errors: logs.flatMap((l) => l.log.errors ?? []) };
  return async () => ({ log: all, askedAt: last.askedAt });
}
