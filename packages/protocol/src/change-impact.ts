// 변경 영향(spec 0010): 바뀐 코드가 어느 화면에 닿을 수 있는지와 그 근거. graph-impact 가 쓰고 그래프 화면·Studio·재검증이 읽는다.
// 화면은 화면 그래프(spec 0007)의 id 로 가리킨다. 어느 그래프로 만들었는지는 파일이 놓인 폴더가 정한다.
import { SCREEN_ID } from './screen-graph.ts';

export const CHANGE_IMPACT_SCHEMA = 'ci-1';
/** 앞이 더 확실하다. high: 바뀐 파일의 글자가 그 화면에 있다. medium: 같은 모듈의 글자가 있거나 화면을 감싸는 앱 모듈의 변경. low: 이 모듈을 쓰는 다른 모듈의 화면이거나 흔한 단어 하나뿐 */
export const IMPACT_LEVELS = ['high', 'medium', 'low'] as const;
export type ImpactLevel = (typeof IMPACT_LEVELS)[number];
export const CHANGE_IMPACT_LIMITS = { files: 50_000, screens: 2000, reasons: 50_000, evidence: 10_000, text: 4000 } as const;

export interface ImpactReason {
  /** 바뀐 파일(리포 기준 상대 경로) */
  file: string;
  /** 파일이 든 모듈(Gradle 모듈 `feature:settings`, Swift 타깃 `Shop`·폴더 `App/Orders`) */
  module: string;
  level: ImpactLevel;
  /** 코드와 화면 양쪽에서 찾은 글자 */
  evidence: string[];
  /** 바뀐 모듈을 쓰는, 이 화면의 모듈 */
  via?: string;
  /** 모든 화면을 감싸는 앱 모듈의 변경 */
  shell?: true;
  /** 근거가 여러 화면에 있는 단어 하나뿐 */
  weak?: true;
  /** 앱 모듈의 변경이고 근거는 바뀐 줄 밖에 있다 */
  untouched?: true;
  /** 바뀐 줄의 글자는 다른 화면에 있고, 이 화면에는 같은 파일의 다른 글자가 있다 */
  beside?: true;
}

export interface ImpactedScreen {
  id: string;
  title: string;
  level: ImpactLevel;
  /** 확실한 것부터 */
  reasons: ImpactReason[];
  /** 시작 화면에서 가는 조작들의 이름. 시작 화면이면 비어 있다 */
  path: string[];
  /** 기록된 길이 있는가 */
  reachable: boolean;
}

export interface ChangeImpact {
  schema: typeof CHANGE_IMPACT_SCHEMA;
  base: string;
  head: string;
  changed: string[];
  /** 확실한 것부터 */
  screens: ImpactedScreen[];
  /** 어느 화면과도 잇지 못한 소스: 사람이 봐야 한다 */
  unmapped: string[];
  /** 앱에 들어가지 않는 것(테스트·문서·CI) */
  ignored: string[];
  /** 빌드 설정의 변경: 하나라도 있으면 모든 화면을 확인한다 */
  wholeApp: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= CHANGE_IMPACT_LIMITS.text;
const texts = (v: unknown, max: number): boolean => Array.isArray(v) && v.length <= max && v.every(text);
const level = (v: unknown): boolean => (IMPACT_LEVELS as readonly unknown[]).includes(v);

function keys(v: Record<string, unknown>, allowed: readonly string[], at: string, errors: string[]): void {
  for (const k of Object.keys(v)) if (!allowed.includes(k)) errors.push(`${at}${at ? '.' : ''}${k}: 모르는 필드`);
}

function checkReason(r: unknown, at: string, errors: string[]): void {
  if (!isRecord(r)) { errors.push(`${at}: 객체여야 함`); return; }
  keys(r, ['file', 'module', 'level', 'evidence', 'via', 'shell', 'weak', 'untouched', 'beside'], at, errors);
  for (const k of ['file', 'module'] as const) if (!text(r[k]) || !r[k]) errors.push(`${at}.${k}: 비어 있지 않은 문자열이어야 함`);
  if (!level(r.level)) errors.push(`${at}.level: ${IMPACT_LEVELS.join('|')} 중 하나여야 함`);
  if (!texts(r.evidence, CHANGE_IMPACT_LIMITS.evidence)) errors.push(`${at}.evidence: 문자열 배열이어야 함`);
  if (r.via !== undefined && (!text(r.via) || !r.via)) errors.push(`${at}.via: 비어 있지 않은 문자열이어야 함`);
  for (const k of ['shell', 'weak', 'untouched', 'beside'] as const) if (r[k] !== undefined && r[k] !== true) errors.push(`${at}.${k}: true 이거나 없어야 함`);
}

export type ChangeImpactParse = { ok: true; value: ChangeImpact } | { ok: false; errors: string[] };

/** 닫힌 검사: 모르는 필드와 값을 거부한다. 화면이 그래프에 있는지는 그래프를 가진 쪽이 본다 */
export function parseChangeImpact(input: unknown): ChangeImpactParse {
  if (!isRecord(input)) return { ok: false, errors: ['변경 영향은 객체여야 함'] };
  if (input.schema !== CHANGE_IMPACT_SCHEMA) return { ok: false, errors: [`schema: ${CHANGE_IMPACT_SCHEMA} 이어야 함`] };
  const errors: string[] = [];
  keys(input, ['schema', 'base', 'head', 'changed', 'screens', 'unmapped', 'ignored', 'wholeApp'], '', errors);
  for (const k of ['base', 'head'] as const) if (!text(input[k]) || !input[k]) errors.push(`${k}: 비어 있지 않은 문자열이어야 함`);
  for (const k of ['changed', 'unmapped', 'ignored', 'wholeApp'] as const) if (!texts(input[k], CHANGE_IMPACT_LIMITS.files)) errors.push(`${k}: ${CHANGE_IMPACT_LIMITS.files}개 이하의 문자열 배열이어야 함`);
  if (!Array.isArray(input.screens) || input.screens.length > CHANGE_IMPACT_LIMITS.screens) errors.push(`screens: ${CHANGE_IMPACT_LIMITS.screens}개 이하의 배열이어야 함`);
  else {
    const ids = new Set<unknown>();
    input.screens.forEach((s: unknown, i) => {
      const at = `screens[${i}]`;
      if (!isRecord(s)) { errors.push(`${at}: 객체여야 함`); return; }
      keys(s, ['id', 'title', 'level', 'reasons', 'path', 'reachable'], at, errors);
      if (typeof s.id !== 'string' || !SCREEN_ID.test(s.id)) errors.push(`${at}.id: 화면 id 여야 함`);
      if (ids.has(s.id)) errors.push(`${at}.id: 같은 화면이 둘: ${String(s.id)}`);
      ids.add(s.id);
      if (!text(s.title)) errors.push(`${at}.title: 문자열이어야 함`);
      if (!level(s.level)) errors.push(`${at}.level: ${IMPACT_LEVELS.join('|')} 중 하나여야 함`);
      if (!Array.isArray(s.reasons) || !s.reasons.length || s.reasons.length > CHANGE_IMPACT_LIMITS.reasons) errors.push(`${at}.reasons: 근거가 하나는 있어야 함`);
      else s.reasons.forEach((r, j) => checkReason(r, `${at}.reasons[${j}]`, errors));
      if (!texts(s.path, CHANGE_IMPACT_LIMITS.screens)) errors.push(`${at}.path: 문자열 배열이어야 함`);
      if (typeof s.reachable !== 'boolean') errors.push(`${at}.reachable: 불리언이어야 함`);
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as ChangeImpact };
}
