// 앞의 지도(graph.json)에서 이어서 탐색하기(spec 0008). 탐색이 도는 동안 기억하던 것을 지도만 보고 다시 만든다: 곁에 따로 남기는 파일이 없어 이 기능 전에 만든 지도도 이어 할 수 있다.
import { OUTSIDE_APP, SCREEN_GRAPH_LIMITS, type GraphElement, type GraphMove, type GraphPlatform, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { BACK, isAvoided, type AppSettings } from './actions.ts';
import { fingerprintOf, signatureOfKey } from './view.ts';

/** 조작 하나가 기록에 더하는 줄 수의 어림(다시 띄우기·돌아오기까지) */
const EVENTS_PER_STEP = 2;

const isSelected = (e: GraphElement): boolean => e.states?.selected === true || e.states?.checked === true;
/** 처음 본 화면의 조작 대상들. 요소의 key 에 id·역할·이름이 들어 있다 */
export const signatureOfScreen = (s: GraphScreen): ReadonlySet<string> => new Set(s.elements.filter((e) => e.does?.length || isSelected(e)).map((e) => signatureOfKey(e.key, e.does?.includes('type') ?? false)));

/** 이 지도의 화면을 지금의 규칙으로 알아볼 수 있는가(옛 QA Factory 의 지도는 아니다) */
export const readsAlike = (graph: ScreenGraph): boolean => graph.screens.some((s) => s.fingerprints.includes(fingerprintOf(graph.app.platform === 'web' ? s.location ?? '' : '', signatureOfScreen(s))));

export interface ResumeTarget { platform: GraphPlatform; app?: string | undefined; /** 이번에 더 할 조작 수 */ steps?: number }
/** 이 지도에서 이어서 할 수 없는 까닭. 할 수 있으면 undefined */
export function whyNotResume(graph: ScreenGraph, { platform, app, steps = 0 }: ResumeTarget): string | undefined {
  if (graph.app.platform !== platform) return `화면 흐름의 플랫폼이 다름: ${graph.app.platform}`;
  if (app !== undefined && graph.app.id !== app) return `다른 앱의 화면 흐름: ${graph.app.id ?? '앱 id 없음'}`;
  // 화면을 알아보는 규칙이 다른 지도(옛 QA Factory)에 이어 하면 아는 화면이 모두 새 화면이 된다
  if (!readsAlike(graph)) return '싱클레어가 탐색한 화면 흐름이 아님(화면을 알아보는 규칙이 다름)';
  if (graph.history.length + steps * EVENTS_PER_STEP > SCREEN_GRAPH_LIMITS.history) return '화면 흐름의 기록이 가득 참. 처음부터 새로 탐색한다';
  return undefined;
}

/** 탐색이 도는 동안 기억하는 것 */
export interface Memory {
  screens: Map<string, GraphScreen>;
  /** 화면 → 나가는 이동 */
  out: Map<string, GraphMove[]>;
  signatures: Map<string, ReadonlySet<string>>;
  /** 화면 → 골라져 있던 탭들 */
  tabs: Map<string, Set<string>>;
  /** 탭 → 그 탭에서 마지막에 본 화면 */
  lastIn: Map<string, string>;
  /** 이름만 다른 닮은 화면(다른 주제) → 그 가운데 처음 본 화면 */
  twins: Map<string, string>;
  triedLabels: Set<string>;
  /** 기록된 곳으로 가지 않은 적이 있는 이동 */
  unreliable: Set<string>;
}
export const pair = (a: string, b: string): string => JSON.stringify([a, b]);
const plain = (label: string): string => label.replace(/\d+/g, '0').replace(/[|\s]+/g, ' ').trim();
const labelOfKey = (key: string): string => key.replace(/#[1-9]\d*$/, '').split('|').slice(2).join('|');

/**
 * 지도를 읽어 기억을 다시 만들고, 이번에 누르지 않기로 한 것을 지도의 할 일에서 뺀다(해 본 적이 있으면 가는 길로도 쓰지 않는다).
 * 미뤄 둔 화면은 잊는다: 다시 네 번까지 해 본다
 */
export function remember(graph: ScreenGraph, settings: AppSettings = {}): Memory {
  const m: Memory = { screens: new Map(), out: new Map(), signatures: new Map(), tabs: new Map(), lastIn: new Map(), twins: new Map(), triedLabels: new Set(), unreliable: new Set() };
  // 고른 것 가운데 탭과 켜 둔 체크박스(내용)를 가른다: 화면에는 둘이 함께 적혀 있다
  const tabLabels = new Set(graph.screens.flatMap((s) => s.elements.filter((e) => e.states?.selected && !e.states.checked).map((e) => labelOfKey(e.key))));
  for (const s of graph.screens) {
    m.screens.set(s.id, s);
    m.signatures.set(s.id, signatureOfScreen(s));
    m.tabs.set(s.id, new Set((s.selections?.length ? s.selections : [[]]).map((labels) => labels.filter((l) => tabLabels.has(plain(l))).sort().join('\n'))));
    if (s.like) m.twins.set(s.id, s.like);
    s.titles ??= [s.title];
    s.selections ??= [];
    s.actions = s.actions.filter((a) => {
      const avoided = isAvoided(a, settings), tried = s.tried.includes(a.id);
      if (tried) m.triedLabels.add(pair(a.tool, a.label));
      if (avoided && tried) m.unreliable.add(pair(s.id, a.id));
      return !avoided || tried;
    });
  }
  for (const v of graph.moves) m.out.set(v.from, [...(m.out.get(v.from) ?? []), v]);
  const first = new Map<string, string>();
  for (const e of graph.history) {
    if (e.arrived && e.arrived !== OUTSIDE_APP) for (const t of m.tabs.get(e.arrived)!) m.lastIn.set(t, e.arrived);
    if ('launch' in e || e.from === OUTSIDE_APP || e.action === BACK.id || !e.arrived) continue;
    const by = pair(e.from, e.action), before = first.get(by);
    if (before === undefined) first.set(by, e.arrived); else if (before !== e.arrived) m.unreliable.add(by);
  }
  return m;
}
