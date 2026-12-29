// 한 파일·한 테스트의 문제가 Run 전체를 끊지 않는다: 파일 로드 실패, 끝나지 않는 테스트. 그리고 app.openUrl.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { EngineError, type RunEvent, type SemanticNode } from '@sinclair/protocol';
import { FakeEngine, loginScenario, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { scriptedExecutor } from '@sinclair/agent';
import { runTests } from '../src/index.ts';

const fixture = (name: string) => path.resolve(import.meta.dirname, 'fixtures', name);
const QUICK = { timeoutMs: 300 } as const;

describe('테스트 파일을 불러오지 못하면', () => {
  it('그 파일 이름의 실패(load-error)로 보고하고, 다른 파일은 계속 돌며, run 은 정상으로 끝난다', async () => {
    const engine = loginScenario();
    const report = await runTests([fixture('load-error.sinclair.ts'), fixture('sample-flaky.sinclair.ts'), fixture('없는파일.sinclair.ts')], { engine, retries: 2, ...QUICK });
    const [bad, , missing] = [report.tests[0]!, report.tests[1]!, report.tests.at(-1)!];
    expect(bad).toMatchObject({ name: 'load-error.sinclair.ts', result: 'failed', errorCode: 'load-error', attempts: 1, error: expect.stringContaining('설정 파일이 없음') });
    expect(missing).toMatchObject({ name: '없는파일.sinclair.ts', result: 'failed', errorCode: 'load-error' });
    expect(report.tests.map((t) => t.name)).not.toContain('등록은 됐지만 돌면 안 됨');
    expect(report.tests.length).toBeGreaterThan(2);
    expect(report.events.at(-1)).toMatchObject({ type: 'run.finished', state: 'finished' });
    // 제어 평면에서도 이유가 보이게 스텝 하나로 남긴다
    const step = report.events.find((e): e is Extract<RunEvent, { type: 'step.recorded' }> => e.type === 'step.recorded')!;
    expect(step.instruction).toContain('설정 파일이 없음');
  });

  it('이미 확정된 결과(skipTests)면 다시 보고하지 않고, 취소된 뒤에는 불러오지 않는다', async () => {
    const report = await runTests([fixture('load-error.sinclair.ts')], { engine: loginScenario(), skipTests: ['load-error.sinclair.ts'], ...QUICK });
    expect(report.tests).toEqual([]);
    expect(report.skippedSettled).toEqual(['load-error.sinclair.ts']);
  });
});

describe('테스트 기한(testTimeoutMs)', () => {
  it('기한이 지나면 test-timeout 으로 실패하고 다음 테스트로 간다. 옛 테스트 코드는 그 뒤 기기를 건드리지 못한다', async () => {
    const engine = loginScenario();
    const report = await runTests([fixture('hang.sinclair.ts')], { engine, testTimeoutMs: 300, ...QUICK });
    expect(report.tests.map((t) => [t.result, t.errorCode])).toEqual([['failed', 'test-timeout'], ['passed', undefined]]);
    expect(report.tests[0]!.error).toContain('300ms');
    await new Promise((r) => setTimeout(r, 200)); // 옛 테스트가 깨어나 탭을 시도할 시간
    expect(engine.performed).toEqual([]);
    // 끝난 시도에 스텝이 더 붙지 않는다
    const firstEnd = report.events.findIndex((e) => e.type === 'attempt.finished');
    const firstId = (report.events[firstEnd] as { attemptId: string }).attemptId;
    expect(report.events.slice(firstEnd + 1).filter((e) => 'attemptId' in e && e.attemptId === firstId)).toEqual([]);
  });

  it('기한 순간 진행 중이던 기기 호출이 끝난 뒤에 정리(restart)를 시작한다', async () => {
    const log: string[] = [];
    class Slow extends FakeEngine {
      override async locate(q: Parameters<FakeEngine['locate']>[0]) { log.push('locate 시작'); await new Promise((r) => setTimeout(r, 400)); log.push('locate 끝'); return super.locate(q); }
    }
    const engine = new Slow({ root: LOGIN_SCREEN });
    const restart = engine.session.restart;
    (engine.session as { restart: typeof restart }).restart = async (t) => { log.push('restart'); return restart(t); };
    await runTests([fixture('sample.sinclair.ts')], { engine, testTimeoutMs: 100, ...QUICK });
    expect(log).toEqual(['locate 시작', 'locate 끝', 'restart']);
  });

  it('실패한 뒤의 정리(화면 저장·restart)가 끝나지 않아도 기한 뒤에는 다음으로 간다. 늦게 풀린 정리는 기기를 더 건드리지 못한다(실기: USB 디버깅이 꺼져 17분 넘게 멈춤)', async () => {
    const log: string[] = []; let release = (): void => {};
    class Stuck extends FakeEngine {
      override async observe(o?: Parameters<FakeEngine['observe']>[0]) { if (o?.pixels && !log.length) { log.push('화면 저장 시작'); await new Promise<void>((r) => { release = r; }); } return super.observe(o); }
    }
    const engine = new Stuck({ root: LOGIN_SCREEN });
    const restart = engine.session.restart;
    (engine.session as { restart: typeof restart }).restart = async (t) => { log.push('restart'); return restart(t); };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinclair-cleanup-'));
    const t0 = Date.now();
    const report = await runTests([fixture('hang.sinclair.ts')], { engine, artifactsDir: dir, testTimeoutMs: 200, cleanupTimeoutMs: 300, ...QUICK });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(report.tests.map((t) => t.result)).toEqual(['failed', 'passed']);
    release(); await new Promise((r) => setTimeout(r, 100));
    expect(log).toEqual(['화면 저장 시작']); // 멈춘 정리의 restart 가 뒤늦게 나가지 않는다
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('기한 뒤에 늦게 온 실패 화면은 끝난 시도에 붙지 않고 파일도 남기지 않는다', async () => {
    let release = (): void => {};
    class Stuck extends FakeEngine {
      private first = true;
      override async observe(o?: Parameters<FakeEngine['observe']>[0]) { if (o?.pixels && this.first) { this.first = false; await new Promise<void>((r) => { release = r; }); } return super.observe(o); }
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinclair-cleanup-'));
    const report = await runTests([fixture('hang.sinclair.ts')], { engine: new Stuck({ root: LOGIN_SCREEN }), artifactsDir: dir, testTimeoutMs: 200, cleanupTimeoutMs: 300, ...QUICK });
    release(); await new Promise((r) => setTimeout(r, 100));
    expect(report.tests[0]!.artifacts).toEqual([]);
    expect(await fs.readdir(dir)).toEqual([]);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('트레이스 화면 저장이 끝나지 않아도 시도가 끝난다(runner-agent 는 기본으로 트레이스를 켜고, 실패 뒤 정리보다 먼저 이것을 기다린다)', async () => {
    class NoPixels extends FakeEngine {
      override async observe(o?: Parameters<FakeEngine['observe']>[0]) { return o?.pixels ? new Promise<never>(() => {}) : super.observe(o); }
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinclair-trace-'));
    const report = await runTests([fixture('trace-step.sinclair.ts')], { engine: new NoPixels({ root: LOGIN_SCREEN }), trace: { dir, mode: 'on' }, cleanupTimeoutMs: 200, ...QUICK });
    expect(report.tests[0]).toMatchObject({ result: 'passed', warnings: [expect.stringMatching(/트레이스 화면 저장 실패.*200ms/)] });
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('기한 순간 act 의 조작이 오래 걸려도 그 act 의 모델 호출이 기록에 남는다', async () => {
    class SlowTap extends FakeEngine {
      override async perform(...a: Parameters<FakeEngine['perform']>) { await new Promise((r) => setTimeout(r, 1500)); return super.perform(...a); }
    }
    const report = await runTests([fixture('slow-act.sinclair.ts')], { engine: new SlowTap({ root: LOGIN_SCREEN }), testTimeoutMs: 200, agent: { executor: scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: 'x' } }]) }, ...QUICK });
    expect(report.tests[0]).toMatchObject({ errorCode: 'test-timeout' });
    expect(report.events.filter((e) => e.type === 'step.recorded')).toEqual([expect.objectContaining({ kind: 'act', modelCalls: 1 })]);
  });

  it('타이머가 못 재는 큰 기한(2^31ms 이상)은 거부한다', async () => {
    await expect(runTests([fixture('hang.sinclair.ts')], { engine: loginScenario(), testTimeoutMs: 3_000_000_000, ...QUICK })).rejects.toThrow(RangeError);
  });

  it('불러오기가 끝나지 않는 파일은 load-error 로 끝내고 다음 파일로 간다', async () => {
    const report = await runTests([fixture('load-hang.sinclair.ts'), fixture('open-url.sinclair.ts')], { engine: loginScenario(), loadTimeoutMs: 200, ...QUICK });
    expect(report.tests.map((t) => t.errorCode === 'load-error')).toEqual([true, false]);
  });

  it('0 이면 끄고, 디버그 게이트(사람이 멈춰 둔 시간)가 있으면 재지 않는다. 잘못된 값은 거부', async () => {
    const off = await runTests([fixture('hang.sinclair.ts')], { engine: loginScenario(), testTimeoutMs: 0, ...QUICK });
    expect(off.tests.map((t) => t.result)).toEqual(['passed', 'passed']);
    const debug = await runTests([fixture('hang.sinclair.ts')], { engine: loginScenario(), testTimeoutMs: 100, debug: {}, ...QUICK });
    expect(debug.tests.map((t) => t.result)).toEqual(['passed', 'passed']);
    await expect(runTests([], { engine: loginScenario(), testTimeoutMs: -1 })).rejects.toBeInstanceOf(RangeError);
  });
});

describe('app.openUrl', () => {
  const SETTINGS: SemanticNode = { ref: '@s0', role: 'root', children: [{ ref: '@s1', role: 'text', text: '설정' }] };
  it('엔진의 session.openUrl 로 간다', async () => {
    const engine = new FakeEngine({ root: LOGIN_SCREEN, screens: { 'shop://settings': SETTINGS } });
    const report = await runTests([fixture('open-url.sinclair.ts')], { engine, ...QUICK });
    expect(report.tests[0]!.result).toBe('passed');
    expect(engine.sessionCalls).toContain('openUrl shop://settings');
  });
  it('엔진이 못 열면 unsupported-action 으로 실패한다', async () => {
    const engine = loginScenario();
    (engine.session as { openUrl?: unknown }).openUrl = async () => { throw new EngineError('unsupported-action', '못 연다'); };
    const report = await runTests([fixture('open-url.sinclair.ts')], { engine, ...QUICK });
    expect(report.tests[0]).toMatchObject({ result: 'failed', errorCode: 'unsupported-action' });
  });
});
