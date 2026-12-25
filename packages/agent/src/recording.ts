// 녹화 캐시(recording-cache 01): 성공한 act 가 실제로 한 액션을 재생할 수 있는 기술자로 남긴다.
// ref·위치는 화면마다 바뀌므로 넣지 않고, 정체 필드(역할·이름 또는 글자·testId·placeholder)만. 재생은 이 필드가 모두 같은 노드가 정확히 하나일 때만 실행한다.
import { CACHE_LIMITS, findNear, type CacheAction, type CacheEnd, type CacheGapReason, type CacheTarget, type SemanticNode } from '@sinclair/protocol';
import type { TargetDescriptor } from './relocate.ts';

const labelOf = (n: SemanticNode): string | undefined => n.name ?? n.text;
const EDITABLE = new Set(['textbox', 'searchbox', 'combobox']);

/**
 * 녹화·재생이 같은 규칙으로 쓰는 대상 라벨: 이름, 없으면 글자, 그것도 없으면 첫 자손의 글자(문서 순서).
 * 이름 없는 줄 버튼(검색 기록 줄처럼 글자를 자식으로 가진 것)이 testId 만으로는 여럿이라 재생이 애매해지는 것을 막는다(2026-11-14 실기기 YouTube).
 */
export function cacheLabelOf(n: SemanticNode): string | undefined {
  // 입력창의 글자는 담긴 내용이지 정체가 아니다(재생 때 직전 검색어가 남아 있기도 하다 — 2026-11-14 실기기 YouTube): 이름만
  if (EDITABLE.has(n.role)) return n.name;
  const own = labelOf(n);
  if (own) return own;
  for (const c of n.children ?? []) { const d = cacheLabelOf(c); if (d) return d; }
  return undefined;
}

/** 녹화 기술자: 그 노드의 역할·라벨(cacheLabelOf)·testId·placeholder */
export function cacheTargetOf(n: SemanticNode): CacheTarget {
  return toCacheTarget({ role: n.role, ...(cacheLabelOf(n) ? { label: cacheLabelOf(n)!.slice(0, CACHE_LIMITS.label) } : {}), ...(n.testId ? { testId: n.testId } : {}), ...(n.placeholder ? { placeholder: n.placeholder } : {}) });
}

export function toCacheTarget(d: Pick<TargetDescriptor, 'role' | 'label' | 'testId' | 'placeholder'>): CacheTarget {
  return { role: d.role, ...(d.label ? { label: d.label } : {}), ...(d.testId ? { testId: d.testId } : {}), ...(d.placeholder ? { placeholder: d.placeholder } : {}) };
}

// 재생 보고의 한 줄 요약은 녹화 형식의 일부라 protocol(recording-edit 04 — Studio 편집기가 고친 대상의 요약을 같은 규칙으로 다시 만든다)
export { actionSummary } from '@sinclair/protocol';

/** 같은 기술자의 노드가 여럿일 때 같은 행의 글자로 좁힌다. 목표에 나온 글자를 먼저 쓰고, 실행마다 바뀌거나 가림에 걸리는 글자는 쓰지 않는다. 가를 수 없으면 undefined */
export function narrowByNear(t: CacheTarget, root: SemanticNode, ref: string, matches: readonly SemanticNode[], goal: string, hide: (s: string) => string): CacheTarget | undefined {
  const near = findNear(root, ref, matches.filter((m) => m.ref !== ref).map((m) => m.ref), { usable: (l) => l.length <= CACHE_LIMITS.label && !isVolatileLabel(l) && hide(l) === l, prefer: (l) => goal.includes(l) });
  return near ? { ...t, near } : undefined;
}

/** 기술자가 가림(비밀값·개인정보)에 걸리는가 — 걸리면 그 녹화는 저장하지 않는다(가린 글자로는 재생할 수 없고, 원문은 저장소에 남기지 않는다) */
export function targetLeaks(t: CacheTarget, hide: (s: string) => string): boolean {
  return [t.label, t.testId, t.placeholder, t.near?.label].some((v) => v !== undefined && hide(v) !== v);
}

/**
 * 실행마다 바뀌는 글자인가(recording-cache 10): 끝 anchor·gone 으로 쓰면 다음 실행에 어긋나 재생이 헛되이 이어받기로 간다.
 * 숫자 두 자리 이상(시각·개수·날짜), 한 자리라도 단위가 붙은 상대 시간·날짜·개수(`5분 전`, `3건`, `5월`), 숫자 없는 상대 표현(`방금`, `어제`)과 영어 대응.
 * 정적 라벨까지 일부 거를 수 있지만(`1일 배송`) 안전한 쪽이다 — anchor 가 줄 뿐 틀린 통과는 없다.
 */
const VOLATILE_WORDS = /^(방금( 전)?|어제|오늘|내일|그저께|모레|이번 주|지난 주|다음 주|just now|yesterday|today|tomorrow)$/i;
const VOLATILE_PATTERNS: readonly RegExp[] = [
  /\d{2,}/,
  /^\d+$/, // 숫자만 있는 라벨: 배지 개수(실기기 iPhone 설정의 `2`·`1`, recording-cache 12)
  /\d\s*(초|분|시간|일|주|개월|달|년)\s*전/,
  /\d\s*(건|개|명|회|곡|편|장|월|일|년|시|분|초)/,
  /\d:\d{2}/,
  /\d\s*(am|pm)\b/i,
  /\bago\b/i,
  /\d\s*\+/, // 배지 개수 `9+`(실기기 YouTube 의 알림 아이콘, recording-cache 12)
  /[,·(]\s*\d+\)?\s*$/, // 이름 끝에 붙는 개수 `알림, 3` `채팅 (2)`
  /\d\s*(results?|items?|matches|files?|selected|unread|new)\b/i,
];
export function isVolatileLabel(label: string): boolean {
  const t = label.trim();
  return VOLATILE_WORDS.test(t) || VOLATILE_PATTERNS.some((re) => re.test(t));
}

const key = (n: SemanticNode): string => `${n.role}|${labelOf(n) ?? ''}|${n.testId ?? ''}`;
function* walk(n: SemanticNode): Generator<SemanticNode> { yield n; for (const c of n.children ?? []) yield* walk(c); }

/**
 * 끝 anchor: 결과 화면에 새로 나타난(시작 화면에 없던) 이름 있는 노드, 문서 순서로 최대 8개.
 * 바뀌는 글자(isVolatileLabel — 시각·개수·날짜·상대 시간), 가림에 걸리는 글자, secure 노드, 결과 화면에서 같은 기술자가 둘 이상인 노드는 뺀다(재생 확인이 흔들리지 않게).
 */
export function endAnchors(start: SemanticNode | undefined, end: SemanticNode, hide: (s: string) => string): CacheTarget[] {
  const before = new Set(start ? [...walk(start)].map(key) : []);
  const counts = new Map<string, number>();
  for (const n of walk(end)) counts.set(key(n), (counts.get(key(n)) ?? 0) + 1);
  const out: CacheTarget[] = [];
  for (const n of walk(end)) {
    const label = labelOf(n);
    if (!label || n.states?.secure || before.has(key(n)) || counts.get(key(n))! > 1) continue;
    if (isVolatileLabel(label) || label.length > CACHE_LIMITS.label || hide(label) !== label) continue;
    const t = toCacheTarget({ role: n.role, label, ...(n.testId ? { testId: n.testId } : {}) });
    if (targetLeaks(t, hide)) continue;
    out.push(t);
    if (out.length >= CACHE_LIMITS.anchors) break;
  }
  return out;
}

/**
 * 사라진 노드(recording-cache 09): 시작 화면에 있었고 끝 화면에서 사라진 이름 있는 노드, 문서 순서로 최대 8개.
 * 삭제·닫기 스텝은 새로 나타나는 것이 없어 endAnchors 가 비므로, 재생이 '그 일이 다시 일어났다' 를 이것으로 확인한다.
 * 끝 화면에 같은 기술자가 하나라도 남아 있으면 사라진 것이 아니다(같은 모양 둘 중 하나만 지운 경우). 입력칸은 이름이 정체라 담긴 글자가 바뀌어도 그대로다.
 * endAnchors 와 같이 바뀌는 값(숫자 두 자리 이상)·가림에 걸리는 글자·secure 노드는 뺀다.
 */
export function goneAnchors(start: SemanticNode | undefined, end: SemanticNode, hide: (s: string) => string): CacheTarget[] {
  if (!start) return [];
  const atEnd = new Set([...walk(end)].map((n) => JSON.stringify(cacheTargetOf(n))));
  const out: CacheTarget[] = [];
  const seen = new Set<string>();
  for (const n of walk(start)) {
    const own = labelOf(n);
    if (!own || n.states?.secure) continue;
    const t = cacheTargetOf(n);
    const k = JSON.stringify(t);
    if (!t.label || atEnd.has(k) || seen.has(k)) continue;
    if (isVolatileLabel(t.label) || hide(t.label) !== t.label || targetLeaks(t, hide)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= CACHE_LIMITS.anchors) break;
  }
  return out;
}

/**
 * act 가 남긴 녹화. actions 는 실행한 툴 호출 전부(Studio 내보내기가 턴과 순서로 짝짓는다).
 * gap 은 이번 실행의 값을 입력한 첫 액션의 자리와 이유(recording-cache 08) — 항목으로 쓸 때는 cacheableRecording 으로 자른다.
 */
export interface ActRecording { actions: CacheAction[]; end: CacheEnd; gap?: { at: number; reason: CacheGapReason } }

/**
 * 저장소 항목이 될 앞부분. gap 이 없으면 그대로. 있으면 gap 앞 액션만 남기고 끝 anchor 는 비운다(끝까지 가지 않는다) —
 * 재생은 앞 액션을 하고 그 자리에서 이어받는다. 첫 액션이 gap 이면 재생할 것이 없어 undefined(녹화하지 않는다).
 */
export function cacheableRecording(rec: ActRecording): { actions: CacheAction[]; end: CacheEnd; gap?: { reason: CacheGapReason } } | undefined {
  if (!rec.gap) return { actions: rec.actions, end: rec.end };
  if (rec.gap.at <= 0) return undefined;
  return { actions: rec.actions.slice(0, rec.gap.at), end: { anchors: [] }, gap: { reason: rec.gap.reason } };
}
