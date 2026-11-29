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
});
