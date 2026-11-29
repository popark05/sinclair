// 디버그 게이트(studio-2 01): Studio 가 실행을 스텝 앞·실패 직후에 멈춰 그 순간의 기기를 본다.
// 기다리는 동안 러너는 엔진을 건드리지 않고, 실패 훅은 시도를 끝내기 전(아티팩트·restart·attempt.finished 전)에 불린다. DebugStop 은 그 자리에서 run 을 끝낸다.
import { describe, it, expect as vexpect } from 'vitest';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import type { RunEvent } from '@sinclair/protocol';
import { runTests, DebugStop, type DebugStepInfo, type DebugFailureInfo } from '../src/index.ts';

const fixture = (name: string) => path.resolve(import.meta.dirname, 'fixtures', name);
const engine = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const collect = () => { const events: RunEvent[] = []; return { events, reporter: { onEvent: (e: RunEvent) => { events.push(e); } } }; };

describe('debug.beforeStep', () => {
  it('스텝마다 실행 전에 기다린다(테스트·시도·순번·종류·지시) — 기다리는 동안 엔진에 액션이 가지 않는다', async () => {
    const e = engine();
    const seen: DebugStepInfo[] = [];
    let release!: () => void;
    let first = true;
    const run = runTests([fixture('mixed.sinclair.ts')], {
      engine: e, timeoutMs: 200,
      debug: { beforeStep: async (s) => { seen.push(s); if (first) { first = false; await new Promise<void>((r) => { release = r; }); } } },
    });
    await vexpect.poll(() => seen.length).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    vexpect(e.performed).toEqual([]); // 첫 스텝 앞에서 멈춰 있다
    release();
    const report = await run;
    vexpect(seen.map((s) => [s.testId, s.attemptNo, s.stepIndex, s.kind])).toEqual([
      ['로그인 버튼이 보인다', 1, 0, 'assert'],
      ['없는 요소를 기다리다 실패한다', 1, 0, 'locator'],
      ['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', 1, 0, 'locator'],
      ['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', 1, 1, 'assert'],
    ]);
    vexpect(seen[1]!.instruction).toMatch(/^tap .*없는 문구/);
    vexpect(report.tests.map((t) => t.result)).toEqual(['passed', 'failed', 'skipped', 'passed']);
  });

  it('DebugStop 을 던지면 그 시도는 skipped(stopped), 남은 테스트도 skipped, run 은 cancelled', async () => {
    const { events, reporter } = collect();
    const report = await runTests([fixture('three.sinclair.ts')], {
      engine: engine(), timeoutMs: 200, reporter,
      debug: { beforeStep: async (s) => { if (s.testId === '둘째') throw new DebugStop(); } },
    });
    vexpect(report.tests.map((t) => [t.result, t.errorCode])).toEqual([['passed', undefined], ['skipped', 'stopped'], ['skipped', 'cancelled']]);
    vexpect(report.cancelled?.reason).toMatch(/중지/);
    vexpect(events.at(-1)).toMatchObject({ type: 'run.finished', state: 'cancelled' });
  });
});

describe('debug.onFailure', () => {
  it('실패한 스텝 직후, 아티팩트·restart·attempt.finished 전에 불린다(기기가 실패한 그 화면)', async () => {
    const e = engine();
    const { events, reporter } = collect();
    const calls: Array<{ info: DebugFailureInfo; finishedBefore: boolean; sessionCalls: string[] }> = [];
    await runTests([fixture('mixed.sinclair.ts')], {
      engine: e, timeoutMs: 200, reporter,
      debug: { onFailure: async (info) => { calls.push({ info, finishedBefore: events.filter((x) => x.type === 'attempt.finished').length === 2, sessionCalls: [...e.sessionCalls] }); } },
    });
    vexpect(calls).toHaveLength(1);
    vexpect(calls[0]!.info).toMatchObject({ testId: '없는 요소를 기다리다 실패한다', attemptNo: 1, stepIndex: 0, kind: 'locator', error: vexpect.stringMatching(/없는 문구/) });
    vexpect(calls[0]!.finishedBefore).toBe(false); // 그 시도의 attempt.finished 는 아직(앞 테스트 하나만 끝남)
    vexpect(calls[0]!.sessionCalls.filter((c) => c === 'restart')).toHaveLength(0); // 실패 뒤 restart 전
  });

  it('실패에서 DebugStop: 그 시도는 failed 그대로, 남은 재시도·테스트는 돌지 않고 run 은 cancelled', async () => {
    const report = await runTests([fixture('mixed.sinclair.ts')], {
      engine: engine(), timeoutMs: 200, retries: 2,
      debug: { onFailure: async () => { throw new DebugStop(); } },
    });
    vexpect(report.tests.map((t) => [t.name, t.result, t.attempts])).toEqual([
      ['로그인 버튼이 보인다', 'passed', 1], ['없는 요소를 기다리다 실패한다', 'failed', 1], ['아직 안 만든 기능', 'skipped', 1], ['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', 'skipped', 1],
    ]);
    vexpect(report.tests[3]!.errorCode).toBe('cancelled');
    vexpect(report.cancelled?.reason).toMatch(/중지/);
  });
});
