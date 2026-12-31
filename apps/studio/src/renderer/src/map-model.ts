// 지도 탭의 계산(순수 함수): 이어서 할 지도, 탐색 상태의 말, 한 화면까지의 순서.
import { OUTSIDE_APP, type GraphEvent, type ScreenGraph } from '@sinclair/protocol';
import { pathTo, restartScreen } from '@sinclair/screen-graph/path';
import { actionLabel, crashNode, firstPath, OUTSIDE_NAME, problemOf, shownName, type FlowStep } from '@sinclair/ui';
import type { GraphSummaryView } from '../../shared/studio-ipc.ts';
import { whenText } from './labels.ts';
import type { ExplorationState } from './useExploration.ts';

export const mapLabel = (g: GraphSummaryView): string => `${g.app} · ${whenText(g.at)}`;
/** 이 앱을 탐색한 지도 가운데 이어서 할 수 있는 가장 최근 것 */
export const latestFor = (maps: readonly GraphSummaryView[], app: string): GraphSummaryView | undefined => maps.filter((g) => g.resume?.appId === app).reduce<GraphSummaryView | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined);

const END: Record<NonNullable<ExplorationState['done']>['endedBy'], string> = { done: '갈 수 있는 곳을 다 돌았어요', budget: '정한 만큼 눌렀어요', stopped: '중지했어요', 'system-alert': 'iOS 알림창에 막혔어요. 기기에서 직접 누른 뒤 다시 시작해 주세요', unreached: '고른 화면에 가지 못했어요' };
/** 고른 화면으로 가는 동안의 한 줄 */
export const goingText = ({ at }: NonNullable<ExplorationState['going']>): string => (at ? `${at.total}단계 중 ${at.step}번째 · ‘${at.label}’` : '앱을 다시 켜고 있어요');
/** 상태 줄의 한 줄 */
export function explorationText(s: ExplorationState): string {
  const found = `화면 ${s.screens}개 · 이동 ${s.moves}개${s.problems ? ` · 오류 ${s.problems}개` : ''}`;
  if (s.error) return s.error.saved ? `탐색이 멈췄어요 · ${found}까지 저장했어요` : '탐색하지 못했어요';
  if (s.done?.endedBy === 'unreached') return `${END.unreached} · ${s.steps ? `앞에서 ${s.steps}번 눌렀어요` : '아무것도 누르지 않고 멈췄어요'}`;
  if (s.done) return `${END[s.done.endedBy]} · ${found}${s.untried ? ` · 안 눌러 본 버튼 ${s.untried}개${s.done.endedBy === 'done' ? '는 지금 누를 수 없어요' : ' 남음'}` : ''}${s.done.detail ? ` (${s.done.detail})` : ''}`;
  if (s.stopping) return `지금 누르는 것까지만 하고 중지해요 · ${found}`;
  if (s.going) return `고른 화면으로 가고 있어요 · ${goingText(s.going)}`;
  return s.running ? (s.steps ? `탐색하고 있어요 · ${found}` : '앱을 켜고 있어요') : '';
}
/** 끝난 뒤 한 문장: 왜 끝났고 다음에 무엇을 할 수 있나. left 는 고른 화면만 탐색했을 때 거기 남은 버튼 수 */
export function endText(s: ExplorationState, left: number | undefined): string {
  if (!s.done) return '';
  const { endedBy, detail } = s.done;
  if (endedBy === 'unreached') return `${detail ?? END.unreached}. ${s.steps ? `앞에서 ${s.steps}번 누른 것은 저장했어요` : '다른 화면은 탐색하지 않았어요'}`;
  if (endedBy === 'done' && left !== undefined) return left ? `고른 화면에 남은 버튼 ${left}개는 지금 보이지 않거나 눌러지지 않아요` : '고른 화면의 버튼을 다 눌러 봤어요';
  return `${END[endedBy]}${detail ? ` (${detail})` : ''}${s.untried ? (endedBy === 'done' ? `. 남은 버튼 ${s.untried}개는 지금 누를 수 없어요` : '. 이어서 탐색할 수 있어요') : ''}`;
}

/** 한 일 한 줄: 누른 것과 그 뒤의 화면 */
export function eventText(graph: ScreenGraph, e: GraphEvent): { did: string; after: string } {
  const named = (id: string): string => (id === OUTSIDE_APP ? OUTSIDE_NAME : shownName(graph, id));
  if ('launch' in e) return { did: '앱을 다시 켰어요', after: '' };
  const action = graph.screens.find((s) => s.id === e.from)?.actions.find((a) => a.id === e.action);
  return { did: e.action === 'back' || !action ? '뒤로 갔어요' : `‘${actionLabel(action)}’`, after: !e.arrived ? '' : e.arrived === e.from ? '같은 화면' : `→ ${named(e.arrived)}` };
}

/** '여기서 세션 시작' 이 세션에 넘기는 것 */
export interface SessionStart { handle: string; screen: string; title: string; appName: string; /** 가는 길에 누를 것의 이름, 순서대로. 필요할 때만 하는 준비는 뺀다 */ route: string[]; avoid: string[] }
/** 그 화면에서 세션을 시작할 수 있으면 시작할 자리, 아니면 까닭 */
export function sessionStart(open: { handle: string; graph: ScreenGraph }, screen: string, avoid: string[]): { ok: true; start: SessionStart } | { ok: false; reason: string } {
  const { graph, handle } = open, { app } = graph, s = graph.screens.find((x) => x.id === screen);
  if (!app.id || !s) return { ok: false, reason: '화면 흐름에 앱 id가 없어요' };
  const found = pathTo(graph, screen, { from: restartScreen(graph), avoid });
  if (!found.ok) return { ok: false, reason: found.reason };
  return { ok: true, start: { handle, screen, title: shownName(graph, s.id), appName: app.name ?? app.id, route: found.path.steps.filter((x) => x.tool !== 'scrollIntoView' && x.setup !== 'ready').map((x) => x.label), avoid } };
}

export interface Flow { title: string; sub: string; steps: FlowStep[] }
/** 시작 화면에서 그 자리까지의 순서. 다시 갈 수 있는 길이 있으면 그 길, 없으면 처음 간 길 */
export function flowTo(graph: ScreenGraph, node: string): Flow {
  const i = problemOf(node), problem = i === undefined ? undefined : graph.problems?.[i], target = problem?.from ?? node, start = restartScreen(graph);
  const found = pathTo(graph, target, { from: start });
  const steps: FlowStep[] = [];
  const put = (acts: FlowStep['acts'], to: string): void => { steps.at(-1)!.acts.push(...acts); if (to !== steps.at(-1)!.node) steps.push({ node: to, acts: [] }); };
  if (found.ok) {
    steps.push({ node: start, acts: [] });
    for (const s of found.path.steps) if (s.tool !== 'scrollIntoView') put([{ label: s.text === undefined ? s.label : `${s.text} 입력`, ...(s.move ? { action: s.move.action } : {}) }], s.to?.id ?? steps.at(-1)!.node);
  } else {
    const path = firstPath(graph, target);
    steps.push({ node: path[0]?.from ?? target, acts: [] });
    for (const m of path) put(m.action === undefined ? [] : [{ label: `${labelOf(graph, m.from, m.action)}${m.outside ? ' (앱 밖을 거쳐)' : ''}`, action: m.action }], m.to);
  }
  if (problem?.action && i !== undefined) put([{ label: labelOf(graph, target, problem.action), action: problem.action }], problem.kind === 'crash' ? crashNode(i) : problem.screen ?? target);
  const named = (id: string): string => shownName(graph, id), taps = steps.reduce((n, s) => n + s.acts.length, 0);
  return { title: i !== undefined ? '앱이 꺼진 곳까지' : `${named(steps[0]!.node)}에서 ${named(node)}까지`, sub: taps ? `${taps}번 누르면 나와요` : '시작 화면이에요', steps };
}
/** 세션이 간 순서: 지도의 기록(history) 가운데 그 세션의 토막. 지도에 적지 않는 조작(글자 넣기 등)으로 넘어간 곳에는 누른 것의 이름이 없다 */
export function sessionFlow(graph: ScreenGraph, from: number, to: number): Flow {
  const steps: FlowStep[] = [], known = new Set(graph.screens.map((s) => s.id));
  const go = (id: string): void => { if (known.has(id) && steps.at(-1)?.node !== id) steps.push({ node: id, acts: [] }); };
  const events = graph.history.slice(from, to), isBack = (id: string): boolean => id === 'back';
  for (const e of events) {
    if (!('launch' in e)) { go(e.from); if (known.has(e.from)) steps.at(-1)!.acts.push({ label: isBack(e.action) ? '뒤로' : labelOf(graph, e.from, e.action), action: e.action }); }
    go(e.arrived);
    if (!('launch' in e)) (graph.problems ?? []).forEach((p, i) => { if (p.kind === 'crash' && p.from === e.from && p.action === e.action && !known.has(e.arrived)) steps.push({ node: crashNode(i), acts: [] }); });
  }
  const taps = steps.reduce((n, s) => n + s.acts.length, 0);
  return { title: '세션이 간 순서', sub: taps ? `${taps}번 눌렀어요` : '', steps };
}
export const labelOf = (graph: ScreenGraph, screen: string, action: string): string => { const a = graph.screens.find((s) => s.id === screen)?.actions.find((x) => x.id === action); return a ? actionLabel(a) : action; };
/** 시작에서 몇 번 눌러 가는 화면인가. 시작에서 이어지는 길이 기록에 없으면 0 */
export const tapsTo = (graph: ScreenGraph, screen: string): number => { const { steps } = flowTo(graph, screen); return steps[0]!.node === graph.root || steps[0]!.node === restartScreen(graph) ? steps.reduce((n, s) => n + s.acts.length, 0) : 0; };
