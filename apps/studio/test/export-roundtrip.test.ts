// @vitest-environment node
// 내보낸 코드 왕복(studio 06): exportTest 가 만든 *.sinclair.ts 를 그대로 러너에 넣어 FakeEngine 에서 통과하는지.
// 파일은 studio 패키지 안 임시 디렉터리에 둔다 — 내보낸 코드의 `@sinclair/runner` import 가 이 패키지 의존성으로 풀리게.
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import type { SemanticNode } from '@sinclair/protocol';
import { scriptedExecutor, type StepExecutor } from '@sinclair/agent';
import { runTests } from '@sinclair/runner';
import { exportTest, type SessionExportInput } from '../src/shared/export.ts';

const loginEngine = (): FakeEngine => new FakeEngine({ root: LOGIN_SCREEN, onTap: (node) => (node.name === '로그인' ? HOME_SCREEN : undefined) });
/** 판정만 하는 실행기: 화면에 "환영합니다" 가 있으면 참. act 는 부르면 안 된다(결정적 코드) */
const judgeOnly: StepExecutor = {
  next: () => Promise.reject(new Error('결정적 코드에서 act 모델 호출 금지')),
  judge: async (req) => { const home = /환영합니다/.test(req.observation); return { answer: { pass: home, reason: home ? '환영 문구' : '로그인 화면' } }; },
};

const session: SessionExportInput = {
  goal: '아이디 qa 와 비밀번호 {{secret:QA_PASSWORD}} 로 로그인한다',
  turns: [
    { tool: 'type', target: '@e2', result: 'ok', locator: "screen.getByTestId('com.app:id/username')" },
    { tool: 'type', target: '@e3', result: 'ok', locator: "screen.getByTestId('com.app:id/password')" },
    { tool: 'tap', target: '@e4', result: 'ok', locator: "screen.getByRole('button', { name: '로그인', exact: true })" },
    { tool: 'done', result: 'ok' },
  ],
  result: { ok: true, turns: 4, modelCalls: 4, recording: { actions: [
    { tool: 'type', target: { role: 'textbox', testId: 'com.app:id/username' }, text: 'qa', summary: 'type' },
    { tool: 'type', target: { role: 'textbox', testId: 'com.app:id/password' }, text: '{{secret:QA_PASSWORD}}', summary: 'type' },
    { tool: 'tap', target: { role: 'button', label: '로그인' }, summary: 'tap' },
  ], end: { anchors: [] } } },
  judgments: [{ statement: '환영 화면이 보인다', pass: true, reason: '환영합니다' }],
};

let dir: string | undefined;
afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; });
const write = (code: string): string => {
  dir = fs.mkdtempSync(path.join(import.meta.dirname, '.roundtrip-'));
  const file = path.join(dir, 'exported.sinclair.ts');
  fs.writeFileSync(file, code);
  return file;
};

describe('내보낸 코드 왕복', () => {
  it('결정적: app.restart + locator 코드만으로 FakeEngine 에서 통과(act 모델 0회, 비밀값은 secret 저장소에서)', async () => {
    const file = write(exportTest(session, { style: 'deterministic', testName: '로그인', appId: 'com.example.app' }));
    const engine = loginEngine();
    const report = await runTests([file], { engine, timeoutMs: 2_000, secrets: { get: (n) => (n === 'QA_PASSWORD' ? 'pw-1' : undefined) }, agent: { executor: judgeOnly } });
    expect(report.tests.map((t) => [t.name, t.result])).toEqual([['로그인', 'passed']]);
  });

  it('자연어: app.open 없이 act + assert 가 FakeEngine 에서 통과(act 는 대본 실행기)', async () => {
    const file = write(exportTest({ ...session, goal: '로그인 버튼을 누른다' }, { style: 'natural', testName: '로그인' }));
    const script = scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '로그인함' } }]);
    const executor: StepExecutor = { next: (r, s) => script.next(r, s), judge: judgeOnly.judge! };
    const report = await runTests([file], { engine: loginEngine(), timeoutMs: 2_000, agent: { executor } });
    expect(report.tests.map((t) => [t.name, t.result])).toEqual([['로그인', 'passed']]);
  });

  it('결정적 + 요소 판정: 모델 없이(실행기 없음) FakeEngine 에서 통과', async () => {
    const r = { ...session, judgments: [{ kind: 'expect' as const, query: { text: '환영합니다', exact: true }, matcher: 'visible' as const, pass: true, reason: '통과' }] };
    const file = write(exportTest(r, { style: 'deterministic', testName: '로그인', appId: 'com.example.app' }));
    const report = await runTests([file], { engine: loginEngine(), timeoutMs: 2_000, secrets: { get: (n) => (n === 'QA_PASSWORD' ? 'pw-1' : undefined) } });
    expect(report.tests.map((t) => [t.name, t.result])).toEqual([['로그인', 'passed']]);
  });
});

// 홈 화면에서 시작한 세션(실기 SM-F936N: 시작 앱이 홈 화면 앱으로 적혀 저장한 테스트가 첫 줄에서 실패했다)
describe('내보낸 코드 왕복 · 홈 화면에서 시작', () => {
  const homeScreen: SemanticNode = { ref: '@h0', role: 'root', children: [{ ref: '@h1', role: 'button', testId: '설정', name: '설정' }] };
  const settings: SemanticNode = { ref: '@s0', role: 'root', children: [{ ref: '@s1', role: 'button', name: '일반' }] };
  const general: SemanticNode = { ref: '@g0', role: 'root', children: [{ ref: '@g1', role: 'text', text: '키보드' }] };
  const rec: SessionExportInput = {
    goal: '설정 앱에서 "일반" 화면을 연다',
    turns: [
      { tool: 'tap', target: '@h1', result: 'ok', locator: "screen.getByTestId('설정')" },
      { tool: 'tap', target: '@s1', result: 'ok', locator: "screen.getByRole('button', { name: '일반', exact: true })" },
      { tool: 'done', result: 'ok' },
    ],
    result: { ok: true, turns: 3, modelCalls: 3, startHome: true, recording: { actions: [
      { tool: 'tap', target: { role: 'button', testId: '설정', label: '설정' }, summary: 'tap' },
      { tool: 'tap', target: { role: 'button', label: '일반' }, summary: 'tap' },
    ], end: { anchors: [] } } },
    judgments: [{ kind: 'expect', query: { text: '키보드', exact: true }, matcher: 'visible', pass: true, reason: '통과' }],
  };
  it('결정적: 기본 앱이 있는 엔진(서버에서 실행)에서도, 앱 칸에 다른 앱이 있어도 홈 화면에서 시작해 통과', async () => {
    const file = write(exportTest(rec, { style: 'deterministic', testName: '일반', appId: 'com.example.app' }));
    // session.open 은 기본 앱(로그인 화면)을 띄운다: 홈 화면으로 가지 않으면 '설정' 이 없다
    const engine = new FakeEngine({ root: LOGIN_SCREEN, homeScreen, onTap: (n) => (n.name === '설정' ? settings : n.name === '일반' ? general : undefined) });
    const report = await runTests([file], { engine, timeoutMs: 1_000 });
    expect(report.tests.map((t) => [t.name, t.result])).toEqual([['일반', 'passed']]);
    expect(engine.sessionCalls).toEqual(['open', 'home']);
  });
});

// 웹(studio-web 03): Studio 가 웹 세션의 녹화를 저장하면(앱 = 세션의 startApp = origin), 내보낸 자연어 테스트가 웹 엔진에서 첫 실행부터 재생된다(act 모델 0회).
// 엔진 이름 'web' 과 location(URL)만 웹 엔진처럼 — 키는 러너가 엔진 이름·appOf(observe)로 만든다
describe('내보낸 코드 왕복 · 웹 녹화 키', () => {
  it('saveRecording(웹 origin) → 내보낸 자연어 테스트(app.restart(URL))가 web 엔진에서 재생', async () => {
    const { startControlPlane } = await import('@sinclair/control-plane');
    const { createHttpCacheStore } = await import('@sinclair/runner');
    const { saveRecording } = await import('../src/worker/save-recording.ts');
    const { runAct } = await import('@sinclair/agent');
    const cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' });
    const base = `http://127.0.0.1:${cp.server.port}`;
    try {
      const url = 'https://shop.example.com/login?next=%2F';
      // Studio 세션: 처음부터(restart URL) → act(대본) — 결과의 startApp 이 녹화 키의 앱
      const live = loginEngine();
      await live.session.restart(url);
      const act = await runAct(live, '로그인 버튼을 누른다', { executor: scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '로그인함' } }]) });
      expect(act.startApp).toBe('https://shop.example.com');
      await saveRecording({ controlPlane: base, testId: '웹 로그인', goal: '로그인 버튼을 누른다', app: act.startApp!, recording: act.recording! });
      const file = write(exportTest({ ...session, goal: '로그인 버튼을 누른다' }, { style: 'natural', testName: '웹 로그인', appId: url }));
      expect(fs.readFileSync(file, 'utf8')).toContain(`app.restart('${url}')`);
      const fake = loginEngine();
      const engine = new Proxy(fake, { get: (t, p) => (p === 'name' ? 'web' : (Reflect.get(t, p, t) as unknown)) }); // 웹 엔진 이름으로
      const noAct: StepExecutor = { next: () => Promise.reject(new Error('재생이어야 함: act 모델 호출 금지')), judge: judgeOnly.judge! };
      const report = await runTests([file], { engine, timeoutMs: 2_000, agent: { executor: noAct }, cache: { store: createHttpCacheStore(base) } });
      expect(report.tests.map((t) => [t.name, t.result])).toEqual([['웹 로그인', 'passed']]);
    } finally { await cp.close(); }
  });
});
