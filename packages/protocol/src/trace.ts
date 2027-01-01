// 트레이스 형식(studio-2 02, protocol 로 옮김 console-trace 01): 시도 하나의 스텝·스텝 뒤 화면·act 턴. 러너가 쓰고 Studio Trace Viewer·Console 이 읽는다(같은 닫힌 검증기).
// 파일: <dir>/<runId>/<attemptId>/trace.json + NNN.png(스크린샷) + NNN.tree.json(가린 트리 { root, atomic }, 실패한 스텝이면 그때 앞에 있던 앱 app 도).
import { ATTEMPT_RESULTS, type AttemptResult } from './status.ts';
import { STEP_KINDS, type StepKind } from './events.ts';

export const TRACE_SCHEMA = 1;
/** 언제 남기나(console-trace 02): 끔 · 실패한 시도만(failed·blocked) · 모든 시도. 노드 --trace 와 Cycle suite.trace 가 같은 값 */
export const TRACE_MODES = ['off', 'on-failure', 'on'] as const;
export type TraceMode = (typeof TRACE_MODES)[number];
/** 한 스텝의 act 턴 상한·글자 상한(트레이스가 끝없이 커지지 않게) */
export const TRACE_LIMITS = { turns: 60, text: 300, error: 2000 } as const;

export interface TraceRect { x: number; y: number; width: number; height: number }
/** 턴 하나의 시간 분해(ms). 거부된 턴은 거부된 단계까지 */
export interface TurnTiming {
  /** 화면을 읽어 모델에 물을 준비까지. Incident 의 결정적 복구 포함 */
  observeMs: number;
  /** 모델의 답을 기다린 시간. 앞 답에 이어서 부른 호출이면 0 */
  modelMs: number;
  /** 답을 받은 뒤 실행 전까지: 호출 검사와 안전망의 재관찰 */
  guardMs: number;
  /** 엔진의 액션(위치 확인·전환 대기 포함) */
  performMs: number;
  /** 이 턴에 기기에 화면을 물은 횟수(엔진이 셀 때만) */
  reads?: number;
}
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
  timing?: TurnTiming;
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
const timing = (v: unknown) => {
  const errors: string[] = [];
  return closed(v, { observeMs: [true, int], modelMs: [true, int], guardMs: [true, int], performMs: [true, int], reads: [false, int] }, 'timing', errors) && errors.length === 0;
};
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
        guard: [false, (v) => v === 'gone' || v === 'ambiguous' || v === 'covered'], retargeted: [false, str], timing: [false, timing],
      }, `steps[${i}].turns[${j}]`, errors));
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as Trace };
}

/** control-plane 에 올리는 트레이스 파일의 아티팩트 키(console-trace 01): `<attemptId>.<파일>` — 키에 `/` 가 없어 시도 폴더를 앞붙이로 */
export function traceArtifactKey(attemptId: string, file: string): string {
  if (!fileName(file) || !/^[\w-]{1,64}$/.test(attemptId)) throw new Error(`트레이스 파일 키로 쓸 수 없음: ${attemptId} / ${file}`);
  return `${attemptId}.${file}`;
}
/** 키 → 시도·파일. 트레이스 키 모양이 아니면 undefined */
export function traceFileOfKey(key: string): { attemptId: string; file: string } | undefined {
  const i = key.indexOf('.');
  if (i <= 0) return undefined;
  const attemptId = key.slice(0, i), file = key.slice(i + 1);
  return /^[\w-]{1,64}$/.test(attemptId) && fileName(file) ? { attemptId, file } : undefined;
}
