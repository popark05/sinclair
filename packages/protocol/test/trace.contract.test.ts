// 트레이스 형식 계약(console-trace 01): 러너가 쓰고 Studio·Console 이 읽는다. 닫힌 검증 — 모르는 필드·다른 버전·폴더 밖 파일 이름은 거부.
// 업로드 키(<attemptId>.<파일>)도 이 형식의 파일 이름 규칙을 따른다(traceArtifactKey).
import { describe, it, expect } from 'vitest';
import { parseTrace, TRACE_SCHEMA, traceArtifactKey, traceFileOfKey, type Trace } from '../src/index.ts';

const ok: Trace = { schema: TRACE_SCHEMA, runId: 'r', attemptId: 'a', testId: 't', attemptNo: 1, startedAt: '2026-11-29T00:00:00.000Z', result: 'passed', steps: [{ index: 0, kind: 'locator', instruction: 'tap', durationMs: 5, modelCalls: 0, screenshot: '000.png', tree: '000.tree.json', target: { x: 1, y: 2, width: 3, height: 4 }, turns: [{ tool: 'tap', ref: '@e1', result: 'ok', change: '화면 바뀜' }] }] };

describe('parseTrace', () => {
  it('올바른 형식은 통과, 모르는 필드·다른 버전·파일 이름이 경로를 벗어나면 거부', () => {
    expect(parseTrace(ok)).toEqual({ ok: true, value: ok });
    expect(parseTrace({ ...ok, extra: 1 }).ok).toBe(false);
    expect(parseTrace({ ...ok, schema: 99 }).ok).toBe(false);
    expect(parseTrace({ ...ok, steps: [{ ...ok.steps[0]!, screenshot: '../../etc/passwd' }] }).ok).toBe(false);
    expect(parseTrace({ ...ok, steps: [{ ...ok.steps[0]!, turns: [{ result: 'maybe' }] }] }).ok).toBe(false);
  });
  it('턴의 단계별 시간은 선택: 없는 옛 트레이스도 읽히고, 있으면 닫힌 검사를 한다', () => {
    const withTiming = (timing: unknown) => parseTrace({ ...ok, steps: [{ ...ok.steps[0]!, kind: 'act', turns: [{ result: 'ok' }, { result: 'ok', timing }] }] }).ok;
    const t = { observeMs: 10, modelMs: 20, guardMs: 0, performMs: 5 };
    expect(withTiming(t)).toBe(true);
    expect(withTiming({ ...t, reads: 6 })).toBe(true);
    expect(withTiming({ ...t, reads: -1 })).toBe(false);
    expect(withTiming({ ...t, extra: 1 })).toBe(false);
    expect(withTiming({ observeMs: 10 })).toBe(false);
  });
});

describe('트레이스 아티팩트 키', () => {
  const attempt = '3f2a1b4c-0000-4000-8000-000000000001';
  it('<attemptId>.<파일> 이고, 키에서 시도·파일을 되찾는다', () => {
    expect(traceArtifactKey(attempt, 'trace.json')).toBe(`${attempt}.trace.json`);
    expect(traceArtifactKey(attempt, '003.png')).toBe(`${attempt}.003.png`);
    expect(traceFileOfKey(`${attempt}.003.tree.json`)).toEqual({ attemptId: attempt, file: '003.tree.json' });
  });
  it('폴더 밖 파일·점으로 시작하는 이름은 키가 되지 않는다', () => {
    expect(() => traceArtifactKey(attempt, '../x.png')).toThrow();
    expect(traceFileOfKey('noattempt')).toBeUndefined();
    expect(traceFileOfKey(`${attempt}...png`)).toBeUndefined();
  });
});
