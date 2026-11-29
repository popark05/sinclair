// SQLite EventStore: Node 내장 node:sqlite(네이티브 의존 없음, Node 22.13+). docs/adr/0004 참고.
// 이벤트는 event_id UNIQUE 제약으로 중복을 DB 가 막는다. 투영은 저장하지 않는다(projection.ts).
// 동기 API 라 호출마다 이벤트 루프를 잠깐 막는다: 쓰기는 Ingest 배치(본문 8 MB 상한, 보통 수백 건) 한 번에 수 ms, 읽기는 run 하나 분량이라 허용한다.
import type { IssueStore, IssueTriage } from './issues.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertCacheKey, parseCacheEntry, type CacheEntry, type RunEvent } from '@sinclair/protocol';
import { selectSummaries, summarize, type RecordingLibrary, type RecordingSummary } from './recording-library.ts';
import type { EventStore } from './store.ts';
import { activeDeviceLeases, lastClaimedByDevice, leaseExpired, newLease, pickDevice, type CycleRecord, type CycleStore, type RunRegistration } from './cycle-store.ts';
import { nextNodeRecord, type FleetStore, type NodeRecord } from './fleet.ts';

/** PRAGMA user_version. 스키마를 바꾸면 올리고 SQLITE_MIGRATIONS 에 단계를 더한다 */
export const SQLITE_SCHEMA_VERSION = 6;

/** MIGRATIONS[v] 는 버전 v 에서 v+1 로 가는 SQL. 순서대로 적용된다 */
export const SQLITE_MIGRATIONS: readonly string[] = [
  // 0 → 1: 이벤트
  `CREATE TABLE events (
     seq      INTEGER PRIMARY KEY AUTOINCREMENT,   -- 저장 순서
     event_id TEXT    NOT NULL UNIQUE,
     run_id   TEXT    NOT NULL,
     payload  TEXT    NOT NULL                     -- RunEvent JSON
   );
   CREATE INDEX events_run ON events(run_id, seq);`,
  // 1 → 2: Cycle 과 Run 등록(티켓 05)
  `CREATE TABLE cycles (
     seq        INTEGER PRIMARY KEY AUTOINCREMENT, -- 만든 순서
     cycle_id   TEXT    NOT NULL UNIQUE,
     record     TEXT    NOT NULL                   -- CycleRecord JSON
   );
   CREATE TABLE cycle_runs (
     seq        INTEGER PRIMARY KEY AUTOINCREMENT, -- 등록 순서
     run_id     TEXT    NOT NULL UNIQUE,
     cycle_id   TEXT    NOT NULL REFERENCES cycles(cycle_id),
     record     TEXT    NOT NULL                   -- RunRegistration JSON
   );
   CREATE INDEX cycle_runs_cycle ON cycle_runs(cycle_id, seq);`,
  // 2 → 3: Fleet 노드 보고(device-fleet 01). 보고는 노드 단위로 통째 바뀌므로 기기를 따로 테이블로 나누지 않는다
  `CREATE TABLE fleet_nodes (
     seq        INTEGER PRIMARY KEY AUTOINCREMENT, -- 처음 보고한 순서
     agent_id   TEXT    NOT NULL UNIQUE,
     record     TEXT    NOT NULL                   -- NodeRecord JSON
   );`,
  // 3 → 4: Issue 분류(사람이 단 것만. 발생은 이벤트에서 계산)
  `CREATE TABLE issues (
     id       TEXT PRIMARY KEY,                      -- issueSignature 의 id
     triage   TEXT NOT NULL                          -- IssueTriage JSON
   );`,
  // 4 → 5: 녹화 캐시(recording-cache 05). 노드들이 공유하는 act 녹화
  `CREATE TABLE recording_cache (
     key        TEXT PRIMARY KEY,                    -- cacheKey(sha256 16진수)
     entry      TEXT NOT NULL,                       -- CacheEntry JSON
     updated_at TEXT NOT NULL
   );`,
  // 5 → 6: 녹화의 바로 앞 모습(recording-edit 02). 쓰기·지우기 때 그때의 항목 — 되돌리기·지운 녹화 되살리기
  `CREATE TABLE recording_cache_previous (
     key        TEXT PRIMARY KEY,
     entry      TEXT NOT NULL,                       -- CacheEntry JSON
     saved_at   TEXT NOT NULL
   );`,
];

function migrate(db: DatabaseSync): void {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (current > SQLITE_SCHEMA_VERSION) throw new Error(`control-plane DB 스키마 버전 ${current} 은 이 빌드(${SQLITE_SCHEMA_VERSION})보다 새롭다`);
  if (current === SQLITE_SCHEMA_VERSION) return;
  if (current === 0) {
    // 버전 0 은 새 파일이어야 한다. 다른 앱의 DB 파일을 받았으면 덮어쓰지 않는다
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
    if (tables.n > 0) throw new Error('control-plane DB 가 아닌 SQLite 파일이다(스키마 버전 0 인데 테이블이 있음)');
  }
  for (let v = current; v < SQLITE_SCHEMA_VERSION; v++) {
    db.exec('BEGIN');
    db.exec(`${SQLITE_MIGRATIONS[v]!}\nPRAGMA user_version = ${v + 1};`);
    db.exec('COMMIT');
  }
}

/** DB 파일을 열고(없으면 만들고) 스키마를 최신으로 올린다. file 이 ':memory:' 면 프로세스 안에서만 사는 DB(테스트·실험용).
 *  EventStore 와 CycleStore 가 한 핸들을 공유한다. close 는 둘 중 어느 쪽에서 해도 되고 한 번만 닫힌다 */
export function openSqlite(file: string): DatabaseSync {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  // 다른 프로세스가 같은 파일을 쓰는 중이면(BEGIN IMMEDIATE 등) 바로 SQLITE_BUSY 로 실패하지 않고 2초까지 기다린다
  const db = new DatabaseSync(file, { timeout: 2_000 });
  db.exec('PRAGMA journal_mode = WAL'); // 읽기(조회)와 쓰기(ingest)가 서로 막지 않는다
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

function closeOnce(db: DatabaseSync): void {
  if (db.isOpen) db.close();
}

export function createSqliteEventStore(source: string | DatabaseSync): EventStore {
  const db = typeof source === 'string' ? openSqlite(source) : source;

  const insertEvent = db.prepare('INSERT OR IGNORE INTO events (event_id, run_id, payload) VALUES (?, ?, ?)');
  const selectRun = db.prepare('SELECT payload FROM events WHERE run_id = ? ORDER BY seq');
  // run 목록은 별도 테이블 없이 이벤트에서 파생한다(INSERT 하나라 크래시에도 어긋나지 않는다)
  const selectRuns = db.prepare('SELECT run_id FROM events GROUP BY run_id ORDER BY MIN(seq)');

  return {
    async append(event) {
      const { changes } = insertEvent.run(event.eventId, event.runId, JSON.stringify(event));
      return changes === 0 ? 'duplicate' : 'accepted';
    },
    async eventsForRun(runId) {
      return (selectRun.all(runId) as Array<{ payload: string }>).map((r) => JSON.parse(r.payload) as RunEvent);
    },
    async runIds() {
      return (selectRuns.all() as Array<{ run_id: string }>).map((r) => r.run_id);
    },
    async close() {
      closeOnce(db);
    },
  };
}

export function createSqliteCycleStore(source: string | DatabaseSync): CycleStore {
  const db = typeof source === 'string' ? openSqlite(source) : source;
  const insertCycle = db.prepare('INSERT OR IGNORE INTO cycles (cycle_id, record) VALUES (?, ?)');
  const selectCycle = db.prepare('SELECT record FROM cycles WHERE cycle_id = ?');
  const selectCycles = db.prepare('SELECT record FROM cycles ORDER BY seq');
  const insertRun = db.prepare('INSERT OR IGNORE INTO cycle_runs (run_id, cycle_id, record) VALUES (?, ?, ?)');
  const selectRuns = db.prepare('SELECT record FROM cycle_runs WHERE cycle_id = ? ORDER BY seq');
  const selectRun = db.prepare('SELECT record FROM cycle_runs WHERE run_id = ?');
  // 레코드가 JSON 한 덩어리라 "읽은 그대로일 때만 바꾼다"(CAS) 로 두 핸들의 동시 클레임을 막는다.
  // 비교는 저장된 텍스트 그대로이고 새 값은 parse → spread → stringify 라 키 순서가 보존된다(ADR 0004 결과 절)
  const casRun = db.prepare('UPDATE cycle_runs SET record = ? WHERE run_id = ? AND record = ?');
  const selectAllRuns = db.prepare('SELECT record FROM cycle_runs ORDER BY seq');
  // 기기 lease 판정에 필요한 Run 만: 기기를 가진 만료 전 lease(ISO 8601 은 문자열 비교가 시간 순서와 같다). 이력이 쌓여도 클레임·Fleet 조회가 전체를 읽지 않는다
  // 기기를 한 번이라도 lease 받은 Run(만료 무관): 기기마다 마지막 클레임 시각을 구한다
  const selectWithDevice = db.prepare("SELECT record FROM cycle_runs WHERE json_extract(record, '$.lease.deviceId') IS NOT NULL");
  const selectLeased = db.prepare("SELECT record FROM cycle_runs WHERE json_extract(record, '$.lease.deviceId') IS NOT NULL AND json_extract(record, '$.lease.expiresAt') > ?");
  const parse = <T>(rows: unknown[]): T[] => (rows as Array<{ record: string }>).map((r) => JSON.parse(r.record) as T);
  return {
    async createCycle(cycle) {
      return insertCycle.run(cycle.cycleId, JSON.stringify(cycle)).changes === 0 ? 'duplicate' : 'created';
    },
    async getCycle(cycleId) {
      const row = selectCycle.get(cycleId) as { record: string } | undefined;
      return row ? (JSON.parse(row.record) as CycleRecord) : undefined;
    },
    async listCycles() {
      return parse<CycleRecord>(selectCycles.all());
    },
    async registerRun(run) {
      if (!selectCycle.get(run.cycleId)) return 'no-cycle';
      return insertRun.run(run.runId, run.cycleId, JSON.stringify(run)).changes === 0 ? 'duplicate' : 'registered';
    },
    async runsForCycle(cycleId) {
      return parse<RunRegistration>(selectRuns.all(cycleId));
    },
    async claimRun(targetId, agentId, nowMs, ttlMs, hasEvents, opts) {
      const all = (): RunRegistration[] => (selectLeased.all(new Date(nowMs).toISOString()) as Array<{ record: string }>).map((row) => JSON.parse(row.record) as RunRegistration);
      if (pickDevice(all(), nowMs, opts) === undefined) return undefined;
      let lastClaimed: Map<string, string> | undefined;
      for (const row of selectAllRuns.all() as Array<{ record: string }>) {
        const r = JSON.parse(row.record) as RunRegistration;
        if ((targetId !== undefined && r.targetId !== targetId) || r.ownedBy !== undefined || !leaseExpired(r.lease, nowMs)) continue; // 직접 도는 Run(ownedBy)은 클레임 대상이 아니다
        if (await hasEvents(r.runId)) continue; // 비동기는 트랜잭션 밖에서
        const ok = opts?.eligible ? await opts.eligible(r) : true;
        if (ok === false) continue;
        // 빈 기기 고르기와 Run 갱신을 한 트랜잭션으로: 다른 핸들이 같은 기기를 다른 Run 에 싣는 사이에 끼어들 수 없다(BEGIN IMMEDIATE 가 쓰기 잠금을 먼저 잡는다)
        db.exec('BEGIN IMMEDIATE');
        try {
          // 기기마다 마지막 클레임 시각: 고를 기기가 둘 이상일 때만 필요하고, 클레임 한 번에 한 번만 읽는다(기기를 가졌던 Run 전체를 훑으므로)
          if (!lastClaimed && opts?.devices && opts.devices.length > 1) lastClaimed = lastClaimedByDevice((selectWithDevice.all() as Array<{ record: string }>).map((row) => JSON.parse(row.record) as RunRegistration));
          const device = pickDevice(all(), nowMs, opts, ok === true ? undefined : ok, lastClaimed);
          if (device === undefined) { db.exec('COMMIT'); continue; } // 이 Run 에 맞는 빈 기기가 없다: 다음 Run 을 본다
          const next = { ...r, lease: newLease(agentId, nowMs, ttlMs, device ?? undefined, device ? new Date(nowMs).toISOString() : undefined) };
          const changed = casRun.run(JSON.stringify(next), r.runId, row.record).changes === 1; // 그 사이 바뀌었으면 다음 후보로
          db.exec('COMMIT');
          if (changed) return next;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
      return undefined;
    },
    async deviceLeases(nowMs) {
      return activeDeviceLeases((selectLeased.all(new Date(nowMs).toISOString()) as Array<{ record: string }>).map((row) => JSON.parse(row.record) as RunRegistration), nowMs);
    },
    async heartbeat(runId, agentId, nowMs, ttlMs) {
      // CAS 가 계속 지면 다른 쓰기가 끼어드는 것이다(단일 프로세스에서는 거의 없음). 몇 번 뒤 not-owner 로 끝낸다
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = selectRun.get(runId) as { record: string } | undefined;
        if (!row) return { outcome: 'no-run' };
        const r = JSON.parse(row.record) as RunRegistration;
        if (r.replacedBy) return { outcome: 'replaced', replacedBy: r.replacedBy };
        if (r.lease?.agentId !== agentId) return { outcome: 'not-owner' };
        const next = { ...r, lease: newLease(agentId, nowMs, ttlMs, r.lease.deviceId, r.lease.claimedAt) };
        if (casRun.run(JSON.stringify(next), runId, row.record).changes === 1) return { outcome: 'ok', expiresAt: next.lease.expiresAt };
      }
      return { outcome: 'not-owner' };
    },
    async markReplaced(runId, replacedBy, abandonedAt) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = selectRun.get(runId) as { record: string } | undefined;
        if (!row) return 'no-run';
        const r = JSON.parse(row.record) as RunRegistration;
        if (r.replacedBy) return 'already';
        const next = { ...r, replacedBy, ...(abandonedAt ? { abandonedAt } : {}) };
        if (casRun.run(JSON.stringify(next), runId, row.record).changes === 1) return 'marked';
      }
      return 'already'; // CAS 가 계속 지면 다른 쪽이 먼저 표시한 것이다
    },
    async close() {
      closeOnce(db);
    },
  };
}

export function createSqliteFleetStore(source: string | DatabaseSync): FleetStore {
  const db = typeof source === 'string' ? openSqlite(source) : source;
  // ON CONFLICT 로 갱신하면 seq(첫 보고 순서)가 유지된다
  const upsert = db.prepare('INSERT INTO fleet_nodes (agent_id, record) VALUES (?, ?) ON CONFLICT(agent_id) DO UPDATE SET record = excluded.record');
  const selectOne = db.prepare('SELECT record FROM fleet_nodes WHERE agent_id = ?');
  const selectAll = db.prepare('SELECT record FROM fleet_nodes ORDER BY seq');
  // reportedAt 은 toISOString 이라 문자열 비교가 시각 비교다(reportNode 와 같은 형식)
  const deleteOld = db.prepare("DELETE FROM fleet_nodes WHERE agent_id = ? AND json_extract(record, '$.reportedAt') < ?");
  const pruneOld = db.prepare("DELETE FROM fleet_nodes WHERE json_extract(record, '$.reportedAt') < ? RETURNING agent_id");
  return {
    async reportNode(agentId, report, nowMs) {
      // 이전 기록을 읽고 쓰는 사이가 끊기지 않게 한 트랜잭션으로(같은 노드는 한 데몬만 보고하지만 두 서버가 한 파일을 볼 수 있다)
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = selectOne.get(agentId) as { record: string } | undefined;
        const prev = row ? (JSON.parse(row.record) as NodeRecord) : undefined;
        upsert.run(agentId, JSON.stringify(nextNodeRecord(prev && { ...prev, missing: prev.missing ?? [] }, agentId, report, nowMs)));
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async listNodes() {
      return (selectAll.all() as Array<{ record: string }>).map((r) => { const n = JSON.parse(r.record) as NodeRecord; return { ...n, missing: n.missing ?? [] }; });
    },
    async deleteNode(agentId, reportedBefore) {
      if (deleteOld.run(agentId, reportedBefore).changes === 1) return 'deleted';
      return selectOne.get(agentId) ? 'recent' : 'no-node';
    },
    async pruneNodes(reportedBefore) {
      return (pruneOld.all(reportedBefore) as Array<{ agent_id: string }>).map((r) => r.agent_id);
    },
    async close() {
      closeOnce(db);
    },
  };
}

export function createSqliteIssueStore(source: string | DatabaseSync): IssueStore {
  const db = typeof source === 'string' ? openSqlite(source) : source;
  const upsert = db.prepare('INSERT INTO issues (id, triage) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET triage = excluded.triage');
  const select = db.prepare('SELECT triage FROM issues WHERE id = ?');
  return {
    async get(id) { const row = select.get(id) as { triage: string } | undefined; return row ? (JSON.parse(row.triage) as IssueTriage) : undefined; },
    async set(id, t) { upsert.run(id, JSON.stringify(t)); },
  };
}

export function createSqliteCacheStore(source: string | DatabaseSync): RecordingLibrary {
  const db = typeof source === 'string' ? openSqlite(source) : source;
  const upsert = db.prepare('INSERT INTO recording_cache (key, entry, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET entry = excluded.entry, updated_at = excluded.updated_at');
  const select = db.prepare('SELECT entry FROM recording_cache WHERE key = ?');
  const remove = db.prepare('DELETE FROM recording_cache WHERE key = ?');
  const keepPrev = db.prepare('INSERT INTO recording_cache_previous (key, entry, saved_at) SELECT key, entry, ? FROM recording_cache WHERE key = ? ON CONFLICT(key) DO UPDATE SET entry = excluded.entry, saved_at = excluded.saved_at');
  const selectPrev = db.prepare('SELECT entry FROM recording_cache_previous WHERE key = ?');
  const removePrev = db.prepare('DELETE FROM recording_cache_previous WHERE key = ?');
  const upsertPrev = db.prepare('INSERT INTO recording_cache_previous (key, entry, saved_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET entry = excluded.entry, saved_at = excluded.saved_at');
  const allCurrent = db.prepare('SELECT c.key, c.entry, c.updated_at AS at, (p.key IS NOT NULL) AS prev FROM recording_cache c LEFT JOIN recording_cache_previous p ON p.key = c.key');
  const deletedOnly = db.prepare('SELECT p.key, p.entry, p.saved_at AS at FROM recording_cache_previous p LEFT JOIN recording_cache c ON c.key = p.key WHERE c.key IS NULL');
  const parse = (text: string): CacheEntry | undefined => { const r = parseCacheEntry(JSON.parse(text)); return r.ok ? r.value : undefined; }; // 계약이 바뀐 옛 항목은 미스
  /** 쓰기·지우기·되돌리기는 앞 모습과 한 트랜잭션으로(둘 사이에 다른 쓰기가 끼면 앞 모습이 어긋난다) */
  const tx = <T>(f: () => T): T => { db.exec('BEGIN IMMEDIATE'); try { const v = f(); db.exec('COMMIT'); return v; } catch (err) { db.exec('ROLLBACK'); throw err; } };
  return {
    async read(key) {
      assertCacheKey(key);
      const row = select.get(key) as { entry: string } | undefined;
      return row ? parse(row.entry) : undefined;
    },
    async write(key, entry) {
      assertCacheKey(key);
      const parsed = parseCacheEntry(entry);
      if (!parsed.ok) throw new Error(`녹화 캐시 항목이 계약을 통과하지 못함: ${parsed.errors.join('; ')}`);
      const at = new Date().toISOString();
      tx(() => { keepPrev.run(at, key); upsert.run(key, JSON.stringify(entry), at); });
    },
    async delete(key) { assertCacheKey(key); tx(() => { keepPrev.run(new Date().toISOString(), key); remove.run(key); }); },
    async list(opts) {
      const out: RecordingSummary[] = [];
      for (const r of allCurrent.all() as Array<{ key: string; entry: string; at: string; prev: number }>) { const e = parse(r.entry); if (e) out.push(summarize(r.key, e, r.at, false, !!r.prev)); }
      for (const r of deletedOnly.all() as Array<{ key: string; entry: string; at: string }>) { const e = parse(r.entry); if (e) out.push(summarize(r.key, e, r.at, true, true)); }
      return selectSummaries(out, opts);
    },
    async previous(key) { assertCacheKey(key); const row = selectPrev.get(key) as { entry: string } | undefined; return row ? parse(row.entry) : undefined; },
    async restore(key) {
      assertCacheKey(key);
      return tx(() => {
        const prev = selectPrev.get(key) as { entry: string } | undefined;
        if (!prev) return 'no-previous' as const;
        const cur = select.get(key) as { entry: string } | undefined;
        const at = new Date().toISOString();
        if (cur) upsertPrev.run(key, cur.entry, at); else removePrev.run(key);
        upsert.run(key, prev.entry, at);
        return 'restored' as const;
      });
    },
  };
}
