import { describe, expect, it } from 'vitest';
import type { GraphAction, SemanticNode } from '@sinclair/protocol';
import { CHOICE_SCHEMA, exploreApp, modelChooser } from '../src/index.ts';
import { ButtonApp } from '../src/testing/apps.ts';

const run = (choose: ReturnType<typeof modelChooser>, maxSteps = 200) => exploreApp({ engine: new ButtonApp(), platform: 'android', app: 'com.example.app', settleMs: 0, maxSteps, choose });

describe('모델이 고르기', () => {
  it('내놓은 번호의 조작을 하고, 이미 해 본 것과 간 곳을 질문에 싣는다', async () => {
    const asked: string[] = [];
    // 언제나 'Search' 를 먼저 고르는 모델
    const choose = modelChooser({ ask: async (q, _root: SemanticNode, schema) => {
      expect(schema).toBe(CHOICE_SCHEMA);
      asked.push(q);
      return { action: Number(/^(\d+)\. .*Search/m.exec(q)?.[1] ?? 1), reason: '검색부터' };
    } });
    const { graph, endedBy } = await run(choose);
    const label = (i: number): GraphAction['label'] | undefined => { const h = graph.history.filter((x) => 'action' in x)[i] as { screen: string; action: string } | undefined; return graph.screens.flatMap((s) => s.actions).find((a) => a.id === h?.action)?.label; };
    expect(label(0)).toContain('Search');
    expect(endedBy).toBe('done');
    expect(graph.screens).toHaveLength(8);
    expect([choose.calls, choose.failures]).toEqual([asked.length, 0]);
    expect(asked[0]).toContain('이 화면에서 해 본 조작:\n- 없음');
    expect(asked.some((q) => /Search.*: s\d+ 'Search' 로 감/.test(q))).toBe(true);
  });

  it('없는 번호와 실패한 호출은 규칙이 대신 고른다. 처음 한 번만 알린다', async () => {
    const log: string[] = [];
    let n = 0;
    const choose = modelChooser({ log: (l) => log.push(l), ask: async () => { if (n++ % 2) throw new Error('답이 없음'); return { action: 99, reason: '' }; } });
    const { graph } = await run(choose);
    expect(graph.screens).toHaveLength(8);
    expect(choose.failures).toBe(choose.calls);
    expect(log).toEqual([expect.stringContaining('내놓지 않은 번호: 99')]);
  });

  it('멈추라고 한 오류(키 없음)는 넘기지 않는다', async () => {
    const choose = modelChooser({ ask: async () => { throw new TypeError('키 없음'); }, fatal: (e) => e instanceof TypeError });
    await expect(run(choose)).rejects.toThrow('키 없음');
  });
});
