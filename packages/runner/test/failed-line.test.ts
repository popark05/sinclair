// 실패한 자리의 줄: Studio 가 편집기에 표시한다. 오류는 러너 안에서 던져지므로 스택에서 테스트 파일의 줄을 찾는다.
// 실제 실행과 같은 node 로 돌린다: vitest 는 파일을 바꿔 불러 줄 번호가 다르다.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { failedLine } from '../src/runner.ts';

const file = path.resolve(import.meta.dirname, 'fixtures/lines.sinclair.ts');
const url = (p: string): string => JSON.stringify(path.resolve(import.meta.dirname, p));
const script = `
import { runTests } from ${url('../src/runner.ts')};
import { FakeEngine } from ${url('../../protocol/src/testing/fake-engine.ts')};
const paused = [];
const r = await runTests([${JSON.stringify(file)}], { engine: new FakeEngine({ root: { ref: '@r', role: 'root', children: [] } }), timeoutMs: 200, debug: { onFailure: async (f) => { paused.push(f.line); } } });
console.log(JSON.stringify({ lines: r.tests.map((t) => t.line ?? null), paused }));`;

describe('실패한 줄', () => {
  it('기대·조작·도우미 안의 줄, 통과면 없음. 멈춤 훅에도 같은 줄', { timeout: 30_000 }, () => {
    const out = execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(JSON.parse(out.trim().split('\n').at(-1)!)).toEqual({ lines: [5, 9, 13, null], paused: [5, 9, 13] });
  });
  it('그 파일이 스택에 없으면 모른다', () => {
    const e = new Error('x'); e.stack = 'Error: x\n    at f (file:///other.ts:3:1)';
    expect(failedLine(e, file)).toBeUndefined();
  });
});
