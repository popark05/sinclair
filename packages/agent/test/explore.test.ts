// 탐색(spec 0003 티켓 02): act 루프의 변형. 목표 하나와 예산으로 앱을 조작하며 발견을 기록하고 끝 평가를 남긴다.
// 실패한 스텝·blocked 는 탐색을 끝내지 않고, 재현 단계는 모델이 쓴 것이 아니라 루프가 실행한 액션 요약이다.
import { describe, it, expect } from 'vitest';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { FINDING_LIMITS } from '@sinclair/protocol';
import { runExplore, scriptedExecutor, SecretBox, secretPlaceholder, exploreToolSchemas, toolSchemas, type ToolCall, type ExploreOptions } from '../src/index.ts';

const app = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const finding = (summary: string, extra: Record<string, string> = {}): ToolCall => ({ name: 'report_finding', input: { kind: 'issue', severity: 'high', summary, expected: '기대 동작', ...extra } });
const end = (assessment = '로그인 흐름을 덮음'): ToolCall => ({ name: 'end_exploration', input: { assessment } });
const budget = { maxTurns: 20, timeoutMs: 10_000 };
const run = (script: Parameters<typeof scriptedExecutor>[0], opts: Partial<ExploreOptions> = {}) => {
  const executor = scriptedExecutor(script);
  return { executor, result: runExplore(app(), '처음 쓰는 사용자처럼 로그인해 보고 이상한 점을 보고', { executor, budget, ...opts }) };
};

describe('runExplore · 툴과 요청', () => {
  it('툴은 act 툴에서 done 을 빼고 report_finding·end_exploration 을 더한 것이고, 요청에 mode explore 를 싣는다', async () => {
    const { executor, result } = run([end()]);
    await result;
    const names = executor.requests[0]!.tools.map((t) => t.name);
    expect(names).toEqual(exploreToolSchemas().map((t) => t.name));
    expect(names).toContain('report_finding');
    expect(names).toContain('end_exploration');
    expect(names).not.toContain('done');
    for (const t of toolSchemas()) if (t.name !== 'done') expect(names).toContain(t.name);
    expect(executor.requests[0]!.mode).toBe('explore');
  });

  // 실기 버그 배시: '재시작 뒤 상태' 관점을 탐색기가 실행할 수 없어(뒤로만 있음) 재시작 뒤 장바구니 유실을 아무 탐색도 덮지 못했다
  it('restart_app: 탐색에만 있고(act 에는 없다) 앱을 처음 화면으로 다시 띄우며, 재현 단계에 남는다', async () => {
    expect(exploreToolSchemas().map((t) => t.name)).toContain('restart_app');
    expect(toolSchemas().map((t) => t.name)).not.toContain('restart_app');
    const engine = new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined), screens: { 'com.app': LOGIN_SCREEN } });
    await engine.session!.open('com.app');
    const executor = scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, { name: 'restart_app', input: {} }, finding('다시 열면 로그인이 풀린다'), end()]);
    const r = await runExplore(engine, '다시 열었을 때 상태를 본다', { executor, budget });
    expect(executor.requests[2]!.observation).toMatch(/로그인/); // 홈에서 처음 화면으로
    expect(engine.sessionCalls).toContain('restart');
    expect(r.findings[0]!.steps).toEqual(['tap button "로그인"', 'restart_app']);
  });

  it('다시 띄운 뒤 같은 글의 숫자가 달라졌으면 모델에게 알린다(실기: 장바구니가 비었는데 버튼을 잘못 눌렀다고 여김). 시각은 보지 않는다', async () => {
    const cart = (n: number, clock: string) => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 100, height: 200 }, children: [{ ref: '@c', role: 'button', name: `장바구니 (${n})` }, { ref: '@k', role: 'text', text: clock }, { ref: '@a', role: 'button', name: '담기' }] });
    const engine = new FakeEngine({ root: LOGIN_SCREEN, onTap: () => cart(3, '갱신 10:01'), screens: { 'com.app': cart(0, '갱신 10:02') } });
    await engine.session!.open('com.app');
    const executor = scriptedExecutor([{ name: 'tap', input: { ref: '@a' } }, { name: 'restart_app', input: {} }, { name: 'tap', input: { ref: '@a' } }, end()]);
    await runExplore(engine, '재시작 뒤 상태', { executor, budget });
    expect(executor.requests[1]!.incident ?? '').not.toContain('장바구니'); // 담아서 바뀐 것은 재시작 탓이 아니다
    expect(executor.requests[2]!.incident).toContain('"장바구니 (3)" → "장바구니 (0)"');
    expect(executor.requests[2]!.incident).not.toContain('갱신');
    expect(executor.requests[3]!.incident ?? '').not.toContain('장바구니'); // 한 번만
  });

  it('done 은 탐색에 없는 툴이라 거부되고 탐색은 계속된다', async () => {
    const { executor, result } = run([{ name: 'done', input: { summary: 'x' } }, end()]);
    const r = await result;
    expect(r.endedBy).toBe('covered');
    expect(executor.requests[1]!.history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/모르는 툴: done/) });
  });
});

describe('runExplore · 발견', () => {
  it('report_finding 은 발견이 되고, 재현 단계는 그때까지 실행한 액션 요약이다(모델이 쓴 단계가 아니다)', async () => {
    const { result } = run([
      { name: 'type', input: { ref: '@e2', text: 'qa' } },
      { name: 'tap', input: { ref: '@e4' } },
      finding('로그인 뒤 환영 문구에 이름이 없다', { expected: '"qa 님 환영합니다"' }),
      end(),
    ]);
    const r = await result;
    expect(r.findings).toEqual([{
      findingId: 'f1', kind: 'issue', severity: 'high', summary: '로그인 뒤 환영 문구에 이름이 없다', expected: '"qa 님 환영합니다"',
      steps: ['type textbox [아이디]', 'tap button "로그인"'], screen: expect.any(String),
    }]);
  });

  // 실기기 설정 앱: 이름 없는 목록의 라벨이 첫 자식 글자(계정 이름)로 만들어져 단계에 `scroll list "박평오" down` 이 남았다 — 발견은 Console 까지 간다
  it('스크롤 단계에는 대상의 글자를 넣지 않는다(역할·방향만) — 목록 맨 위의 우연한 글자(계정 이름 등)가 남지 않게', async () => {
    const screen = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'list', children: [{ ref: '@e2', role: 'text', text: '박평오' }, { ref: '@e3', role: 'button', name: '디스플레이' }] }] };
    const engine = new FakeEngine({ root: screen });
    const r = await runExplore(engine, '둘러본다', { executor: scriptedExecutor([{ name: 'scroll', input: { ref: '@e1', direction: 'down' } }, { name: 'tap', input: { ref: '@e3' } }, finding('문구 오류'), end()]), budget });
    expect(r.findings[0]!.steps).toEqual(['scroll list down', 'tap button "디스플레이"']);
    expect(JSON.stringify(r.findings)).not.toContain('박평오');
  });

  // 감사: 실기 버그 배시에서 개인 iPhone 설정 탐색이 아무것도 바꾸지 않았다는 것을 증명할 수 없었다(발견·평가만 남음)
  it('결과에 실행한 액션 요약 전부(actions)를 남긴다 — 발견 뒤의 액션도, 실패한 액션은 빼고', async () => {
    const { result } = run([{ name: 'type', input: { ref: '@e2', text: 'qa' } }, finding('문구'), { name: 'tap', input: { ref: '@e99' } }, { name: 'tap', input: { ref: '@e4' } }, end()]);
    expect((await result).actions).toEqual(['type textbox [아이디]', 'tap button "로그인"']);
  });

  it('onFinding 이 돌려준 아티팩트(스크린샷·트리)를 발견에 붙인다', async () => {
    const seen: string[] = [];
    const { result } = run([finding('문구 오류'), end()], {
      onFinding: (f) => { seen.push(f.summary); return [{ kind: 'screenshot', key: 'f1.screenshot.png' }]; },
    });
    const r = await result;
    expect(seen).toEqual(['문구 오류']);
    expect(r.findings[0]!.artifacts).toEqual([{ kind: 'screenshot', key: 'f1.screenshot.png' }]);
  });

  it('요약·기대가 비어 있으면 거부하고 기록하지 않는다; 길면 상한에서 자른다', async () => {
    const { executor, result } = run([finding('  '), finding('x'.repeat(500), { expected: 'y'.repeat(900) }), end()]);
    const r = await result;
    expect(executor.requests[1]!.history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/summary/) });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.summary).toHaveLength(FINDING_LIMITS.summary);
    expect(r.findings[0]!.expected).toHaveLength(FINDING_LIMITS.expected);
  });

  it('비밀값은 요약·기대에 남지 않는다(자리표시로 가림)', async () => {
    const P = secretPlaceholder('QA_PW');
    const { result } = run([finding('비밀번호 Tr0ub4dor&3 가 화면에 그대로 보인다', { expected: 'Tr0ub4dor&3 는 가려져야 함' }), end()], { secrets: new SecretBox([['QA_PW', 'Tr0ub4dor&3']]) });
    const r = await result;
    expect(JSON.stringify(r.findings)).not.toContain('Tr0ub4dor&3');
    expect(r.findings[0]!.summary).toContain(P);
  });

  it('녹화하지 않는다(탐색은 결정적 재생 대상이 아니다)', async () => {
    const { result } = run([{ name: 'tap', input: { ref: '@e4' } }, end()]);
    expect(await result).not.toHaveProperty('recording');
  });
});

describe('runExplore · 끝', () => {
  it('end_exploration: covered, 모델이 쓴 평가', async () => {
    const { result } = run([end('로그인·홈을 덮음')]);
    expect(await result).toMatchObject({ endedBy: 'covered', assessment: '로그인·홈을 덮음', findings: [] });
  });

  it('실패한 스텝(없는 ref·엔진 오류)은 탐색을 끝내지 않는다', async () => {
    const { result } = run([{ name: 'tap', input: { ref: '@e99' } }, { name: 'tap', input: { ref: '@e4' } }, end()]);
    expect((await result).endedBy).toBe('covered');
  });

  it('blocked 는 탐색을 끝내지 않고 평가에 남긴다', async () => {
    const { executor, result } = run([{ name: 'blocked', input: { reason: '본인인증이 필요한 화면', secret: '' } }, end('나머지를 덮음')]);
    const r = await result;
    expect(r.endedBy).toBe('covered');
    expect(r.assessment).toMatch(/나머지를 덮음[\s\S]*본인인증이 필요한 화면/);
    expect(executor.requests[1]!.history[0]).toMatchObject({ result: 'ok' });
  });

  it('턴 예산이 끝나면 budget-turns, 그때까지의 발견은 남는다', async () => {
    const { result } = run(() => finding('반복'), { budget: { maxTurns: 3, timeoutMs: 10_000 } });
    const r = await result;
    expect(r.endedBy).toBe('budget-turns');
    expect(r.findings.length).toBeGreaterThan(0);
    expect(r.assessment).toMatch(/턴 예산 3 을 다 씀/);
    expect(r.assessment).not.toMatch(/목표를 이루지 못함/); // act 의 실패 문구가 아니다(실기기 데몬 탐색에서 보임)
  });

  it('토큰 예산(maxTokens)이 끝나면 budget-cost', async () => {
    const { result } = run(() => ({ call: { name: 'tap', input: { ref: '@e1' } }, usage: { inputTokens: 600, outputTokens: 50 } }), { budget: { maxTurns: 20, timeoutMs: 10_000, maxTokens: 1_000 } });
    const r = await result;
    expect(r.endedBy).toBe('budget-cost');
    expect(r.usage!.inputTokens).toBeGreaterThanOrEqual(1_000);
  });

  it('시간 예산이 끝나면 budget-time', async () => {
    const slow = () => new Promise<ToolCall>((r) => setTimeout(() => r({ name: 'tap', input: { ref: '@e1' } }), 80));
    const { result } = run(slow, { budget: { maxTurns: 50, timeoutMs: 200 } });
    expect((await result).endedBy).toBe('budget-time');
  });

  it('반복 고리가 알림 뒤에도 이어지면 blocked 로 끝난다', async () => {
    let i = 0;
    const { result } = run(() => (i++ % 2 === 0 ? { name: 'tap', input: { ref: '@e1' } } : { name: 'tap', input: { ref: '@e0' } }) as ToolCall);
    const r = await result;
    expect(r.endedBy).toBe('blocked');
    expect(r.assessment).toMatch(/반복/);
  });

  it('바깥 중지 신호면 cancelled', async () => {
    const ac = new AbortController();
    const { result } = run(() => { ac.abort(); return { name: 'tap', input: { ref: '@e1' } }; }, { signal: ac.signal });
    expect((await result).endedBy).toBe('cancelled');
  });
});
