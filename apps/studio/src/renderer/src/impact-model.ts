// 변경 영향 탭의 말: 까닭, 단계, 견줄 커밋, 다시 확인한 화면의 판정.
import { SCREEN_VERDICTS, screenOfTest, type ImpactedScreen, type ImpactLevel, type ImpactReason, type RecheckMark, type ScreenRecheck, type ScreenVerdict } from '@sinclair/protocol';
import type { GraphSummaryView, ImpactRepoView, ImpactView, TestRunResultView } from '../../shared/studio-ipc.ts';
import type { Outcome } from './activity.tsx';
import { errorCodeText, RESULT_LABEL, whenText } from './labels.ts';
import { ROLE, withObject, withSubject } from './step-text.ts';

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

/** 판정의 이름과 표시. 다른 것은 잘못이 아니라 사람이 볼 것이다 */
export const VERDICTS: Readonly<Record<ScreenVerdict, { label: string; /** 세어서 말할 때 */ count: string; outcome: Outcome }>> = {
  changed: { label: '화면이 달라요', count: '다름', outcome: 'blocked' }, reworded: { label: '문구가 달라요', count: '문구 다름', outcome: 'blocked' }, blocked: { label: '못 갔어요', count: '못 감', outcome: 'fail' },
  unsure: { label: '확실하지 않아요', count: '확실하지 않음', outcome: 'skipped' }, same: { label: '같아요', count: '같음', outcome: 'ok' },
};
const quoted = (list: readonly string[]): string => list.map((w) => `‘${w}’`).join(', ');
/** 무엇이 달라졌는지, 왜 못 갔는지를 한 줄씩. nameOf 는 화면 흐름에서 보이는 그 화면의 이름 */
export function recheckLines({ why, missing, added, gone, fresh }: ScreenRecheck, nameOf: (screen: string) => string): string[] {
  const button = why && 'label' in why && why.label ? `‘${why.label}’ 버튼` : '버튼';
  const said = ((): string | undefined => {
    switch (why?.kind) {
      case undefined: return undefined;
      case 'gone': return `${button}이 없어서 가지 못했어요`;
      case 'disabled': return `${button}이 꺼져 있어서 가지 못했어요`;
      case 'many': return `${button}이 둘 이상이라 고르지 못했어요`;
      case 'stuck': return `${button}을 눌러도 화면이 넘어가지 않아요`;
      case 'left': return why.label ? `${button}을 누르니 앱 밖으로 나갔어요` : '앱이 열리지 않았어요';
      case 'elsewhere': return `${why.label ? `${button}을 누르니` : '앱을 켜니'} 기록과 달리 ‘${nameOf(why.screen)}’ 화면이 열렸어요. 앱에 남은 상태 때문일 수 있어요`;
      case 'crash': return '가는 길에 앱이 죽었어요';
      case 'loading': return '화면이 아직 불러오는 중이었어요';
      case 'alert': return `시스템 창이 가리고 있었어요: ${why.text}`;
    }
  })();
  return [said, missing.length ? `없어진 것: ${quoted(missing)}` : '', added.length ? `새로 생긴 것: ${quoted(added)}` : '', gone.length ? `없어진 문구: ${quoted(gone)}` : '', fresh.length ? `새 문구: ${quoted(fresh)}` : ''].filter((x): x is string => !!x);
}
/** 짚은 것의 이름: '‘검색’ 버튼', 버튼 밖의 글자면 '‘검색 결과’ 글자' */
const markName = ({ kind, label, role }: RecheckMark): string => { const noun = kind === 'gone' || kind === 'fresh' || kind !== 'pressed' && kind !== 'disabled' && kind !== 'many' && (role === 'text' || role === 'heading') ? '글자' : (role && ROLE[role]) || (role === 'text' ? '버튼' : '항목'); return label ? `‘${label}’ ${noun}` : `이름 없는 ${noun}`; };
/** 다른 곳 하나를 한 문장으로 */
export function markText(m: RecheckMark): string {
  const name = markName(m);
  switch (m.kind) {
    case 'missing': case 'gone': return `${withSubject(name)} 안 보여요`;
    case 'added': case 'fresh': return `${withSubject(name)} 새로 보여요`;
    case 'pressed': return `${withObject(name)} 눌러도 넘어가지 않아요`;
    case 'disabled': return `${withSubject(name)} 꺼져 있어요`;
    case 'many': return `이름이 같은 ${withSubject(name)} 또 있어요`;
  }
}
type Box = NonNullable<RecheckMark['box']>;
const meets = (a: Box | undefined, b: Box | undefined): boolean => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** 결론 한 줄 */
export function headline({ recheck, scenes, errorCode, error }: Pick<TestRunResultView, 'recheck' | 'scenes' | 'errorCode' | 'error'>, nameOf: (screen: string) => string): string {
  if (!recheck) return [errorCode && errorCodeText(errorCode), error?.split('\n')[0]].filter(Boolean).join('. ');
  if (recheck.verdict === 'same') return '탐색할 때와 같아요';
  const marks = scenes?.marks ?? [], said = recheckLines(recheck, nameOf);
  if (recheck.why || !marks.length) return said[0] ?? '탐색할 때와 달라요';
  const [a, b] = marks;
  if (marks.length === 1) return markText(a!);
  if (marks.length === 2 && a!.on === 'expected' && b!.on === 'actual' && a!.label && b!.label && meets(a!.box, b!.box)) return `‘${a!.label}’ 자리에 ${withSubject(markName(b!))} 보여요`;
  const names = [...new Set(marks.map((m) => m.label).filter(Boolean))];
  return `다른 곳이 ${marks.length}곳이에요${names.length ? `: ${quoted(names.slice(0, EVIDENCE))}${names.length > EVIDENCE ? ' 등' : ''}` : ''}`;
}
/** 왜 그런지. 바뀐 파일에 그 글자가 있을 때만 앱이 바뀐 것 같다고 말한다. 글자를 찾지 못했다고 안 바뀐 것은 아니다(짧은 글자와 여러 화면에 있는 글자는 찾지 않는다) */
export function whyText({ recheck, scenes }: Pick<TestRunResultView, 'recheck' | 'scenes'>, impacted: ReadonlyMap<string, ImpactedScreen>, nameOf: (screen: string) => string): { title: string; lines: string[] } | undefined {
  if (!recheck || recheck.verdict === 'same' || !scenes) return undefined;
  const { stops, at, marks } = scenes, target = nameOf(stops.at(-1)!.screen);
  const written = new Set([stops[at]!, stops.at(-1)!].flatMap((s) => impacted.get(s.screen)?.reasons ?? []).flatMap((r) => (r.level === 'high' && !r.shell && !r.untouched && !r.beside && !r.weak && !r.via ? r.evidence : [])));
  const found = [...new Set(marks.map((m) => m.label))].find((l) => written.has(l));
  const code = found ? [`바뀐 파일에 ‘${found}’ 글자가 있어요`] : [], unseen = at < stops.length - 1 ? [`‘${target}’ 화면은 아직 보지 못했어요`] : [];
  if (recheck.why?.kind === 'crash') return { title: '앱이 죽어서 더 가지 못했어요', lines: unseen };
  if (recheck.verdict === 'unsure') return { title: '앱 탓인지 확실하지 않아요', lines: [recheck.why?.kind === 'elsewhere' ? '로그인이나 고른 탭처럼 앱에 남은 상태 때문일 수 있어요' : '다시 테스트하면 달라질 수 있어요', ...unseen] };
  if (found) return { title: '앱이 바뀐 것 같아요', lines: [...code, ...unseen] };
  return { title: '왜 다른지는 확실하지 않아요', lines: ['앱이 바뀌었을 수도, 앱에 남은 상태나 내용 때문일 수도 있어요', ...unseen] };
}
/** 사람이 봐야 하는 결과인가 */
export const needsLook = ({ recheck, scenes, result }: Pick<TestRunResultView, 'recheck' | 'scenes' | 'result'>): boolean => !!scenes && (recheck ? recheck.verdict !== 'same' : result !== 'passed');
/** 끝난 실행 한 줄. 막힌 것(기기 탓)은 실패와 가르고, 그 밖에 판정이 없는 것(기한 탓)은 확실하지 않은 것이다. 판정이 하나도 없으면 undefined */
export function recheckSummary(tests: readonly TestRunResultView[]): string | undefined {
  if (!tests.some((t) => t.recheck)) return undefined;
  const isStuck = (t: TestRunResultView): boolean => !t.recheck && t.result === 'blocked', stuck = tests.filter(isStuck).length;
  const counts = SCREEN_VERDICTS.flatMap((v) => { const n = tests.filter((t) => !isStuck(t) && (t.recheck?.verdict ?? 'unsure') === v).length; return n ? [`${VERDICTS[v].count} ${n}`] : []; });
  const look = tests.some((t) => t.recheck?.verdict !== 'same');
  return `끝났어요: ${[...counts, ...(stuck ? [`${RESULT_LABEL.blocked} ${stuck}`] : [])].join(' · ')}${look ? '. 바꾼 대로인지 봐 주세요' : '. 모두 탐색할 때와 같아요'}`;
}
