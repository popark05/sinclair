// @vitest-environment node
// Studio 실행 관리자(studio-2 04): 테스트 폴더의 파일을 지금 기기 엔진으로 돌려 러너 이벤트를 흘리고, 끝나면 결과·트레이스 폴더를 알린다. 중지는 다음 스텝 앞에서.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { createTestRunManager, type TestRunEvent } from '../src/worker/test-runs.ts';

vi.setConfig({ testTimeout: 30_000 }); // 실패 테스트는 locator 기한(기본 10초)까지 기다린다
const testsDir = path.resolve(import.meta.dirname, 'fixtures');
let traceDir: string;
beforeEach(() => { traceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-trace-')); });
afterEach(() => { fs.rmSync(traceDir, { recursive: true, force: true }); });

function setup() {
  const events: Array<{ runId: string; ev: TestRunEvent }> = [];
  let done!: (v: unknown) => void;
  const finished = new Promise((r) => { done = r; });
  const m = createTestRunManager({
    engineFor: async () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) }),
    agent: async () => { throw new Error('API 키 없음'); },
    emit: (runId, ev) => { events.push({ runId, ev }); if (ev.type === 'done') done(ev); },
  });
  return { m, events, finished };
}

describe('createTestRunManager', () => {
  it('목록: 파일의 테스트 이름', async () => {
    expect(await setup().m.list(testsDir, 'two.sinclair.ts')).toEqual([{ name: '로그인하면 환영 문구', skip: false }, { name: '없는 문구', skip: false }]);
  });

  it('실행: 러너 이벤트를 흘리고, 끝나면 테스트별 결과와 트레이스 폴더(스텝마다 화면)', async () => {
    const { m, events, finished } = setup();
    const { runId } = await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', traceDir });
    const done = (await finished) as Extract<TestRunEvent, { type: 'done' }>;
    const types = events.filter((e) => e.ev.type === 'event').map((e) => (e.ev as Extract<TestRunEvent, { type: 'event' }>).event.type);
    expect(types[0]).toBe('run.started');
    expect(types).toContain('step.recorded');
    expect(types.at(-1)).toBe('run.finished');
    expect(events.every((e) => e.runId === runId)).toBe(true);
    expect(done.tests.map((t) => [t.name, t.result])).toEqual([['로그인하면 환영 문구', 'passed'], ['없는 문구', 'failed']]);
    expect(done.tests[1]!.error).toMatch(/없는 문구/);
    expect(fs.readdirSync(path.join(done.traceDir!)).length).toBe(2); // 시도 둘의 트레이스
  });

  it('이 테스트만(only)', async () => {
    const { m, finished } = setup();
    await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', only: ['없는 문구'], traceDir });
    expect(((await finished) as Extract<TestRunEvent, { type: 'done' }>).tests.map((t) => t.name)).toEqual(['없는 문구']);
  });

  it('중지: 다음 스텝 앞에서 멈추고 남은 것은 돌지 않는다(run cancelled)', async () => {
    const { m, finished } = setup();
    const { runId } = await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', traceDir });
    m.stop(runId);
    const done = (await finished) as Extract<TestRunEvent, { type: 'done' }>;
    expect(done.cancelled).toBe(true);
    expect(done.tests.map((t) => t.result)).toEqual(['skipped', 'skipped']);
  });

  it('테스트 폴더 밖 파일은 거부', async () => {
    await expect(setup().m.start({ deviceId: 'D1', testsDir, file: '../x.sinclair.ts', traceDir })).rejects.toThrow(/폴더 밖/);
  });

  // 05: 멈춤 — 실패에서 멈춤(기본은 호출자가 켠다)·한 스텝씩, 멈춘 동안 기다리고 계속·다음 스텝·중지
  it('실패에서 멈춤: 실패 스텝에서 paused(failure, 어디서·왜)를 보내고 계속을 기다린다', async () => {
    const { m, events, finished } = setup();
    const { runId } = await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', traceDir, pauseOnFailure: true });
    await vi.waitFor(() => expect(events.some((e) => e.ev.type === 'paused')).toBe(true), { timeout: 20_000 });
    const paused = events.find((e) => e.ev.type === 'paused')!.ev as Extract<TestRunEvent, { type: 'paused' }>;
    expect(paused).toMatchObject({ reason: 'failure', at: { testId: '없는 문구', kind: 'locator', error: expect.stringMatching(/없는 문구/) } });
    expect(events.some((e) => e.ev.type === 'done')).toBe(false); // 기다리는 중
    m.resume(runId, 'continue');
    const done = (await finished) as Extract<TestRunEvent, { type: 'done' }>;
    expect(done.tests.map((t) => t.result)).toEqual(['passed', 'failed']);
    expect(events.some((e) => e.ev.type === 'resumed')).toBe(true);
  });

  it('한 스텝씩: 스텝마다 앞에서 멈추고, 다음 스텝은 하나만 나아가며, 계속은 끝까지', async () => {
    const { m, events, finished } = setup();
    const { runId } = await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', only: ['로그인하면 환영 문구'], traceDir, stepMode: true });
    const pauses = () => events.filter((e) => e.ev.type === 'paused').map((e) => (e.ev as Extract<TestRunEvent, { type: 'paused' }>).at.stepIndex);
    await vi.waitFor(() => expect(pauses()).toEqual([0]));
    m.resume(runId, 'step');
    await vi.waitFor(() => expect(pauses()).toEqual([0, 1]));
    m.resume(runId, 'continue');
    expect(((await finished) as Extract<TestRunEvent, { type: 'done' }>).tests[0]!.result).toBe('passed');
    expect(pauses()).toEqual([0, 1]);
  });

  it('멈춘 동안 중지: 그 자리에서 끝(cancelled)', async () => {
    const { m, events, finished } = setup();
    const { runId } = await m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', traceDir, stepMode: true });
    await vi.waitFor(() => expect(events.some((e) => e.ev.type === 'paused')).toBe(true));
    m.stop(runId);
    const done = (await finished) as Extract<TestRunEvent, { type: 'done' }>;
    expect(done.cancelled).toBe(true);
    expect(done.tests.map((t) => [t.result, t.errorCode])).toEqual([['skipped', 'stopped'], ['skipped', 'cancelled']]);
  });

  // 코드 리뷰 c2: 자리를 await 뒤에 잡아, 시작이 끝나기 전에 온 두 번째 실행·세션 시작이 검사를 통과했다
  it('시작하는 순간(기다리기 전) 자리를 잡는다: busy 가 곧바로 참, 겹친 두 번째 실행은 거부', async () => {
    const { m, finished } = setup();
    const first = m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', only: ['로그인하면 환영 문구'], traceDir });
    expect(m.busy()).toBe(true);
    await expect(m.start({ deviceId: 'D1', testsDir, file: 'two.sinclair.ts', traceDir })).rejects.toThrow(/이미 실행 중/);
    await first;
    await finished;
    await vi.waitFor(() => expect(m.busy()).toBe(false));
  });

  it('시작이 실패하면(폴더 밖) 자리를 돌려준다', async () => {
    const { m } = setup();
    await expect(m.start({ deviceId: 'D1', testsDir, file: '../x.sinclair.ts', traceDir })).rejects.toThrow();
    expect(m.busy()).toBe(false);
  });
});

