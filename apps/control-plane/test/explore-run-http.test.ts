// @vitest-environment node
// 탐색 Run(spec 0003 티켓 04): Run 의 한 종류(kind explore). 등록·Run 뷰의 발견·평가, Cycle 의 상태·매트릭스·Verdict·재시도 집계에서 제외,
// 탐색을 받을 수 있다고 밝힌 에이전트만 클레임, 버려지면 같은 목표로 대체.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { RunEvent } from '@sinclair/protocol';
import { createMemoryEventStore, createMemoryCycleStore, serveControlPlane, sweepAbandoned, type ControlPlaneServer, type CycleView, type RunRegistration } from '../src/index.ts';
import { base } from './fixtures.ts';

let server: ControlPlaneServer;
let now = Date.parse('2026-11-07T00:00:00.000Z');
// 테스트마다 새 저장소: 클레임은 Cycle 을 가리지 않고 타깃으로 고르므로 앞 테스트의 Run 이 남아 있으면 그것을 잡는다
let cycles = createMemoryCycleStore();
let events = createMemoryEventStore();
beforeEach(async () => { now = Date.parse('2026-11-07T00:00:00.000Z'); cycles = createMemoryCycleStore(); events = createMemoryEventStore(); server = await serveControlPlane(events, { cycles, leaseTtlMs: 60_000, now: () => now }); });
afterEach(async () => { await server.close(); });
const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
const post = (p: string, body: unknown) => fetch(url(p), { method: 'POST', body: JSON.stringify(body) });
const explore = { goal: '장바구니를 처음 쓰는 사용자처럼 둘러본다. 결제 전에 멈춘다', budget: { maxTurns: 40, timeoutMs: 900_000 } };
let seq = 0;
const cid = () => `ce${++seq}`;
const finding = (id: string, kind: 'issue' | 'warning' = 'issue') => ({ findingId: id, kind, severity: 'high' as const, summary: `요약 ${id}`, expected: '기대', steps: ['tap button "장바구니"'] });
const exploreEvents = (runId: string, cycleId: string, s = 0): RunEvent[] => [
  { ...base(`${runId}-0`, s, runId), type: 'run.started', cycleId, targetId: 'android', kind: 'explore', deviceId: 'D1' },
  { ...base(`${runId}-1`, s + 1, runId), type: 'finding.recorded', finding: finding('f1') },
  { ...base(`${runId}-1b`, s + 1, runId), type: 'finding.recorded', finding: finding('f1') }, // 같은 발견의 중복 전송(재시도)
  { ...base(`${runId}-2`, s + 2, runId), type: 'finding.recorded', finding: finding('f2', 'warning') },
  { ...base(`${runId}-3`, s + 3, runId), type: 'explore.finished', endedBy: 'covered', assessment: '장바구니를 덮음', usage: { inputTokens: 900, outputTokens: 70 }, actions: ['tap button "장바구니"', 'back'] },
  { ...base(`${runId}-4`, s + 4, runId), type: 'run.finished', state: 'finished' },
];
const testRun = (runId: string, cycleId: string, result: 'passed' | 'failed' = 'passed'): RunEvent[] => [
  { ...base(`${runId}-0`, 0, runId), type: 'run.started', cycleId, targetId: 'android' },
  { ...base(`${runId}-1`, 1, runId), type: 'attempt.started', attemptId: `${runId}-a`, testId: '로그인', attemptNo: 1 },
  { ...base(`${runId}-2`, 2, runId), type: 'attempt.finished', attemptId: `${runId}-a`, result, artifacts: [] },
  { ...base(`${runId}-3`, 3, runId), type: 'run.finished', state: 'finished' },
];

describe('탐색 Run 등록', () => {
  it('kind explore 와 목표·예산을 등록 레코드에 남긴다; 없으면 tests', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    const ex = (await (await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore })).json()) as RunRegistration;
    expect(ex).toMatchObject({ kind: 'explore', explore });
    const t = (await (await post(`/cycles/${c}/runs`, { targetId: 'android' })).json()) as RunRegistration;
    expect(t.kind).toBeUndefined();
  });

  it.each([
    ['모르는 kind', { kind: 'bugbash' }, /kind/],
    ['explore 인데 목표가 없음', { kind: 'explore' }, /explore/],
    ['목표가 빈 문자열', { kind: 'explore', explore: { goal: '', budget: explore.budget } }, /goal/],
    ['목표가 1000자 초과', { kind: 'explore', explore: { goal: 'x'.repeat(1001), budget: explore.budget } }, /goal/],
    ['예산 턴이 0', { kind: 'explore', explore: { goal: 'g', budget: { maxTurns: 0, timeoutMs: 1000 } } }, /maxTurns/],
    ['예산에 모르는 키', { kind: 'explore', explore: { goal: 'g', budget: { maxTurns: 1, timeoutMs: 1000, costUsd: 1 } } }, /costUsd/],
    ['tests 에 explore 를 붙임', { kind: 'tests', explore }, /explore/],
  ])('거부(400): %s', async (_, body, pattern) => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    const res = await post(`/cycles/${c}/runs`, { targetId: 'android', ...body });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toMatch(pattern);
  });
});

describe('Run 뷰', () => {
  it('kind·발견(같은 findingId 는 하나)·탐색 결과(끝난 사유·평가·사용량)를 보인다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    await post('/ingest', exploreEvents(`${c}-x`, c));
    const v = await (await fetch(url(`/runs/${c}-x`))).json();
    expect(v).toMatchObject({ state: 'finished', kind: 'explore', explore: { endedBy: 'covered', assessment: '장바구니를 덮음', usage: { inputTokens: 900, outputTokens: 70 }, actions: ['tap button "장바구니"', 'back'] } });
    expect((v as { findings: Array<{ findingId: string }> }).findings.map((f) => f.findingId)).toEqual(['f1', 'f2']);
    expect((v as { attempts: unknown[] }).attempts).toEqual([]);
  });
});

describe('Cycle 집계', () => {
  it('탐색 Run 은 상태·매트릭스·Verdict 에 들지 않고, runs 행(kind)과 explores 목록에 보인다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', runId: `${c}-t` });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    await post('/ingest', testRun(`${c}-t`, c));
    let v = (await (await fetch(url(`/cycles/${c}`))).json()) as CycleView;
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' }); // 탐색 Run 이 아직 queued 여도 테스트 Cycle 은 끝났다
    expect(Object.keys(v.matrix)).toEqual(['로그인']);
    await post('/ingest', exploreEvents(`${c}-x`, c, 10));
    v = (await (await fetch(url(`/cycles/${c}`))).json()) as CycleView;
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' }); // issue 발견이 있어도 Verdict 는 테스트로만
    expect(Object.keys(v.matrix)).toEqual(['로그인']);
    expect(v.runs.find((r) => r.runId === `${c}-x`)).toMatchObject({ kind: 'explore' });
    expect(v.explores).toEqual([{ runId: `${c}-x`, targetId: 'android', goal: explore.goal, state: 'finished', deviceId: 'D1', endedBy: 'covered', assessment: '장바구니를 덮음', issues: 1, warnings: 1 }]);
  });

  it('같은 타깃의 탐색 Run 이 먼저 끝나도 테스트 칸을 skipped 로 채우지 않는다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', runId: `${c}-t` });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    await post('/ingest', exploreEvents(`${c}-x`, c));
    await post('/ingest', [{ ...base(`${c}-t0`, 20, `${c}-t`), type: 'run.started', cycleId: c, targetId: 'android' }, { ...base(`${c}-t1`, 21, `${c}-t`), type: 'attempt.started', attemptId: 'aa', testId: '로그인', attemptNo: 1 }]);
    const v = (await (await fetch(url(`/cycles/${c}`))).json()) as CycleView;
    expect(v.state).toBe('running');
    expect(v.matrix['로그인']?.android).toBeUndefined();
  });

  it('탐색 Run 만 있는 Cycle 은 draft(버그 배시용 Cycle) — Run 을 계속 등록할 수 있다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    await post('/ingest', exploreEvents(`${c}-x`, c));
    expect(((await (await fetch(url(`/cycles/${c}`))).json()) as CycleView).state).toBe('draft');
    expect((await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore })).status).toBe(201);
  });
});

describe('클레임', () => {
  const claim = async (body: Record<string, unknown>) => { const r = await post('/runs/claim', { agentId: 'n', ...body }); return r.status === 200 ? ((await r.json()) as { run: RunRegistration }) : undefined; };

  // 반복 보고 줄이기(버그 배시 후속 ⑥): 9개 탐색이 모두 같은 '결재하기' 를 보고했다 — 클레임할 때 같은 Cycle 의 다른 탐색이 이미 보고한 발견을 함께 준다
  it('탐색 Run 클레임 응답에 같은 Cycle 의 다른 탐색이 이미 보고한 발견 요약(knownFindings, 같은 것은 하나)이 실린다; 없으면 없다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-a` });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-b` });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-c` });
    const first = (await (await post('/runs/claim', { agentId: 'n1', targetId: 'android', kinds: ['explore'] })).json()) as { run: RunRegistration; knownFindings?: string[] };
    expect(first.knownFindings).toBeUndefined();
    await post('/ingest', exploreEvents(first.run.runId, c)); // 요약 f1('요약 f1' 두 번 — 같은 findingId 재전송)·f2
    const second = (await (await post('/runs/claim', { agentId: 'n2', targetId: 'android', kinds: ['explore'] })).json()) as { knownFindings?: string[] };
    expect(second.knownFindings).toEqual(['요약 f1', '요약 f2']);
    // 결함(issue)이 먼저: 자동 점검의 warning 이 많아도 상한 안에서 결함을 밀어내지 않는다
    const run = `${c}-a` === first.run.runId ? `${c}-b` : `${c}-a`;
    const f = (id: string, kind: string) => ({ ...base(`${c}-k${id}`, 30, run), type: 'finding.recorded', finding: { findingId: id, kind, severity: 'low', summary: `${kind} ${id}`, expected: 'x', steps: [] } });
    await post('/ingest', [...Array.from({ length: 25 }, (_, i) => f(`w${i}`, 'warning')), f('late', 'issue')]);
    const third = (await (await post('/runs/claim', { agentId: 'n3', targetId: 'android', kinds: ['explore'] })).json()) as { knownFindings?: string[] };
    expect(third.knownFindings).toContain('issue late');
    expect(third.knownFindings).toHaveLength(20);
  });

  it('탐색 Run 은 kinds 에 explore 를 밝힌 에이전트에게만 — 옛 에이전트(kinds 없음)는 테스트 Run 만 받는다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    expect(await claim({ targetId: 'android' })).toBeUndefined();
    expect(await claim({ targetId: 'android', kinds: ['tests'] })).toBeUndefined();
    expect(await claim({ targetId: 'android', kinds: ['tests', 'explore'] })).toMatchObject({ run: { runId: `${c}-x`, kind: 'explore', explore } });
  });

  it('kinds 가 explore 만이면 테스트 Run 은 받지 않는다; 잘못된 kinds 는 400', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'] });
    await post(`/cycles/${c}/runs`, { targetId: 'android', runId: `${c}-t` });
    expect(await claim({ targetId: 'android', kinds: ['explore'] })).toBeUndefined();
    expect((await post('/runs/claim', { agentId: 'n', targetId: 'android', kinds: ['bugbash'] })).status).toBe(400);
  });
});

describe('버려진 탐색 Run', () => {
  it('같은 목표로 대체되고, 테스트 재시도 한도(retriesUsed)를 쓰지 않는다', async () => {
    const c = cid();
    await post('/cycles', { cycleId: c, build: 'b', targets: ['android'], retryLimit: 1 });
    await post(`/cycles/${c}/runs`, { targetId: 'android', kind: 'explore', explore, runId: `${c}-x` });
    await post('/runs/claim', { agentId: 'n', targetId: 'android', kinds: ['tests', 'explore'] });
    await post('/ingest', [{ ...base(`${c}-x0`, 0, `${c}-x`), type: 'run.started', cycleId: c, targetId: 'android', kind: 'explore' }]);
    const r = await sweepAbandoned(events, cycles, c, { nowMs: now + 10 * 60_000, graceMs: 60_000 });
    expect(r.abandoned).toEqual([`${c}-x`]);
    const regs = await cycles.runsForCycle(c);
    expect(regs.find((x) => x.replaces === `${c}-x`)).toMatchObject({ kind: 'explore', explore });
    const v = (await (await fetch(url(`/cycles/${c}`))).json()) as CycleView;
    expect(v.retriesUsed).toEqual({ android: 0 });
  });
});

// 운영 기본 저장소(SQLite)에서도: 등록 레코드의 kind·explore 가 남고, 클레임 종류 검사와 Cycle 집계가 같다
describe('SQLite 저장소', () => {
  it('탐색 Run 을 저장·클레임·집계한다', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { openSqlite, createSqliteCycleStore, createSqliteEventStore } = await import('../src/index.ts');
    await server.close();
    const db = openSqlite(join(mkdtempSync(join(tmpdir(), 'explore-sqlite-')), 'cp.db'));
    server = await serveControlPlane(createSqliteEventStore(db), { cycles: createSqliteCycleStore(db), leaseTtlMs: 60_000, now: () => now });
    await post('/cycles', { cycleId: 'cs', build: 'b', targets: ['android'] });
    await post('/cycles/cs/runs', { targetId: 'android', kind: 'explore', explore, runId: 'cs-x' });
    expect((await post('/runs/claim', { agentId: 'n', targetId: 'android' })).status).toBe(204);
    const claimed = (await (await post('/runs/claim', { agentId: 'n', targetId: 'android', kinds: ['explore'] })).json()) as { run: RunRegistration };
    expect(claimed.run).toMatchObject({ runId: 'cs-x', kind: 'explore', explore });
    await post('/ingest', exploreEvents('cs-x', 'cs'));
    const v = (await (await fetch(url('/cycles/cs'))).json()) as CycleView;
    expect(v.explores).toEqual([expect.objectContaining({ runId: 'cs-x', issues: 1, warnings: 1, endedBy: 'covered' })]);
    expect(v.state).toBe('draft');
  });
});
