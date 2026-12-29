// 턴 시간 분해(screen-vision 01): 관찰·모델·안전망·실행에 쓴 시간과 화면 읽기 횟수. 모델 요청에는 싣지 않는다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { runAct, scriptedExecutor, type StepExecutor, type ToolCall } from '../src/index.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 관찰 10ms, 실행 30ms 걸리는 기기 */
function slowEngine() {
  const engine = new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
  const observe = engine.observe.bind(engine), perform = engine.perform.bind(engine);
  let reads = 0;
  return Object.assign(engine, {
    observe: async (o?: { pixels?: boolean }) => { reads++; await wait(10); return observe(o); },
    perform: async (...a: Parameters<typeof perform>) => { reads += 4; await wait(30); return perform(...a); },
    screenReads: () => reads,
  });
}
/** 답에 200ms 걸리는 모델 */
function slowModel(script: ToolCall[]) {
  const exec = scriptedExecutor(script);
  const next = exec.next.bind(exec);
  exec.next = async (...a) => { await wait(200); return next(...a); };
  return exec;
}

describe('턴 시간 분해', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const run = async (engine: FakeEngine, executor: StepExecutor) => {
    const p = runAct(engine, '로그인', { executor });
    await vi.runAllTimersAsync();
    return p;
  };

  it('턴마다 단계별 시간과 읽기 횟수를 기록과 같은 순서로 준다(거부된 턴 포함)', async () => {
    const exec = slowModel([
      { name: 'tap', input: { ref: '@e99' } }, // 없는 ref: 안전망 앞에서 거부
      { name: 'tap', input: { ref: '@e4' } },
      { name: 'done', input: { summary: '됨' } },
    ]);
    const r = await run(slowEngine(), exec);
    expect(r.history.map((h) => h.result)).toEqual(['rejected', 'ok', 'ok']);
    expect(r.timings).toEqual([
      { observeMs: 10, modelMs: 200, guardMs: 0, performMs: 0, reads: 1 },
      { observeMs: 10, modelMs: 200, guardMs: 10, performMs: 30, reads: 6 },
      { observeMs: 10, modelMs: 200, guardMs: 0, performMs: 0, reads: 1 },
    ]);
    expect(JSON.stringify(exec.requests)).not.toMatch(/observeMs|performMs/);
  });

  it('실행 중 실패한 턴도 실행 시간이 남고, 횟수를 세지 않는 엔진이면 reads 가 없다', async () => {
    const engine = new FakeEngine({ root: LOGIN_SCREEN });
    engine.perform = async () => { await wait(30); throw new Error('안 눌림'); };
    const r = await run(engine, slowModel([{ name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '됨' } }]));
    expect(r.history[0]!.result).toBe('error');
    expect(r.timings![0]).toEqual({ observeMs: 0, modelMs: 200, guardMs: 0, performMs: 30 });
  });

  it('이어서 부른 호출의 턴은 모델 시간이 0 이다', async () => {
    const exec = slowModel([]);
    let n = 0;
    exec.next = async () => {
      await wait(200);
      return n++ === 0
        ? { call: { name: 'type', input: { ref: '@e2', text: 'qa' } }, more: [{ name: 'tap', input: { ref: '@e4' } }] }
        : { call: { name: 'done', input: { summary: '됨' } } };
    };
    const r = await run(slowEngine(), exec);
    expect(r.timings!.map((t) => t.modelMs)).toEqual([200, 0, 200]);
  });
});
