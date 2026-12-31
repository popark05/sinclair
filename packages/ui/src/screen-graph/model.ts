// 화면 그래프를 그리는 데 필요한 말과 찾기. 그래프 안의 글자는 시험 대상 앱에서 온 것이라 늘 글자로만 그린다.
import { isGuess, OUTSIDE_APP, type GraphAction, type GraphMove, type GraphProblem, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';

/** 그 화면 테스트의 최근 결과. none 은 돌았지만 결과가 없는 것(막힘·건너뜀) */
export interface ResultMark { state: 'passed' | 'failed' | 'none'; label: string; /** 무엇의 결과인지(빌드·기기) */ detail?: string; href?: string }
/** 바뀐 코드가 이 화면에 줄 영향 */
export interface ImpactMark { level: 'high' | 'medium' | 'low'; reasons: string[]; /** 시작 화면에서 가는 길 */ route?: string }
/** 기록과 지금을 견준 것 */
export interface CompareMark { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral'; detail?: string; /** 없어진 것·새로 보이는 것 */ differences?: Array<{ name: string; items: string[] }>; /** 지금 화면의 그림 주소 */ now?: string }
export interface ScreenMark { result?: ResultMark; impact?: ImpactMark; compare?: CompareMark }

export const IMPACT_LABEL: Record<ImpactMark['level'], string> = { high: '높음', medium: '중간', low: '낮음' };
export const OUTSIDE_NAME = '앱 밖';

export const short = (s: string, n = 22): string => { const c = [...s]; return c.length > n ? `${c.slice(0, n - 1).join('')}…` : s; };
/** 같은 모양의 여러 항목(상품 상세 등)을 묶은 화면이면 다른 제목들 */
export const otherTitles = (s: GraphScreen): string[] => (s.titles ?? []).filter((t) => t !== s.title);
export const screenName = (s: GraphScreen): string => { const n = otherTitles(s).length; return `${s.title || s.id}${n ? ` 외 ${n}개` : ''}`; };
export const untried = (s: GraphScreen): GraphAction[] => { const done = new Set(s.tried); return s.actions.filter((a) => !done.has(a.id)); };

/** 이름 없는 스크롤 영역에는 역할이 이름 대신 적힌다 */
const NAMELESS_AREAS: ReadonlySet<string> = new Set(['', 'root', '페이지', 'webview', 'list', 'scrollable', 'group', 'view']);
export function actionLabel(a: GraphAction): string {
  if (a.tool === 'back') return '뒤로';
  if (a.tool === 'type') return `입력: ${a.text ?? ''}`;
  if (a.tool === 'scroll') { const what = a.label.replace(/^(scroll |(스크롤: ?)+)/, ''); return NAMELESS_AREAS.has(what) ? '화면 밀기' : `스크롤: ${what}`; }
  return a.label || '(이름 없음)';
}

export interface DrawnMove { move: GraphMove; action: GraphAction }
/** 이동에 그 조작을 붙인다. 형식이 이미 확인된 그래프라 조작은 늘 있다 */
export function movesOf(graph: ScreenGraph): DrawnMove[] {
  const actions = new Map(graph.screens.map((s) => [s.id, new Map(s.actions.map((a) => [a.id, a]))]));
  return graph.moves.flatMap((move) => { const action = actions.get(move.from)?.get(move.action); return action ? [{ move, action }] : []; });
}
export const leavesApp = (graph: ScreenGraph): boolean => graph.moves.some((m) => m.to === OUTSIDE_APP);

export const PROBLEM_LABEL: Record<GraphProblem['kind'], string> = { crash: '앱이 죽음', anr: '앱이 멈춤', 'error-screen': '오류 화면', blank: '빈 화면', 'log-error': '로그에 오류' };
/** 짐작이면 그렇다고 붙인 이름 */
export const problemLabel = (p: GraphProblem): string => `${PROBLEM_LABEL[p.kind]}${isGuess(p) ? ' (짐작)' : ''}`;
/** 무엇을 보고 짐작했나. 확실한 것이면 빈 글 */
export const GUESSED_FROM: Record<GraphProblem['by'], string> = { record: '', dialog: '', words: '화면에 적힌 글로 짐작한 것이에요', empty: '화면에 보이는 것이 거의 없어서 짐작한 것이에요', log: '화면은 평소 같고 앱 로그에만 남아 있어, 문제가 아닐 수도 있어요' };
/** 문장으로 말할 때. '같아요' 는 짐작이라 틀릴 수 있다 */
export const PROBLEM_TEXT: Record<GraphProblem['kind'], string> = { crash: '앱이 꺼졌어요', anr: '응답이 없었어요', 'error-screen': '오류 화면 같아요', blank: '빈 화면 같아요', 'log-error': '로그에 오류가 남았어요' };
/** 이 화면에서 났거나(누른 버튼이 여기 있다) 이 화면에 보인 오류 */
export const problemsOn = (graph: ScreenGraph, screen: string): GraphProblem[] => (graph.problems ?? []).filter((p) => p.from === screen || p.screen === screen);
/** 어느 버튼을 눌렀을 때인가 */
export function problemCause(graph: ScreenGraph, p: GraphProblem): string {
  const from = graph.screens.find((s) => s.id === p.from), action = from?.actions.find((a) => a.id === p.action);
  if (!from) return p.screen ? '앱을 켰을 때' : '어느 버튼에서 났는지 몰라요';
  return action ? `${from.title || from.id} → ${actionLabel(action)}` : `${from.title || from.id}에 있을 때`;
}
/** 카드에 붙일 말: 확실한 것이 짐작보다 먼저 */
export function problemFlag(problems: readonly GraphProblem[]): string {
  const first = problems.find((p) => !isGuess(p)) ?? problems[0];
  return first ? `${problemLabel(first)}${problems.length > 1 ? ` 외 ${problems.length - 1}` : ''}` : '';
}

/** 도구 막대의 말: 확실한 것과 짐작을 따로 센다 */
export function problemCount(problems: readonly GraphProblem[]): string {
  const guesses = problems.filter(isGuess).length, sure = problems.length - guesses;
  return [sure ? `오류 ${sure}개` : '', guesses ? `오류로 짐작 ${guesses}개` : ''].filter(Boolean).join(' · ');
}

/** 화면 읽기 프로그램이 읽을 카드 한 줄 */
export function cardLabel(s: GraphScreen, root: boolean, mark?: ScreenMark, problem = ''): string {
  const left = untried(s).length;
  return [`${s.id} ${screenName(s)}`, root ? '시작 화면' : '', mark?.result ? `테스트 ${mark.result.label}` : '', mark?.impact ? `변경 영향 ${IMPACT_LABEL[mark.impact.level]}` : '', mark?.compare?.label ?? '', problem, left ? `미시도 ${left}${s.outOfReach ? ', 지금은 할 수 없음' : ''}` : ''].filter(Boolean).join(', ');
}
