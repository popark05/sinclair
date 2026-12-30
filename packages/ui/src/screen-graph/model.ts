// 화면 그래프를 그리는 데 필요한 말과 찾기. 그래프 안의 글자는 시험 대상 앱에서 온 것이라 늘 글자로만 그린다.
import { OUTSIDE_APP, type GraphAction, type GraphMove, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';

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

export function actionLabel(a: GraphAction): string {
  if (a.tool === 'back') return '뒤로';
  if (a.tool === 'type') return `입력: ${a.text ?? ''}`;
  if (a.tool === 'scroll') return `스크롤: ${a.label.replace(/^scroll /, '')}`;
  return a.label || '(이름 없음)';
}

export interface DrawnMove { move: GraphMove; action: GraphAction }
/** 이동에 그 조작을 붙인다. 형식이 이미 확인된 그래프라 조작은 늘 있다 */
export function movesOf(graph: ScreenGraph): DrawnMove[] {
  const actions = new Map(graph.screens.map((s) => [s.id, new Map(s.actions.map((a) => [a.id, a]))]));
  return graph.moves.flatMap((move) => { const action = actions.get(move.from)?.get(move.action); return action ? [{ move, action }] : []; });
}
export const leavesApp = (graph: ScreenGraph): boolean => graph.moves.some((m) => m.to === OUTSIDE_APP);

/** 화면 읽기 프로그램이 읽을 카드 한 줄 */
export function cardLabel(s: GraphScreen, root: boolean, mark?: ScreenMark): string {
  const left = untried(s).length;
  return [`${s.id} ${screenName(s)}`, root ? '시작 화면' : '', mark?.result ? `테스트 ${mark.result.label}` : '', mark?.impact ? `변경 영향 ${IMPACT_LABEL[mark.impact.level]}` : '', mark?.compare?.label ?? '', left ? `미시도 ${left}` : ''].filter(Boolean).join(', ');
}
