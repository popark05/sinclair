// @vitest-environment node
// 조건 타깃: POST /cycles 가 이름·조건 타깃을 받고, targetId 없는 클레임이 조건에 맞는 빈 기기에 Run 을 준다(오래 쉰 기기 먼저).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { RunEvent } from '@sinclair/protocol';
import { createMemoryEventStore, serveControlPlane, type ControlPlaneServer, type CycleView } from '../src/index.ts';
import { base } from './fixtures.ts';

let server: ControlPlaneServer;
let now = Date.parse('2026-11-08T00:00:00.000Z');
beforeEach(async () => { now = Date.parse('2026-11-08T00:00:00.000Z'); server = await serveControlPlane(createMemoryEventStore(), { leaseTtlMs: 60_000, now: () => now }); });
afterEach(async () => { await server.close(); });
const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
const post = (p: string, body: unknown) => fetch(url(p), { method: 'POST', body: JSON.stringify(body) });
const put = (agentId: string, devices: unknown[]) => fetch(url(`/fleet/nodes/${agentId}`), { method: 'PUT', body: JSON.stringify({ devices }) });
type Claimed = { run: { runId: string; targetId: string; lease: { deviceId?: string } } };
const claim = async (body: unknown): Promise<Claimed | undefined> => { const r = await post('/runs/claim', body); return r.status === 200 ? ((await r.json()) as Claimed) : undefined; };
const dev = (id: string, osVersion: string, model = 'SM-N981N') => ({ id, platform: 'android', model, osVersion, connection: 'device', helper: 'ready', locked: false });
const finish = (runId: string, deviceId: string, s: number) => post('/ingest', [
  { ...base(`${runId}-0`, s, runId), type: 'run.started', cycleId: 'c', targetId: 'any', deviceId },
  { ...base(`${runId}-1`, s + 1, runId), type: 'run.finished', state: 'finished' },
] satisfies RunEvent[]);

describe('조건 타깃 (HTTP)', () => {
  it('POST /cycles 는 이름과 조건 타깃을 섞어 받고 Cycle 뷰에 조건이 보인다; 잘못된 조건은 400', async () => {
    const res = await post('/cycles', { cycleId: 'c', build: 'b', targets: ['legacy', { id: 'a13', platform: 'android', osVersion: { min: '13' } }] });
    expect(res.status).toBe(201);
    const v = (await (await fetch(url('/cycles/c'))).json()) as CycleView;
    expect(v.targets).toEqual(['legacy', 'a13']);
    expect(v.targetSelectors).toEqual({ a13: { id: 'a13', platform: 'android', osVersion: { min: '13' } } });
    const bad = await post('/cycles', { build: 'b', targets: [{ id: 'x', platform: 'android', osVersion: { min: 'thirteen' } }] });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ errors: [expect.stringMatching(/osVersion\.min/)] });
  });

  it('targetId 없는 클레임: 조건에 맞는 빈 기기에만 Run 을 주고(Android 13 이상 → 13 기기만), 맞는 기기가 없으면 대기', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: [{ id: 'a13', platform: 'android', osVersion: { min: '13' } }] });
    await post('/cycles/c/runs', { targetId: 'a13', runId: 'r1' });
    await put('n', [dev('OLD-12', '12'), dev('NEW-13', '13')]);
    expect(await claim({ agentId: 'n', devices: ['OLD-12'] })).toBeUndefined(); // 12 만 내놓으면 대기
    expect(await claim({ agentId: 'n', devices: ['OLD-12', 'NEW-13'] })).toMatchObject({ run: { runId: 'r1', targetId: 'a13', lease: { deviceId: 'NEW-13' } } });
  });

  it('모델 지정 조건, 이름 타깃은 노드가 선언한 이름일 때만; Fleet 에 없는 기기는 조건 타깃을 받지 못한다', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: ['legacy', { id: 'note20', platform: 'android', model: 'SM-N981N' }] });
    await post('/cycles/c/runs', { targetId: 'legacy', runId: 'rl' });
    await post('/cycles/c/runs', { targetId: 'note20', runId: 'rn' });
    await put('n', [dev('PIXEL', '14', 'Pixel 7'), dev('NOTE', '13')]);
    // 선언 없이: 이름 타깃(rl)은 건너뛰고 조건에 맞는 rn 을 NOTE 로
    expect(await claim({ agentId: 'n', devices: ['PIXEL', 'NOTE'] })).toMatchObject({ run: { runId: 'rn', lease: { deviceId: 'NOTE' } } });
    // 선언하면 이름 타깃도 받는다(남은 기기 PIXEL 로)
    expect(await claim({ agentId: 'n', devices: ['PIXEL'], targets: ['legacy'] })).toMatchObject({ run: { runId: 'rl', lease: { deviceId: 'PIXEL' } } });
    // Fleet 에 보고하지 않은 기기는 속성을 몰라 조건 타깃을 받지 못한다
    await post('/cycles/c/runs', { targetId: 'note20', runId: 'rn2' });
    expect(await claim({ agentId: 'other', devices: ['UNKNOWN'] })).toBeUndefined();
  });

  it('맞는 빈 기기가 여럿이면 가장 오래 쉰 기기 먼저(한 번도 안 쓴 기기가 가장 앞); 셀에 돈 기기가 보인다', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: [{ id: 'any', platform: 'android' }] });
    for (const r of ['r1', 'r2', 'r3']) await post('/cycles/c/runs', { targetId: 'any', runId: r });
    await put('n', [dev('D1', '13'), dev('D2', '13')]);
    const a = await claim({ agentId: 'n', devices: ['D1', 'D2'] }); // 둘 다 처음: 후보 순서대로 D1
    expect(a!.run.lease.deviceId).toBe('D1');
    await finish('r1', 'D1', 0);
    now += 1_000;
    const b = await claim({ agentId: 'n', devices: ['D1', 'D2'] }); // D2 는 한 번도 안 씀 → D2
    expect(b!.run.lease.deviceId).toBe('D2');
    await finish('r2', 'D2', 2);
    now += 1_000;
    const c = await claim({ agentId: 'n', devices: ['D1', 'D2'] }); // D1 이 더 오래 쉼
    expect(c!.run.lease.deviceId).toBe('D1');
    await post('/ingest', [{ ...base('t-a', 5, 'r1'), type: 'attempt.started', attemptId: 'a1', testId: '로그인', attemptNo: 1 }, { ...base('t-b', 6, 'r1'), type: 'attempt.finished', attemptId: 'a1', result: 'passed', artifacts: [] }] satisfies RunEvent[]);
    const v = (await (await fetch(url('/cycles/c'))).json()) as CycleView;
    expect(v.matrix['로그인']!.any).toMatchObject({ verdict: 'passed', deviceId: 'D1' });
  });

  it('deviceId 조건(studio-console 02): 같은 모델의 다른 기기가 비어 있어도 그 기기만 받는다', async () => {
    await put('n', [dev('PHONE-A', '13'), dev('PHONE-B', '13')]);
    await post('/cycles', { cycleId: 'cd', build: 'b', targets: [{ id: 'studio', platform: 'android', deviceId: 'PHONE-B' }] });
    await post('/cycles/cd/runs', { targetId: 'studio', runId: 'rd' });
    expect(await claim({ agentId: 'n', devices: ['PHONE-A'] })).toBeUndefined();
    expect(await claim({ agentId: 'n', devices: ['PHONE-A', 'PHONE-B'] })).toMatchObject({ run: { runId: 'rd', lease: { deviceId: 'PHONE-B' } } });
  });

  it('targetId 를 주는 기존 클레임도 조건 타깃이면 기기가 맞아야 한다', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: [{ id: 'a14', platform: 'android', osVersion: { min: '14' } }] });
    await post('/cycles/c/runs', { targetId: 'a14', runId: 'r1' });
    await put('n', [dev('D13', '13'), dev('D14', '14')]);
    expect(await claim({ agentId: 'n', targetId: 'a14', devices: ['D13'] })).toBeUndefined();
    expect(await claim({ agentId: 'n', targetId: 'a14', devices: ['D13', 'D14'] })).toMatchObject({ run: { lease: { deviceId: 'D14' } } });
  });

  it('이름 타깃을 여럿 선언한 노드는 등록 순서(오래된 Run 먼저)로 받는다 — 타깃별로 번갈아 주지 않는다(의도된 FIFO)', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: ['android', 'ios'] });
    await post('/cycles/c/runs', { targetId: 'android', runId: 'a1' });
    await post('/cycles/c/runs', { targetId: 'android', runId: 'a2' });
    await post('/cycles/c/runs', { targetId: 'ios', runId: 'i1' });
    const order: string[] = [];
    for (const d of ['D1', 'D2', 'D3']) order.push((await claim({ agentId: 'n', devices: [d], targets: ['android', 'ios'] }))!.run.runId);
    expect(order).toEqual(['a1', 'a2', 'i1']);
  });

  it('조건 타깃의 버려진 Run 은 같은 조건으로 다른 기기에서 대체되고, 대체 사슬의 두 행에 각자의 기기가 보인다', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: [{ id: 'any', platform: 'android' }] });
    await post('/cycles/c/runs', { targetId: 'any', runId: 'r1' });
    await put('n', [dev('D1', '13'), dev('D2', '13')]);
    expect((await claim({ agentId: 'n', devices: ['D1'] }))!.run.lease.deviceId).toBe('D1');
    await post('/ingest', [{ ...base('r1-0', 0, 'r1'), type: 'run.started', cycleId: 'c', targetId: 'any', deviceId: 'D1' }] satisfies RunEvent[]); // 시작했다가 죽음
    now += 2 * 60_000 + 1; // lease 만료 + 유예
    await put('n', [dev('D1', '13'), dev('D2', '13')]);
    const rep = await claim({ agentId: 'n', devices: ['D1', 'D2'] });
    expect(rep).toMatchObject({ run: { runId: 'retry:r1', targetId: 'any', lease: { deviceId: 'D2' } } }); // D2 는 한 번도 안 씀
    const v = (await (await fetch(url('/cycles/c'))).json()) as CycleView;
    expect(v.runs.map((r) => [r.runId, r.state, r.lease?.deviceId, r.replaces ?? r.replacedBy])).toEqual([['r1', 'infra-failed', 'D1', 'retry:r1'], ['retry:r1', 'queued', 'D2', 'r1']]);
  });
});

describe('이름 타깃의 기기 플랫폼(namedDevices)', () => {
  // 실기기: --app(Android 앱)만 준 노드가 이름 타깃 android 의 Run 을 함께 꽂힌 iPhone 으로 받아 "설치되지 않은 앱" 으로 막혔다(2026-11-28)
  const ios = (id: string) => ({ id, platform: 'ios', model: 'iPhone11,6', osVersion: '17.6.1', connection: 'device', helper: 'ready' });

  it('클레임이 namedDevices 를 주면 이름 타깃은 그 기기에만 임대한다(맞는 기기가 없으면 대기)', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: ['android'] });
    await post('/cycles/c/runs', { targetId: 'android', runId: 'r1' });
    await put('n', [ios('IPHONE'), dev('PIXEL', '13')]);
    expect(await claim({ agentId: 'n', devices: ['IPHONE'], targets: ['android'], namedDevices: [] })).toBeUndefined();
    expect(await claim({ agentId: 'n', devices: ['IPHONE', 'PIXEL'], targets: ['android'], namedDevices: ['PIXEL'] })).toMatchObject({ run: { runId: 'r1', lease: { deviceId: 'PIXEL' } } });
  });

  it('namedDevices 가 없으면(옛 에이전트) 지금처럼 내놓은 기기 중 아무것이나', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: ['android'] });
    await post('/cycles/c/runs', { targetId: 'android', runId: 'r1' });
    await put('n', [ios('IPHONE')]);
    expect(await claim({ agentId: 'n', devices: ['IPHONE'], targets: ['android'] })).toMatchObject({ run: { runId: 'r1', lease: { deviceId: 'IPHONE' } } });
  });

  it('조건 타깃은 namedDevices 와 무관하게 조건으로만 고른다', async () => {
    await post('/cycles', { cycleId: 'c', build: 'b', targets: [{ id: 'iphone', platform: 'ios' }] });
    await post('/cycles/c/runs', { targetId: 'iphone', runId: 'r1' });
    await put('n', [ios('IPHONE'), dev('PIXEL', '13')]);
    expect(await claim({ agentId: 'n', devices: ['IPHONE', 'PIXEL'], namedDevices: ['PIXEL'] })).toMatchObject({ run: { runId: 'r1', lease: { deviceId: 'IPHONE' } } });
  });

  it('namedDevices 는 devices 의 부분집합인 문자열 배열이어야 한다(400)', async () => {
    expect((await post('/runs/claim', { agentId: 'n', devices: ['A'], namedDevices: 'A' })).status).toBe(400);
    expect((await post('/runs/claim', { agentId: 'n', devices: ['A'], namedDevices: ['B'] })).status).toBe(400);
  });
});
