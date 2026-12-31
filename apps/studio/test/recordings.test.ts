// @vitest-environment node
// Studio 녹화 편집(recording-edit 03): 작업 프로세스가 control-plane 녹화 라이브러리를 목록·열기·저장(편집 이력)·지우기·되돌리기,
// 그리고 지금 기기에서 재생(앱 처음부터 → replayRecording). 저장 전 계약 검사, 액션 0개는 저장하지 않는다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startControlPlane, type RunningControlPlane } from '@sinclair/control-plane';
import { CACHE_LIMITS, type CacheEntry } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { listRecordings, openRecording, saveEditedRecording, deleteRecording, restoreRecording, replayHere } from '../src/worker/recordings.ts';

const K = 'd'.repeat(64);
const entry: CacheEntry = {
  schema: 'rc-1' as CacheEntry['schema'], createdAt: '2026-11-29T00:00:00.000Z', recordedBy: { agentId: 'node-a' }, start: { app: 'com.app' },
  actions: [
    { tool: 'type', target: { role: 'textbox', testId: 'com.app:id/username', placeholder: '아이디' }, text: 'qa', summary: 'type textbox [아이디]' },
    { tool: 'tap', target: { role: 'button', label: '로그인' }, summary: 'tap button "로그인"' },
  ],
  end: { anchors: [{ role: 'text', label: '환영합니다' }] },
  about: { testId: '로그인', engine: 'mobile', app: 'com.app', instruction: '로그인한다', callIndex: 0 },
};
let cp: RunningControlPlane;
let base: string;
beforeEach(async () => {
  cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' }); base = `http://127.0.0.1:${cp.server.port}`;
  const { CACHE_SCHEMA } = await import('@sinclair/protocol');
  entry.schema = CACHE_SCHEMA;
  await fetch(`${base}/cache/${K}`, { method: 'PUT', body: JSON.stringify(entry) });
});
afterEach(async () => { await cp.close(); });

describe('Studio 녹화 라이브러리', () => {
  it('목록(앱·검색어)과 열기(본문 + 앞 모습 유무)', async () => {
    expect(await listRecordings({ controlPlane: base, app: 'com.app' })).toEqual([expect.objectContaining({ key: K, about: entry.about, actions: 2 })]);
    expect(await listRecordings({ controlPlane: base, app: 'com.other' })).toEqual([]);
    expect(await openRecording({ controlPlane: base, key: K })).toEqual({ entry, previous: undefined });
  });

  it('편집 저장: 계약 검사 뒤 PUT, 이력(시각·이름·사유)을 덧붙이고 최근 20개만, 앞 모습이 남는다', async () => {
    const edited = { ...entry, actions: entry.actions.slice(1) };
    await saveEditedRecording({ controlPlane: base, key: K, entry: edited, by: 'qa-kim', reason: '아이디 입력은 필요 없음' });
    const opened = await openRecording({ controlPlane: base, key: K });
    expect(opened.entry.actions).toHaveLength(1);
    expect(opened.entry.edits).toEqual([{ at: expect.any(String), by: 'qa-kim', reason: '아이디 입력은 필요 없음' }]);
    expect(opened.previous).toEqual(entry);
    const many = { ...edited, edits: Array.from({ length: CACHE_LIMITS.edits }, (_, i) => ({ at: 'x', by: 'b', reason: `r${i}` })) };
    await saveEditedRecording({ controlPlane: base, key: K, entry: many, by: 'qa', reason: '마지막' });
    const e2 = (await openRecording({ controlPlane: base, key: K })).entry;
    expect(e2.edits).toHaveLength(CACHE_LIMITS.edits);
    expect(e2.edits!.at(-1)).toMatchObject({ reason: '마지막' });
  });

  it('저장 거부: 액션 0개(지우기를 권함), 계약 위반(사유와 함께), 이름·사유가 비면', async () => {
    await expect(saveEditedRecording({ controlPlane: base, key: K, entry: { ...entry, actions: [] }, by: 'qa', reason: 'x' })).rejects.toThrow(/지우기/);
    await expect(saveEditedRecording({ controlPlane: base, key: K, entry: { ...entry, actions: [{ tool: 'tap', summary: 's' } as never] }, by: 'qa', reason: 'x' })).rejects.toThrow(/계약/);
    await expect(saveEditedRecording({ controlPlane: base, key: K, entry, by: ' ', reason: 'x' })).rejects.toThrow(/이름/);
  });

  it('지우기 → 목록에 deleted → 되돌리기로 되살림', async () => {
    await deleteRecording({ controlPlane: base, key: K });
    expect(await listRecordings({ controlPlane: base })).toEqual([expect.objectContaining({ key: K, deleted: true })]);
    expect(await restoreRecording({ controlPlane: base, key: K })).toBe('restored');
    expect((await openRecording({ controlPlane: base, key: K })).entry).toEqual(entry);
  });

  it('이 기기에서 재생: 앱을 처음부터 띄우고 재생 — 맞으면 replayed, 고친 대상이 화면에 없으면 missed 와 사유', async () => {
    const engine = new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
    const ok = await replayHere(engine, entry, {});
    expect(ok).toMatchObject({ outcome: 'replayed', executed: 2, total: 2 });
    expect(engine.sessionCalls).toContain('restart');
    // 시작 앱이 없는 녹화(홈 화면에서 시작): 홈 화면에서 재생한다. 앱 없이 restart 하면 모바일 엔진은 거부한다
    const home = new FakeEngine({ root: HOME_SCREEN, homeScreen: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
    expect(await replayHere(home, { ...entry, start: {} }, {})).toMatchObject({ outcome: 'replayed', executed: 2 });
    expect(home.sessionCalls).toEqual(['home']);
    const broken = { ...entry, actions: [{ ...entry.actions[1]!, target: { role: 'button', label: '없는 버튼' } }] };
    const r = await replayHere(new FakeEngine({ root: LOGIN_SCREEN }), broken, { findTimeoutMs: 200 });
    expect(r).toMatchObject({ outcome: 'missed', executed: 0, reason: expect.stringMatching(/찾지 못함/) });
  });
});
