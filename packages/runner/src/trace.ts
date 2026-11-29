// 트레이스 형식(studio-2 02): 시도 하나의 스텝·스텝 뒤 화면·act 턴. 러너가 쓰고 Studio Trace Viewer 가 읽는다(같은 닫힌 검증기).
// 파일: <dir>/<runId>/<attemptId>/trace.json + NNN.png(스크린샷) + NNN.tree.json(가린 트리 { root, atomic }).
import { ATTEMPT_RESULTS, STEP_KINDS, type AttemptResult, type StepKind } from '@sinclair/protocol';

export const TRACE_SCHEMA = 1;
/** 한 스텝의 act 턴 상한·글자 상한(트레이스가 끝없이 커지지 않게) */
export const TRACE_LIMITS = { turns: 60, text: 300, error: 2000 } as const;

export interface TraceRect { x: number; y: number; width: number; height: number }
export interface TraceTurn {
  tool?: string;
  /** 모델이 고른 대상(ref 모양일 때만) */
  ref?: string;
  result: 'ok' | 'rejected' | 'error';
  detail?: string;
  /** 이 턴 뒤 화면 변화 요약 */
  change?: string;
  guard?: 'gone' | 'ambiguous' | 'covered';
  retargeted?: string;
}
export interface TraceStep {
  index: number;
  kind: StepKind;
  instruction: string;
  durationMs: number;
  modelCalls: number;
  error?: string;
  cache?: string;
  /** 스텝 뒤 화면(이 폴더 안의 파일 이름) */
  screenshot?: string;
  tree?: string;
  /** locator 스텝이 조작한 노드의 자리(실행 전 화면 기준) */
  target?: TraceRect;
  /** act 의 턴 */
  turns?: TraceTurn[];
}
export interface Trace {
  schema: typeof TRACE_SCHEMA;
  runId: string;
  attemptId: string;
  testId: string;
  attemptNo: number;
  startedAt: string;
  result: AttemptResult;
  errorCode?: string;
  steps: TraceStep[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => typeof v === 'string';
const int = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
/** 이 폴더 안의 파일 이름만(경로 탈출 금지) */
const fileName = (v: unknown) => typeof v === 'string' && /^[\w.-]{1,64}$/.test(v) && !v.startsWith('.');

function closed(v: unknown, rules: Record<string, [boolean, (x: unknown) => boolean]>, at: string, errors: string[]): v is Record<string, unknown> {
  if (!isRecord(v)) { errors.push(`${at}: 객체여야 함`); return false; }
  for (const k of Object.keys(v)) if (!(k in rules)) errors.push(`${at}.${k}: 모르는 필드`);
  for (const [k, [required, check]] of Object.entries(rules)) {
    if (v[k] === undefined) { if (required) errors.push(`${at}.${k}: 필요함`); continue; }
    if (!check(v[k])) errors.push(`${at}.${k}: 형식이 틀림`);
  }
  return true;
}
const rect = (v: unknown) => isRecord(v) && ['x', 'y', 'width', 'height'].every((k) => typeof v[k] === 'number') && Object.keys(v).length === 4;

export function parseTrace(input: unknown): { ok: true; value: Trace } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (closed(input, {
    schema: [true, (v) => v === TRACE_SCHEMA], runId: [true, str], attemptId: [true, str], testId: [true, str], attemptNo: [true, (v) => int(v) && (v as number) >= 1],
    startedAt: [true, str], result: [true, (v) => (ATTEMPT_RESULTS as readonly unknown[]).includes(v)], errorCode: [false, str], steps: [true, Array.isArray],
  }, 'trace', errors) && Array.isArray(input.steps)) {
    input.steps.forEach((s, i) => {
      if (!closed(s, {
        index: [true, int], kind: [true, (v) => (STEP_KINDS as readonly unknown[]).includes(v)], instruction: [true, str], durationMs: [true, int], modelCalls: [true, int], error: [false, str], cache: [false, str],
        screenshot: [false, fileName], tree: [false, fileName], target: [false, rect], turns: [false, Array.isArray],
      }, `steps[${i}]`, errors)) return;
      if (Array.isArray(s.turns)) s.turns.forEach((t, j) => closed(t, {
        tool: [false, str], ref: [false, str], result: [true, (v) => v === 'ok' || v === 'rejected' || v === 'error'], detail: [false, str], change: [false, str],
        guard: [false, (v) => v === 'gone' || v === 'ambiguous' || v === 'covered'], retargeted: [false, str],
      }, `steps[${i}].turns[${j}]`, errors));
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as Trace };
}
