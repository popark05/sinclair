// 녹화 편집(recording-edit 03): Studio 작업 프로세스가 control-plane 녹화 라이브러리를 다룬다 — 목록·열기·편집 저장(이력)·지우기·되돌리기,
// 그리고 지금 기기에서 재생(앱 처음부터 → replayRecording, 모델 없음). 저장 전 계약 검사로 깨진 녹화가 노드에 퍼지지 않게 한다.
import { CACHE_LIMITS, parseCacheEntry, type CacheEntry, type Engine } from '@sinclair/protocol';
import { replayRecording, SecretBox } from '@sinclair/agent';
import type { RecordingReplayView, RecordingSummaryView } from '../shared/studio-ipc.ts';

async function call(controlPlane: string, p: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try { res = await fetch(`${controlPlane.replace(/\/+$/, '')}${p}`, init); }
  catch (err) { throw new Error(`control-plane 에 닿지 않음(${controlPlane}): ${err instanceof Error ? err.message : String(err)}`); }
  const text = await res.text();
  let body: unknown = undefined;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = text; }
  return { status: res.status, body };
}
const fail = (what: string, r: { status: number; body: unknown }): Error => new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.body ?? '').slice(0, 200)}`);

export async function listRecordings(input: { controlPlane: string; app?: string; q?: string }): Promise<RecordingSummaryView[]> {
  const qs = new URLSearchParams({ limit: '200', ...(input.app ? { app: input.app } : {}), ...(input.q ? { q: input.q } : {}) });
  const r = await call(input.controlPlane, `/cache?${qs}`);
  if (r.status !== 200 || !Array.isArray(r.body)) throw fail('녹화 목록', r);
  return r.body as RecordingSummaryView[];
}

/** 본문과 바로 앞 모습(있으면). 지운 녹화는 지금 모습이 없으니 앞 모습을 본문으로 보여 준다(deleted) */
export async function openRecording(input: { controlPlane: string; key: string }): Promise<{ entry: CacheEntry; previous: CacheEntry | undefined; deleted?: true }> {
  const [cur, prev] = await Promise.all([call(input.controlPlane, `/cache/${input.key}`), call(input.controlPlane, `/cache/${input.key}/previous`)]);
  const parsed = (v: unknown): CacheEntry | undefined => { const p = parseCacheEntry(v); return p.ok ? p.value : undefined; };
  const previous = prev.status === 200 ? parsed(prev.body) : undefined;
  if (cur.status === 200) { const entry = parsed(cur.body); if (!entry) throw new Error('녹화가 계약을 통과하지 못함(옛 형식)'); return { entry, previous }; }
  if (cur.status === 404 && previous) return { entry: previous, previous: undefined, deleted: true };
  throw fail('녹화 열기', cur);
}

/** 편집 저장: 이력(시각·이름·사유)을 덧붙이고(최근 CACHE_LIMITS.edits 개) 계약 검사 뒤 PUT. 서버가 그때 모습을 앞 모습으로 남긴다 */
export async function saveEditedRecording(input: { controlPlane: string; key: string; entry: CacheEntry; by: string; reason: string }): Promise<CacheEntry> {
  const by = input.by.trim(), reason = input.reason.trim();
  if (!by) throw new Error('고친 사람 이름이 필요함(이력에 남는다)');
  if (!reason) throw new Error('고친 사유가 필요함(이력에 남는다)');
  if (input.entry.actions.length === 0) throw new Error('액션이 하나도 없는 녹화는 저장하지 않음 — 녹화 지우기를 쓴다(다음 실행이 다시 녹화)');
  const edits = [...(input.entry.edits ?? []), { at: new Date().toISOString(), by, reason }].slice(-CACHE_LIMITS.edits);
  const next: CacheEntry = { ...input.entry, edits };
  const checked = parseCacheEntry(next);
  if (!checked.ok) throw new Error(`고친 녹화가 계약을 통과하지 못함: ${checked.errors.slice(0, 3).join('; ')}`);
  const r = await call(input.controlPlane, `/cache/${input.key}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(checked.value) });
  if (r.status !== 204) throw fail('녹화 저장', r);
  return checked.value;
}

export async function deleteRecording(input: { controlPlane: string; key: string }): Promise<void> {
  const r = await call(input.controlPlane, `/cache/${input.key}`, { method: 'DELETE' });
  if (r.status !== 204) throw fail('녹화 지우기', r);
}

export async function restoreRecording(input: { controlPlane: string; key: string }): Promise<'restored' | 'no-previous'> {
  const r = await call(input.controlPlane, `/cache/${input.key}/restore`, { method: 'POST' });
  if (r.status === 200) return 'restored';
  if (r.status === 404) return 'no-previous';
  throw fail('녹화 되돌리기', r);
}

/** 지금 기기에서 재생: 앱을 처음부터(restartApp, 없으면 녹화의 시작 앱) 띄우고 녹화대로 — 모델 없음. 비밀값 스텝은 Studio 비밀값 칸의 값으로 */
export async function replayHere(engine: Engine, entry: CacheEntry, opts: { restartApp?: string; secrets?: Record<string, string>; findTimeoutMs?: number }): Promise<RecordingReplayView> {
  const app = opts.restartApp ?? entry.start.app;
  // 시작 앱이 적히지 않은 녹화(홈 화면에서 시작했거나 앱을 알 수 없던 것): 앱 없이 restart 하면 모바일 엔진이 거부한다. 러너가 기본 앱 없이 시작하는 곳(홈 화면)에서
  if (engine.session) await (app ? engine.session.restart(app) : engine.session.home ? engine.session.home() : engine.session.open());
  const r = await replayRecording(engine, entry, {
    goal: entry.about?.instruction ?? '',
    secrets: new SecretBox(Object.entries(opts.secrets ?? {})),
    ...(opts.findTimeoutMs !== undefined ? { findTimeoutMs: opts.findTimeoutMs } : {}),
  });
  return { outcome: r.outcome, executed: r.executed, total: r.total, done: r.done, ...(r.outcome !== 'replayed' && 'reason' in r && r.reason ? { reason: r.reason } : {}) };
}
