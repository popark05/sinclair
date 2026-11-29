// 녹화 라이브러리(recording-edit 02): 공유 녹화 캐시 + 사람이 쓰는 것 — 목록(찾기 정보 about 로), 키마다 바로 앞 모습 하나, 되돌리기.
// 쓰기·지우기 때 그때의 항목이 앞 모습이 된다(노드의 재녹화·실패 뒤 지움도 되돌릴 수 있다). 지운 키는 앞 모습이 있으면 목록에 deleted 로 남는다.
import { assertCacheKey, parseCacheEntry, type CacheAbout, type CacheEntry, type CacheStore } from '@sinclair/protocol';

export interface RecordingSummary {
  key: string;
  about?: CacheAbout;
  createdAt: string;
  /** 지금 모습(지웠으면 앞 모습)이 저장된 시각 */
  updatedAt: string;
  recordedBy: CacheEntry['recordedBy'];
  actions: number;
  gap: boolean;
  /** 손으로 고친 횟수(edits) */
  edits: number;
  /** 지금은 없고 앞 모습만 있다(되돌리면 되살아난다) */
  deleted: boolean;
  hasPrevious: boolean;
}
export interface RecordingListOptions { limit: number; /** about.app 과 같은 것만 */ app?: string; /** about.testId·instruction 부분 일치(대소문자 무시) */ q?: string }

export interface RecordingLibrary extends CacheStore {
  list(opts: RecordingListOptions): Promise<RecordingSummary[]>;
  /** 바로 앞 모습. 없으면 undefined */
  previous(key: string): Promise<CacheEntry | undefined>;
  /** 앞 모습 ↔ 지금(지웠으면 되살림). 앞 모습이 없으면 no-previous */
  restore(key: string): Promise<'restored' | 'no-previous'>;
}

export const summarize = (key: string, e: CacheEntry, updatedAt: string, deleted: boolean, hasPrevious: boolean): RecordingSummary => ({
  key, ...(e.about ? { about: e.about } : {}), createdAt: e.createdAt, updatedAt, recordedBy: e.recordedBy, actions: e.actions.length, gap: !!e.gap, edits: e.edits?.length ?? 0, deleted, hasPrevious,
});

/** 목록 거르기·정렬(두 저장소가 같은 규칙) */
export function selectSummaries(all: RecordingSummary[], opts: RecordingListOptions): RecordingSummary[] {
  const q = opts.q?.trim().toLowerCase();
  return all
    .filter((s) => (opts.app === undefined || s.about?.app === opts.app) && (!q || [s.about?.testId, s.about?.instruction].some((t) => t?.toLowerCase().includes(q))))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key))
    .slice(0, opts.limit);
}

const checked = (entry: CacheEntry): CacheEntry => {
  const parsed = parseCacheEntry(entry);
  if (!parsed.ok) throw new Error(`녹화 캐시 항목이 계약을 통과하지 못함: ${parsed.errors.join('; ')}`);
  return structuredClone(parsed.value);
};

export function createMemoryRecordingLibrary(now: () => string = () => new Date().toISOString()): RecordingLibrary {
  const current = new Map<string, { entry: CacheEntry; at: string }>();
  const previous = new Map<string, { entry: CacheEntry; at: string }>();
  const keep = (key: string): void => { const c = current.get(key); if (c) previous.set(key, { entry: c.entry, at: now() }); };
  return {
    async read(key) { assertCacheKey(key); const c = current.get(key); return c ? structuredClone(c.entry) : undefined; },
    async write(key, entry) { assertCacheKey(key); const e = checked(entry); keep(key); current.set(key, { entry: e, at: now() }); },
    async delete(key) { assertCacheKey(key); keep(key); current.delete(key); },
    async list(opts) {
      const all = [...current].map(([k, c]) => summarize(k, c.entry, c.at, false, previous.has(k)));
      for (const [k, p] of previous) if (!current.has(k)) all.push(summarize(k, p.entry, p.at, true, true));
      return selectSummaries(all, opts);
    },
    async previous(key) { assertCacheKey(key); const p = previous.get(key); return p ? structuredClone(p.entry) : undefined; },
    async restore(key) {
      assertCacheKey(key);
      const p = previous.get(key);
      if (!p) return 'no-previous';
      const c = current.get(key);
      if (c) previous.set(key, { entry: c.entry, at: now() }); else previous.delete(key);
      current.set(key, { entry: p.entry, at: now() });
      return 'restored';
    },
  };
}
