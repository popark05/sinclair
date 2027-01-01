// 트레이스(studio-2 02): 시도마다 스텝 뒤 화면(스크린샷+트리)·스텝 정보·act 턴을 남긴다 — 실패 스냅샷 하나로는 어디서부터 어긋났는지 못 본다.
// 형식은 trace.json(버전, 닫힌 검증 parseTrace) + NNN.png·NNN.tree.json. 트리·턴은 PII·비밀값 가림을 거친다.
import { describe, it, expect as vexpect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { traceArtifactKey, type SemanticNode } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { scriptedExecutor, createPiiFilter, type ToolCall } from '@sinclair/agent';
import { runTests, parseTrace, TRACE_SCHEMA, type Trace } from '../src/index.ts';

const fixture = (name: string) => path.resolve(import.meta.dirname, 'fixtures', name);
const login = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** dir 아래 모든 시도의 trace.json(검증 통과한 것) */
const traces = (): Array<{ trace: Trace; at: string }> => {
  const out: Array<{ trace: Trace; at: string }> = [];
  for (const run of fs.readdirSync(dir)) for (const attempt of fs.readdirSync(path.join(dir, run))) {
    const at = path.join(dir, run, attempt);
    const r = parseTrace(JSON.parse(fs.readFileSync(path.join(at, 'trace.json'), 'utf8')));
    if (!r.ok) throw new Error(r.errors.join('; '));
    out.push({ trace: r.value, at });
  }
  return out;
};

describe('runTests · trace', () => {
  it('on: 돈 시도마다 trace.json — 스텝마다 지시·시간·결과와 스텝 뒤 화면 파일(스크린샷·트리), 시도 결과', async () => {
    const report = await runTests([fixture('mixed.sinclair.ts')], { engine: login(), timeoutMs: 200, trace: { dir, mode: 'on' } });
    const all = traces().sort((a, b) => a.trace.testId.localeCompare(b.trace.testId));
    vexpect(all.map((t) => [t.trace.testId, t.trace.result, t.trace.steps.length]).sort()).toEqual([
      ['로그인 버튼이 보인다', 'passed', 1], ['실패 뒤에도 다음 테스트는 처음 화면에서 시작한다', 'passed', 2], ['없는 요소를 기다리다 실패한다', 'failed', 1],
    ].sort()); // skip 한 테스트는 돌지 않아 트레이스가 없다
    vexpect(all.every((t) => t.trace.schema === TRACE_SCHEMA && t.trace.runId === report.runId)).toBe(true);
    for (const { trace, at } of all) for (const s of trace.steps) {
      vexpect(fs.existsSync(path.join(at, s.screenshot!))).toBe(true);
      vexpect(JSON.parse(fs.readFileSync(path.join(at, s.tree!), 'utf8')).root.role).toBe('root');
    }
    const failed = all.find((t) => t.trace.result === 'failed')!.trace;
    vexpect(failed).toMatchObject({ errorCode: 'not-found', steps: [{ index: 0, kind: 'locator', instruction: vexpect.stringMatching(/^tap .*없는 문구/), error: vexpect.stringMatching(/없는 문구/) }] });
    const tap = all.find((t) => t.trace.testId.startsWith('실패 뒤에도'))!.trace.steps[0]!;
    vexpect(tap.target).toEqual(vexpect.objectContaining({ width: vexpect.any(Number) })); // 누른 노드의 자리(뷰어가 하이라이트)
  });

  it('실패한 스텝의 화면에는 그때 앞에 있던 앱도 적는다. 통과한 스텝에서는 묻지 않는다', async () => {
    const engine = login(), observe = engine.observe.bind(engine);
    engine.observe = async (o) => ({ ...(await observe(o)), ...(o?.foreground ? { foreground: { app: 'com.example.other' } } : {}) });
    await runTests([fixture('mixed.sinclair.ts')], { engine, timeoutMs: 200, trace: { dir, mode: 'on' } });
    for (const { trace, at } of traces()) for (const s of trace.steps) vexpect(JSON.parse(fs.readFileSync(path.join(at, s.tree!), 'utf8')).app).toBe(s.error ? 'com.example.other' : undefined);
  });

  it('on-failure: 실패한 시도만 남긴다', async () => {
    await runTests([fixture('mixed.sinclair.ts')], { engine: login(), timeoutMs: 200, trace: { dir, mode: 'on-failure' } });
    vexpect(traces().map((t) => t.trace.result)).toEqual(['failed']);
  });

  it('남긴 트레이스는 시도 끝(attempt.finished)에 kind trace 아티팩트 <attemptId>.<파일> 로 신고한다 — 신고 = 실제 파일, 버린 시도는 신고 없음(console-trace 01)', async () => {
    const report = await runTests([fixture('mixed.sinclair.ts')], { engine: login(), timeoutMs: 200, trace: { dir, mode: 'on-failure' } });
    const finished = report.events.filter((e) => e.type === 'attempt.finished');
    const withTrace = finished.filter((e) => e.type === 'attempt.finished' && e.artifacts.some((a) => a.kind === 'trace'));
    vexpect(withTrace).toHaveLength(1);
    const { trace, at } = traces()[0]!;
    const ev = withTrace[0]! as Extract<typeof withTrace[number], { type: 'attempt.finished' }>;
    vexpect(ev.attemptId).toBe(trace.attemptId);
    const declared = ev.artifacts.filter((a) => a.kind === 'trace').map((a) => a.key).sort();
    vexpect(declared).toEqual(fs.readdirSync(at).map((f) => traceArtifactKey(trace.attemptId, f)).sort());
    vexpect(declared).toContain(traceArtifactKey(trace.attemptId, 'trace.json'));
    // 결과(TestResult.artifacts)도 같은 신고
    vexpect(report.tests.find((t) => t.result === 'failed')!.artifacts.filter((a) => a.kind === 'trace').map((a) => a.key).sort()).toEqual(declared);
  });

  it('trace 옵션이 없으면 trace 아티팩트도 없다', async () => {
    const report = await runTests([fixture('mixed.sinclair.ts')], { engine: login(), timeoutMs: 200 });
    vexpect(report.events.some((e) => e.type === 'attempt.finished' && e.artifacts.some((a) => a.kind === 'trace'))).toBe(false);
  });

  it('act 스텝에 턴(툴·대상·결과·화면 변화)을 남기고, 입력한 글자는 남기지 않는다', async () => {
    const script: ToolCall[] = [{ name: 'type', input: { ref: '@e2', text: 'qa-secret-ish' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '환영' } }];
    await runTests([fixture('agent-login.sinclair.ts')], { engine: login(), timeoutMs: 500, agent: { executor: scriptedExecutor(script) }, trace: { dir, mode: 'on' } });
    const trace = traces()[0]!.trace;
    const act = trace.steps.find((s) => s.kind === 'act')!;
    vexpect(act.turns!.map((t) => [t.tool, t.ref, t.result])).toEqual([['type', '@e2', 'ok'], ['tap', '@e4', 'ok'], ['done', undefined, 'ok']]);
    vexpect(act.turns![1]!.change).toMatch(/환영합니다/);
    vexpect(act.turns!.every((t) => t.timing !== undefined)).toBe(true); // 단계별 시간(screen-vision 01)
    vexpect(JSON.stringify(trace)).not.toContain('qa-secret-ish');
  });

  it('트리는 개인정보 가림을 거친다', async () => {
    const pii: SemanticNode = { ref: '@r', role: 'root', children: [{ ref: '@a', role: 'text', text: '계정' }, { ref: '@m', role: 'text', text: '삼성 계정  •  qa*****@example.com' }] };
    await runTests([fixture('pii-screen.sinclair.ts')], { engine: new FakeEngine({ root: pii }), timeoutMs: 300, agent: { executor: scriptedExecutor([{ name: 'done', input: { summary: 'x' } }]) }, pii: createPiiFilter({}), trace: { dir, mode: 'on' } });
    const at = traces()[0]!.at;
    const all = fs.readdirSync(at).map((f) => fs.readFileSync(path.join(at, f), 'latin1')).join('');
    vexpect(Buffer.from(all, 'latin1').toString('utf8')).not.toContain('example.com');
  });
});

// 코드 리뷰 c1: app.* 는 스텝이 아니라 게이트를 거치지 않아, 앞 스텝의 화면 캡처와 엔진 호출이 섞였다
describe('runTests · trace 와 app.*', () => {
  it('app.back 은 앞 스텝의 화면 캡처가 끝난 뒤에 간다(탭의 스텝 뒤 화면이 뒤로 간 화면이 아니다)', async () => {
    const e = login();
    const order: string[] = [];
    const observe = e.observe.bind(e);
    e.observe = async (o) => { if (o?.pixels) { order.push('capture-start'); await new Promise((r) => setTimeout(r, 60)); order.push('capture-end'); } return observe(o); };
    const back = e.session!.back.bind(e.session);
    e.session!.back = async () => { order.push('back'); return back(); };
    await runTests([fixture('tap-then-back.sinclair.ts')], { engine: e, timeoutMs: 300, trace: { dir, mode: 'on' } });
    vexpect(order.slice(0, 3)).toEqual(['capture-start', 'capture-end', 'back']);
  });
});
