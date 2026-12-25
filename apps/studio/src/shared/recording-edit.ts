// 녹화 편집 모델(recording-edit 04): Studio 녹화 탭이 항목을 고치는 순수 함수들. 원본은 건드리지 않고 새 항목을 돌려준다.
// 저장 전 계약 검사는 작업 프로세스가 한 번 더 한다(saveEditedRecording). 메인 프로세스는 이 모듈을 쓰지 않는다(렌더러 전용).
import { actionSummary, type CacheEntry, type CacheTarget } from '@sinclair/protocol';

const clone = (e: CacheEntry): CacheEntry => structuredClone(e);

export function removeAction(e: CacheEntry, index: number): CacheEntry {
  const next = clone(e);
  next.actions.splice(index, 1);
  return next;
}

/** 대상 기술자 고치기: 빈 칸(label·testId·placeholder)은 뺀다, 역할은 비울 수 없다. 요약은 녹화 때와 같은 규칙으로 다시 */
export function setTarget(e: CacheEntry, index: number, patch: Partial<CacheTarget>): CacheEntry {
  const next = clone(e);
  const a = next.actions[index];
  if (!a?.target) throw new Error('대상이 없는 스텝(back)');
  const merged = { ...a.target, ...patch };
  if (!merged.role?.trim()) throw new Error('역할은 비울 수 없음');
  const target: CacheTarget = { role: merged.role.trim(), ...(['label', 'testId', 'placeholder'] as const).reduce<Partial<CacheTarget>>((o, k) => (merged[k]?.trim() ? { ...o, [k]: merged[k]!.trim() } : o), {}), ...(merged.near ? { near: merged.near } : {}) };
  a.target = target;
  a.summary = actionSummary(a);
  return next;
}

export function setText(e: CacheEntry, index: number, text: string): CacheEntry {
  const next = clone(e);
  const a = next.actions[index];
  if (a?.tool !== 'type') throw new Error('입력 글자는 type 스텝에만');
  a.text = text;
  return next;
}

export function removeAnchor(e: CacheEntry, which: 'anchors' | 'gone', index: number): CacheEntry {
  const next = clone(e);
  const list = next.end[which];
  if (!list) return next;
  list.splice(index, 1);
  if (which === 'gone' && list.length === 0) delete next.end.gone;
  return next;
}

/** 대상 한 줄: 역할 "이름" 또는 역할 [placeholder], testId 가 있으면 뒤에 */
export function describeTarget(t: CacheTarget): string {
  return `${t.role}${t.label ? ` "${t.label}"` : t.placeholder ? ` [${t.placeholder}]` : ''}${t.near ? ` ("${t.near.label}" 옆)` : ''}${t.testId ? ` · ${t.testId}` : ''}`;
}
