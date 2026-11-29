// Studio '이 테스트만 실행'(studio-2 04): only 로 이름이 맞는 테스트만 돌리고(나머지는 돌지도 보고하지도 않는다), collectTests 로 파일의 테스트 목록을 얻는다.
import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { runTests, collectTests } from '../src/index.ts';

const fixture = (name: string) => path.resolve(import.meta.dirname, 'fixtures', name);
const engine = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });

describe('only·collectTests', () => {
  it('collectTests: 파일마다 테스트 이름(describe 경로 포함)과 skip 여부, 돌리지 않는다', async () => {
    const e = engine();
    expect(await collectTests([fixture('mixed.sinclair.ts')])).toEqual([
      { file: fixture('mixed.sinclair.ts'), name: '로그인 버튼이 보인다', skip: false },
      { file: fixture('mixed.sinclair.ts'), name: '없는 요소를 기다리다 실패한다', skip: false },
      { file: fixture('mixed.sinclair.ts'), name: '아직 안 만든 기능', skip: true },
      { file: fixture('mixed.sinclair.ts'), name: '실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', skip: false },
    ]);
    expect(e.performed).toEqual([]);
  });

  it('only: 그 이름만 돌고 보고한다', async () => {
    const report = await runTests([fixture('mixed.sinclair.ts')], { engine: engine(), timeoutMs: 200, only: ['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다'] });
    expect(report.tests.map((t) => [t.name, t.result])).toEqual([['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', 'passed']]);
    expect(report.events.filter((e) => e.type === 'attempt.started')).toHaveLength(1);
  });
});
