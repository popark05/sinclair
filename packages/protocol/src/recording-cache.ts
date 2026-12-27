// 녹화 캐시 계약(recording-cache 01): agent.act 가 실제로 한 액션을 의미 기술자로 기록한 항목과 저장소.
// 러너가 쓰고 읽으며, control-plane 은 공유 저장소로 같은 검증기를 쓴다. 기술자에는 화면마다 바뀌는 ref·위치를 넣지 않는다.

import { MAX_NEAR_OFFSET, MAX_NEAR_UP, type NearLabel } from './engine.ts';

export const CACHE_SCHEMA = 'rc-1';
/** 저장소 키: 키 필드의 canonical JSON sha256(64자 소문자 16진수). 파일 이름·URL 경로로 그대로 쓴다 */
export const CACHE_KEY = /^[0-9a-f]{64}$/;
export const CACHE_LIMITS = { actions: 50, text: 4096, label: 300, summary: 300, anchors: 8, bytes: 64 * 1024, edits: 20 } as const;
export const CACHE_TOOLS = ['tap', 'type', 'clear', 'submit', 'scroll', 'scroll_to', 'back', 'enter_secret'] as const;
/** enter_secret 의 글자: 비밀값 자리표시 하나뿐(실제 값이 녹화에 들어가지 않게) */
export const SECRET_PLACEHOLDER_ONLY = /^\{\{secret:[A-Z][A-Z0-9_]{0,63}\}\}$/;
export type CacheTool = (typeof CACHE_TOOLS)[number];

/** 재생이 다시 찾을 대상. 정체 필드만(역할·이름 또는 글자·testId·placeholder) */
export interface CacheTarget { role: string; label?: string; testId?: string; placeholder?: string;
  /** 녹화한 화면에 같은 모양이 여럿이었을 때만: 같은 행의 글자(액션 대상에만) */
  near?: NearLabel }
export interface CacheAction {
  tool: CacheTool;
  /** back·scroll_to 말고는 필수(scroll_to 의 대상은 녹화한 순간 화면에 없었다) */
  target?: CacheTarget;
  /** type 의 글자(비밀값은 자리표시({{secret:이름}})로만), scroll_to 의 찾을 글자 */
  text?: string;
  /** scroll·scroll_to 방향 */
  direction?: 'up' | 'down';
  /** 사람이 읽는 한 줄(재생 보고·이어받기 안내) */
  summary: string;
}
/**
 * 이번 실행의 값이라 재생하지 못하는 입력의 이유(recording-cache 08):
 * - whole-node: 화면의 어떤 노드가 말한 글자 전체와 같다(읽어서 옮긴 값)
 * - minted-token: 코드·참조번호처럼 숫자가 든 한 덩어리가 화면에 한 단어로 보였다
 * - date: 날짜·시각(모델이 오늘을 기준으로 셈한 값)
 * - pixels: 모델이 스크린샷을 받았고, 값이 목표에 적힌 것이 아니다(그림에서 읽었을 수 있다)
 * - visual-target: 값이 아니라 대상이다 — 트리에 없어 그림의 좌표로 눌렀다(screen-vision 08). 좌표는 저장하지 않는다
 * 옛 버전은 모르는 이유를 녹화 없음으로 읽는다: 이유를 더하면 control-plane 을 노드보다 먼저 배포한다
 */
export const CACHE_GAP_REASONS = ['whole-node', 'minted-token', 'date', 'pixels', 'visual-target'] as const;
export type CacheGapReason = (typeof CACHE_GAP_REASONS)[number];
/** 사람에게 보일 이유(재생 보고·이어받기 안내·Studio 가 같은 말을 쓴다) */
export function gapText(reason: CacheGapReason): string {
  return reason === 'visual-target' ? '트리에 없어 그림으로 찾아야 하는 대상' : `이번 실행의 값(${reason})`;
}

/**
 * 재생 끝 확인의 근거(결과 화면 기준).
 * - anchors: 새로 나타난 이름 있는 노드(재생 뒤 과반이 보여야 한다)
 * - gone: 시작 화면에 있었다가 사라진 이름 있는 노드(recording-cache 09 — 삭제·닫기 스텝은 새로 나타난 것이 없다). 재생 뒤 과반이 다시 사라져야 한다
 */
export interface CacheEnd { anchors: CacheTarget[]; gone?: CacheTarget[] }

export interface CacheEntry {
  schema: typeof CACHE_SCHEMA;
  createdAt: string;
  /** 출처(키가 아니다) */
  recordedBy: { agentId?: string; deviceModel?: string; model?: string };
  /** 재생 전제: 시작 화면의 foreground 앱 */
  start: { app?: string };
  actions: CacheAction[];
  /** 결과 화면에 새로 나타난 이름 있는 노드: 재생 뒤 모두 있어야 한다. gap 항목은 끝까지 가지 않으므로 비어 있다 */
  end: CacheEnd;
  /**
   * 있으면 이 항목은 act 의 앞부분뿐이다: 다음 액션이 이번 실행의 값(gap)을 입력해야 해서 거기서 끊었다.
   * 재생은 actions 를 하고 이어받는다(끝 확인 없음). 앞 액션 ≥1, end.anchors 비어 있음.
   */
  gap?: { reason: CacheGapReason };
  /** 찾기 정보(recording-edit 01): 키를 만든 값 그대로. 키(sha256)에서는 되찾을 수 없어 사람이 녹화를 찾으려면 필요하다. 옛 항목에는 없다 */
  about?: CacheAbout;
  /** 손으로 고친 이력(Studio, 최근 CACHE_LIMITS.edits 개). 노드의 새 녹화에는 없다 */
  edits?: CacheEdit[];
}

export interface CacheAbout { testId: string; engine: string; app: string; instruction: string; callIndex: number }
/** by 는 자기 신고 이름(control-plane 은 인증이 없다) */
export interface CacheEdit { at: string; by: string; reason: string }

/** 교체 가능한 저장소. read 는 계약을 통과한 항목만(못 읽거나 깨졌으면 undefined — 미스). 키 모양이 틀리면 던진다 */
export interface CacheStore {
  read(key: string): Promise<CacheEntry | undefined>;
  write(key: string, entry: CacheEntry): Promise<void>;
  delete(key: string): Promise<void>;
}

export function assertCacheKey(key: string): void {
  if (!CACHE_KEY.test(key)) throw new Error(`녹화 캐시 키는 64자 소문자 16진수여야 함: ${JSON.stringify(key.slice(0, 80))}`);
}

export type CacheEntryParse = { ok: true; value: CacheEntry } | { ok: false; errors: string[] };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): boolean => typeof v === 'string' && v.length <= max;

function checkTarget(t: unknown, at: string, errors: string[], allowNear = false): void {
  if (!isRecord(t)) { errors.push(`${at}: 객체여야 함`); return; }
  for (const k of Object.keys(t)) if (!['role', 'label', 'testId', 'placeholder', ...(allowNear ? ['near'] : [])].includes(k)) errors.push(`${at}.${k}: 모르는 필드`);
  if (allowNear && t.near !== undefined) {
    const n = t.near;
    if (!isRecord(n) || Object.keys(n).some((k) => !['label', 'up', 'offset'].includes(k)) || !str(n.label, CACHE_LIMITS.label) || !n.label || !Number.isInteger(n.up) || (n.up as number) < 1 || (n.up as number) > MAX_NEAR_UP
      || (n.offset !== undefined && (!Number.isInteger(n.offset) || n.offset === 0 || Math.abs(n.offset as number) > MAX_NEAR_OFFSET))) errors.push(`${at}.near: { label: 1~${CACHE_LIMITS.label}자, up: 1~${MAX_NEAR_UP}, offset?: ±1~${MAX_NEAR_OFFSET} } 이어야 함`);
  }
  if (typeof t.role !== 'string' || !t.role || t.role.length > CACHE_LIMITS.label) errors.push(`${at}.role: 비어 있지 않은 문자열이어야 함`);
  for (const k of ['label', 'testId', 'placeholder'] as const) if (t[k] !== undefined && !str(t[k], CACHE_LIMITS.label)) errors.push(`${at}.${k}: ${CACHE_LIMITS.label}자 이하 문자열이어야 함`);
}

/** 닫힌 검사: 모르는 필드·툴, 툴에 맞지 않는 인자, 상한을 거부한다 */
export function parseCacheEntry(input: unknown): CacheEntryParse {
  if (!isRecord(input)) return { ok: false, errors: ['항목은 객체여야 함'] };
  const errors: string[] = [];
  for (const k of Object.keys(input)) if (!['schema', 'createdAt', 'recordedBy', 'start', 'actions', 'end', 'gap', 'about', 'edits'].includes(k)) errors.push(`${k}: 모르는 필드`);
  if (input.about !== undefined) {
    if (!isRecord(input.about)) errors.push('about: 객체여야 함');
    else {
      for (const k of Object.keys(input.about)) if (!['testId', 'engine', 'app', 'instruction', 'callIndex'].includes(k)) errors.push(`about.${k}: 모르는 필드`);
      for (const k of ['testId', 'engine', 'instruction'] as const) if (!str(input.about[k], CACHE_LIMITS.text) || !(input.about[k] as string).length) errors.push(`about.${k}: 비어 있지 않은 문자열이어야 함`);
      if (!str(input.about.app, CACHE_LIMITS.label)) errors.push('about.app: 문자열이어야 함'); // 앱을 모르면 빈 문자열(키도 그렇다)
      if (!Number.isInteger(input.about.callIndex) || (input.about.callIndex as number) < 0) errors.push('about.callIndex: 0 이상의 정수여야 함');
    }
  }
  if (input.edits !== undefined) {
    if (!Array.isArray(input.edits)) errors.push('edits: 배열이어야 함');
    else if (input.edits.length > CACHE_LIMITS.edits) errors.push(`edits: ${CACHE_LIMITS.edits}개 이하여야 함`);
    else input.edits.forEach((e: unknown, i: number) => {
      if (!isRecord(e)) { errors.push(`edits[${i}]: 객체여야 함`); return; }
      for (const k of Object.keys(e)) if (!['at', 'by', 'reason'].includes(k)) errors.push(`edits[${i}].${k}: 모르는 필드`);
      for (const k of ['at', 'by', 'reason'] as const) if (!str(e[k], CACHE_LIMITS.label) || !(e[k] as string).trim()) errors.push(`edits[${i}].${k}: 비어 있지 않은 문자열이어야 함`);
    });
  }
  if (input.schema !== CACHE_SCHEMA) errors.push(`schema: ${CACHE_SCHEMA} 이어야 함`);
  if (typeof input.createdAt !== 'string') errors.push('createdAt: 문자열이어야 함');
  if (!isRecord(input.recordedBy)) errors.push('recordedBy: 객체여야 함');
  else for (const [k, v] of Object.entries(input.recordedBy)) if (!['agentId', 'deviceModel', 'model'].includes(k)) errors.push(`recordedBy.${k}: 모르는 필드`); else if (!str(v, CACHE_LIMITS.label)) errors.push(`recordedBy.${k}: 문자열이어야 함`);
  if (!isRecord(input.start)) errors.push('start: 객체여야 함');
  else for (const [k, v] of Object.entries(input.start)) if (k !== 'app') errors.push(`start.${k}: 모르는 필드`); else if (!str(v, CACHE_LIMITS.label)) errors.push('start.app: 문자열이어야 함');
  if (!Array.isArray(input.actions)) errors.push('actions: 배열이어야 함');
  else if (input.actions.length > CACHE_LIMITS.actions) errors.push(`actions: ${CACHE_LIMITS.actions}개 이하여야 함`);
  else input.actions.forEach((a: unknown, i: number) => {
    const at = `actions[${i}]`;
    if (!isRecord(a)) { errors.push(`${at}: 객체여야 함`); return; }
    for (const k of Object.keys(a)) if (!['tool', 'target', 'text', 'direction', 'summary'].includes(k)) errors.push(`${at}.${k}: 모르는 필드`);
    if (!(CACHE_TOOLS as readonly unknown[]).includes(a.tool)) { errors.push(`${at}.tool: ${CACHE_TOOLS.join('|')} 중 하나여야 함`); return; }
    if (a.tool === 'back' || a.tool === 'scroll_to') { if (a.target !== undefined) errors.push(`${at}.target: ${a.tool} 에는 없어야 함`); }
    else if (a.target === undefined) errors.push(`${at}.target: ${a.tool} 에는 필요함`);
    else checkTarget(a.target, `${at}.target`, errors, true);
    if (a.tool === 'type') { if (!str(a.text, CACHE_LIMITS.text)) errors.push(`${at}.text: ${CACHE_LIMITS.text}자 이하 문자열이어야 함`); }
    else if (a.tool === 'enter_secret') { if (typeof a.text !== 'string' || !SECRET_PLACEHOLDER_ONLY.test(a.text)) errors.push(`${at}.text: 비밀값 자리표시 하나({{secret:NAME}})여야 함`); }
    else if (a.tool === 'scroll_to') { if (!str(a.text, CACHE_LIMITS.label) || !(a.text as string).trim()) errors.push(`${at}.text: 찾을 글자(1~${CACHE_LIMITS.label}자)여야 함`); }
    else if (a.text !== undefined) errors.push(`${at}.text: type·enter_secret·scroll_to 에만 있음`);
    if (a.tool === 'scroll' || a.tool === 'scroll_to') { if (a.direction !== 'up' && a.direction !== 'down') errors.push(`${at}.direction: up|down 이어야 함`); }
    else if (a.direction !== undefined) errors.push(`${at}.direction: scroll·scroll_to 에만 있음`);
    if (!str(a.summary, CACHE_LIMITS.summary)) errors.push(`${at}.summary: ${CACHE_LIMITS.summary}자 이하 문자열이어야 함`);
  });
  if (!isRecord(input.end) || !Array.isArray(input.end.anchors)) errors.push('end: { anchors: [...] } 이어야 함');
  else {
    for (const k of Object.keys(input.end)) if (k !== 'anchors' && k !== 'gone') errors.push(`end.${k}: 모르는 필드`);
    if (input.end.anchors.length > CACHE_LIMITS.anchors) errors.push(`end.anchors: ${CACHE_LIMITS.anchors}개 이하여야 함`);
    else input.end.anchors.forEach((t: unknown, i: number) => checkTarget(t, `end.anchors[${i}]`, errors));
    if (input.end.gone !== undefined) {
      if (!Array.isArray(input.end.gone)) errors.push('end.gone: 배열이어야 함');
      else if (input.end.gone.length > CACHE_LIMITS.anchors) errors.push(`end.gone: ${CACHE_LIMITS.anchors}개 이하여야 함`);
      else input.end.gone.forEach((t: unknown, i: number) => checkTarget(t, `end.gone[${i}]`, errors));
    }
  }
  if (input.gap !== undefined) {
    if (!isRecord(input.gap)) errors.push('gap: { reason } 객체여야 함');
    else {
      for (const k of Object.keys(input.gap)) if (k !== 'reason') errors.push(`gap.${k}: 모르는 필드`);
      if (!(CACHE_GAP_REASONS as readonly unknown[]).includes(input.gap.reason)) errors.push(`gap.reason: ${CACHE_GAP_REASONS.join('|')} 중 하나여야 함`);
      if (Array.isArray(input.actions) && input.actions.length === 0) errors.push('gap: 앞 액션(actions)이 하나 이상 있어야 함 — 재생할 것이 없다');
      if (isRecord(input.end) && ((Array.isArray(input.end.anchors) && input.end.anchors.length > 0) || (Array.isArray(input.end.gone) && input.end.gone.length > 0))) errors.push('gap: end.anchors·end.gone 은 비어 있어야 함 — 끝까지 가지 않는다');
    }
  }
  if (!errors.length && JSON.stringify(input).length > CACHE_LIMITS.bytes) errors.push(`항목이 ${CACHE_LIMITS.bytes} 바이트를 넘음`);
  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as CacheEntry };
}

/** 메모리 저장소(단일 프로세스·테스트용, control-plane memory 모드). 항목은 JSON 문자열로 보관해 사본을 돌려준다 */
export interface MemoryCacheStore extends CacheStore { size(): number }
export function createMemoryCacheStore(): MemoryCacheStore {
  const entries = new Map<string, string>();
  return {
    async read(key) {
      assertCacheKey(key);
      const raw = entries.get(key);
      if (raw === undefined) return undefined;
      const parsed = parseCacheEntry(JSON.parse(raw));
      return parsed.ok ? parsed.value : undefined;
    },
    async write(key, entry) {
      assertCacheKey(key);
      const parsed = parseCacheEntry(entry);
      if (!parsed.ok) throw new Error(`녹화 캐시 항목이 계약을 통과하지 못함: ${parsed.errors.join('; ')}`);
      entries.set(key, JSON.stringify(entry));
    },
    async delete(key) { assertCacheKey(key); entries.delete(key); },
    size: () => entries.size,
  };
}

/** 재생 보고·이어받기 안내에 쓰는 한 줄(agent 가 녹화할 때, Studio 가 고친 대상으로 다시 만들 때). 입력 글자는 넣지 않는다(scroll_to 의 글자는 입력이 아니라 찾은 항목이다) */
export function actionSummary(a: Pick<CacheAction, 'tool' | 'target' | 'text' | 'direction'>): string {
  const t = a.target;
  const what = t ? `${t.role}${t.label ? ` "${t.label}"` : t.placeholder ? ` [${t.placeholder}]` : ''}${t.near ? ` ("${t.near.label}" 옆)` : ''}` : a.tool === 'scroll_to' ? `"${a.text ?? ''}"` : '';
  return `${a.tool}${what ? ` ${what}` : ''}${a.direction ? ` ${a.direction}` : ''}`.slice(0, CACHE_LIMITS.summary);
}
