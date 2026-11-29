// @vitest-environment node
// 녹화 편집(recording-edit 02): 녹화 목록·바로 앞 모습·되돌리기. memory·SQLite 가 같은 계약 스위트를 통과하고, HTTP 로 Studio 가 쓴다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SAMPLE_CACHE_ENTRY } from '@sinclair/protocol/testing';
import type { CacheEntry } from '@sinclair/protocol';
import { cacheStoreContractSuite } from '@sinclair/protocol/testing';
import { createMemoryEventStore, createMemoryRecordingLibrary, createSqliteCacheStore, openSqlite, serveControlPlane, SQLITE_SCHEMA_VERSION, type ControlPlaneServer, type RecordingLibrary } from '../src/index.ts';

const K1 = 'a'.repeat(64), K2 = 'b'.repeat(64), K3 = 'c'.repeat(64);
const entry = (testId: string, app: string, instruction: string, over: Partial<CacheEntry> = {}): CacheEntry => ({ ...structuredClone(SAMPLE_CACHE_ENTRY), about: { testId, engine: 'mobile', app, instruction, callIndex: 0 }, ...over });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function librarySuite(name: string, make: () => RecordingLibrary): void {
  cacheStoreContractSuite(`녹화 라이브러리 ${name}`, make);
  describe(`RecordingLibrary 계약: ${name}`, () => {
    let lib: RecordingLibrary;
    beforeEach(() => { lib = make(); });

    it('목록: 최근에 바뀐 순, 앱·검색어(테스트 이름·지시, 대소문자 무시)로 거르고 limit, 찾기 정보 없는 옛 항목도 키로', async () => {
      await lib.write(K1, entry('로그인', 'com.a', '로그인 버튼을 누른다'));
      await sleep(5);
      await lib.write(K2, entry('검색', 'com.b', 'YouTube 에서 Search 한다', { gap: { reason: 'minted-token' }, end: { anchors: [] } }));
      await sleep(5);
      const { about: _a, ...old } = entry('x', 'x', 'x');
      await lib.write(K3, old);
      const all = await lib.list({ limit: 10 });
      expect(all.map((s) => s.key)).toEqual([K3, K2, K1]);
      expect(all[1]).toMatchObject({ key: K2, about: { testId: '검색' }, actions: SAMPLE_CACHE_ENTRY.actions.length, gap: true, edits: 0, deleted: false, hasPrevious: false });
      expect(all[0]!.about).toBeUndefined();
      expect((await lib.list({ limit: 10, app: 'com.a' })).map((s) => s.key)).toEqual([K1]);
      expect((await lib.list({ limit: 10, q: 'search' })).map((s) => s.key)).toEqual([K2]);
      expect((await lib.list({ limit: 10, q: '로그인' })).map((s) => s.key)).toEqual([K1]);
      expect((await lib.list({ limit: 2 }))).toHaveLength(2);
    });

    it('덮어쓰면 앞 모습이 남고, 되돌리면 앞 모습 ↔ 지금이 맞바뀐다', async () => {
      const first = entry('로그인', 'com.a', '로그인');
      const edited = { ...first, actions: first.actions.slice(0, 1), edits: [{ at: '2026-11-29T01:00:00.000Z', by: 'qa', reason: '스텝 정리' }] };
      await lib.write(K1, first);
      expect(await lib.previous(K1)).toBeUndefined();
      await lib.write(K1, edited);
      expect(await lib.previous(K1)).toEqual(first);
      expect((await lib.list({ limit: 10 }))[0]).toMatchObject({ key: K1, edits: 1, hasPrevious: true });
      expect(await lib.restore(K1)).toBe('restored');
      expect(await lib.read(K1)).toEqual(first);
      expect(await lib.previous(K1)).toEqual(edited);
    });

    it('지우면 앞 모습으로 남아 목록에 deleted 로 보이고, 되돌리면 되살아난다. 앞 모습이 없으면 no-previous', async () => {
      const e = entry('로그인', 'com.a', '로그인');
      await lib.write(K1, e);
      await lib.delete(K1);
      expect(await lib.read(K1)).toBeUndefined();
      expect(await lib.list({ limit: 10 })).toEqual([expect.objectContaining({ key: K1, deleted: true, about: e.about })]);
      expect(await lib.restore(K1)).toBe('restored');
      expect(await lib.read(K1)).toEqual(e);
      expect((await lib.list({ limit: 10 }))[0]).toMatchObject({ deleted: false });
      expect(await lib.restore(K2)).toBe('no-previous');
    });
  });
}
librarySuite('memory', () => createMemoryRecordingLibrary());
librarySuite('SQLite', () => createSqliteCacheStore(openSqlite(':memory:')));

describe('HTTP: /cache 목록·앞 모습·되돌리기', () => {
  let server: ControlPlaneServer;
  beforeEach(async () => { server = await serveControlPlane(createMemoryEventStore()); });
  afterEach(async () => { await server.close(); });
  const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
  const put = (k: string, e: CacheEntry) => fetch(url(`/cache/${k}`), { method: 'PUT', body: JSON.stringify(e) });

  it('GET /cache 요약(앱·검색어·limit 검사), GET /cache/:key/previous, POST /cache/:key/restore', async () => {
    await put(K1, entry('로그인', 'com.a', '로그인'));
    await put(K1, entry('로그인', 'com.a', '로그인', { edits: [{ at: '2026-11-29T01:00:00.000Z', by: 'qa', reason: '정리' }] }));
    const list = await (await fetch(url('/cache?app=com.a&q=%EB%A1%9C%EA%B7%B8%EC%9D%B8&limit=5'))).json();
    expect(list as unknown[]).toEqual([expect.objectContaining({ key: K1, edits: 1, hasPrevious: true })]);
    expect((await fetch(url('/cache?limit=0'))).status).toBe(400);
    expect((await fetch(url(`/cache/${K1}/previous`))).status).toBe(200);
    expect((await fetch(url(`/cache/${K2}/previous`))).status).toBe(404);
    expect(await (await fetch(url(`/cache/${K1}/restore`), { method: 'POST' })).json()).toEqual({ outcome: 'restored' });
    expect(((await (await fetch(url(`/cache/${K1}`))).json()) as CacheEntry).edits).toBeUndefined();
    expect((await fetch(url(`/cache/${K2}/restore`), { method: 'POST' })).status).toBe(404);
    expect((await fetch(url(`/cache/${'Z'.repeat(64)}/restore`), { method: 'POST' })).status).toBe(400);
  });

  it('SQLite 스키마 6(앞 모습 테이블)', () => { expect(SQLITE_SCHEMA_VERSION).toBe(6); });
});
