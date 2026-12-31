// 변경 영향 탭의 말: 까닭, 단계, 견줄 커밋.
import { screenOfTest, type ImpactedScreen, type ImpactLevel, type ImpactReason } from '@sinclair/protocol';
import type { GraphSummaryView, ImpactRepoView, ImpactView, TestRunResultView } from '../../shared/studio-ipc.ts';
import { whenText } from './labels.ts';

/** 저장소를 기억하는 이름: 같은 앱도 Android 와 iPhone 의 저장소가 다르다 */
export const repoKey = (g: GraphSummaryView): string => `${g.platform}:${g.resume?.appId ?? g.app}`;

export type Group = ImpactLevel | 'rest';
export const GROUPS: ReadonlyArray<{ id: Group; title: string; why: string }> = [
  { id: 'high', title: '꼭 볼 화면', why: '바뀐 코드의 글자가 이 화면에 있어요' },
  { id: 'medium', title: '볼 화면', why: '바뀐 코드와 가까운 화면이에요' },
  { id: 'low', title: '여유가 있으면 볼 화면', why: '관련이 있을 수도 있어요' },
  { id: 'rest', title: '나머지 화면', why: '바뀐 코드와 이어지지는 않았지만 빌드 설정 때문에 함께 봐요' },
];

/** 까닭 하나에 적는 글자의 수 */
const EVIDENCE = 3;
export function reasonText(r: ImpactReason): string {
  const words = r.evidence.slice(0, EVIDENCE).map((e) => `‘${e}’`).join(', ');
  if (r.shell) return '모든 화면에 걸친 부분이 바뀌었어요';
  if (r.untouched) return `모든 화면에 걸친 부분이 바뀌었어요. 바뀐 줄 밖의 글자 ${words}`;
  if (r.beside) return `바뀐 줄은 다른 화면의 것이지만, 같은 파일의 글자가 여기에도 있어요: ${words}`;
  if (r.weak) return `여러 화면에 있는 말 하나만 같아요: ${words}`;
  if (r.via) return `바뀐 부분을 가져다 쓰는 화면이에요: ${words}`;
  return r.level === 'high' ? `바뀐 파일의 글자가 여기에 있어요: ${words}` : `바뀐 파일과 같은 묶음의 글자가 있어요: ${words}`;
}
/** 화면 하나의 까닭들, 확실한 것부터. 같은 파일에서 같은 묶음을 거친 것은 하나로 */
export function reasonsOf(s: ImpactedScreen | undefined): Array<{ file: string; text: string }> {
  const seen = new Set<string>();
  return (s?.reasons ?? []).flatMap((r) => { const k = JSON.stringify([r.file, r.via]); if (seen.has(k)) return []; seen.add(k); return [{ file: r.file, text: reasonText(r) }]; });
}

export const summaryText = ({ impact, check }: ImpactView): string => (!impact.changed.length ? '두 커밋 사이에 바뀐 파일이 없어요'
  : !check.length ? `바뀐 파일 ${impact.changed.length}개와 이어진 화면이 없어요` : `파일 ${impact.changed.length}개가 바뀌었어요. 확인할 화면은 ${check.length}개예요`);

/** 직접 적기를 고른 값. 커밋 이름은 빈칸을 담지 못해 겹치지 않는다 */
export const TYPED = '직접 적기';
/** 견줄 커밋의 처음 값: 화면 흐름을 만든 때의 커밋(짐작). 그 뒤로 커밋이 없으면 바로 앞 커밋 */
export const firstBase = (r: ImpactRepoView): string => (r.before && r.before.id !== r.head.id ? r.before.id : (r.commits[1]?.id ?? r.head.id));
export function baseOptions(r: ImpactRepoView): Array<{ value: string; label: string }> {
  const older = r.commits.filter((c) => c.id !== r.head.id), known = !r.before || r.commits.some((c) => c.id === r.before!.id);
  return [...older, ...(known ? [] : [r.before!])].map((c) => ({ value: c.id, label: `${c.id === r.before?.id ? '화면 흐름을 만든 때 · ' : ''}${c.subject || '(제목 없음)'} · ${whenText(c.at)} · ${c.id.slice(0, 7)}` })).concat({ value: TYPED, label: '브랜치나 커밋 이름을 직접 적기' });
}

/** 이번 실행의 결과를 화면별로 */
export const byScreen = (tests: readonly TestRunResultView[]): Map<string, TestRunResultView> => new Map(tests.flatMap((t) => { const at = screenOfTest(t.name); return at ? [[at.screen, t] as const] : []; }));
