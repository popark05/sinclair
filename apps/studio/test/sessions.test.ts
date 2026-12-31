// @vitest-environment node
// 에이전트 세션(studio 05): 작업 프로세스가 고른 기기의 엔진에서 runAct 를 돌리며 턴·끝을 이벤트로 밀고, 중지·판정을 받는다.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, expect } from 'vitest';
import { ButtonApp } from '@sinclair/explorer/testing';
import { parseScreenGraph, type ScreenGraph } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { scriptedExecutor, type StepExecutor } from '@sinclair/agent';
import { createSessionManager } from '../src/worker/sessions.ts';
import type { SessionEvent, SessionResult } from '../src/shared/studio-ipc.ts';

const login = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const script = () => scriptedExecutor([{ name: 'type', input: { ref: '@e2', text: 'qa' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '환영합니다' } }]);

function setup(executor: StepExecutor) {
  const events: Array<{ sessionId: string; event: SessionEvent }> = [];
  const engine = login();
  const m = createSessionManager({ engineFor: async () => engine, agent: async () => ({ executor }), emit: (sessionId, event) => events.push({ sessionId, event }) });
  const done = (id: string) => new Promise<SessionEvent>((resolve) => { const t = setInterval(() => { const d = events.find((e) => e.sessionId === id && e.event.type === 'done'); if (d) { clearInterval(t); resolve(d.event); } }, 5); });
  return { m, events, done, engine };
}

describe('createSessionManager', () => {
  // 코드 리뷰 c2: 자리를 await 뒤에 잡아, 시작이 끝나기 전에 온 Studio 실행이 '세션 없음' 으로 통과했다
  it('시작하는 순간(기다리기 전) busy, 시작이 실패하면 풀린다', async () => {
    const { m, done } = setup(script());
    const started = m.start('SER1', '아이디 qa 로 로그인');
    expect(m.busy()).toBe(true);
    await done((await started).sessionId);
    const bad = createSessionManager({ engineFor: async () => { throw new Error('기기 없음'); }, agent: async () => ({ executor: script() }), emit: () => {} });
    await expect(bad.start('X', 'g')).rejects.toThrow(/기기 없음/);
    expect(bad.busy()).toBe(false);
  });

  it('목표를 돌려 턴마다 turn, 끝에 done(ok·요약·모델 호출·녹화)', async () => {
    const { m, events, done } = setup(script());
    const { sessionId } = await m.start('SER1', '아이디 qa 로 로그인');
    const end = await done(sessionId);
    expect(events.filter((e) => e.event.type === 'turn').map((e) => e.event.type === 'turn' && [e.event.index, e.event.turn.tool, e.event.turn.result])).toEqual([[0, 'type', 'ok'], [1, 'tap', 'ok'], [2, 'done', 'ok']]);
    expect(end).toMatchObject({ type: 'done', result: { ok: true, summary: '환영합니다', modelCalls: 3, recording: { actions: [expect.objectContaining({ tool: 'type' }), expect.objectContaining({ tool: 'tap' })] } } });
  });

  it('앱 노트를 세션의 모델 요청에 싣는다', async () => {
    const executor = script();
    const { m, done } = setup(executor);
    await done((await m.start('SER1', '로그인', { appNotes: async (app) => `${app} 노트` })).sessionId);
    expect(executor.requests.map((r) => r.appNotes)).toEqual(['com.app 노트', 'com.app 노트', 'com.app 노트']);
  });

  it('턴마다 그 화면에서 하나로 정해지는 locator(결정적 내보내기용), 결과에 시작 앱', async () => {
    const { m, events, done } = setup(script());
    const { sessionId } = await m.start('SER1', '로그인');
    const end = await done(sessionId);
    const turns = events.filter((e) => e.event.type === 'turn').map((e) => (e.event.type === 'turn' ? e.event.turn.locator : undefined));
    expect(turns).toEqual(["screen.getByTestId('com.app:id/username')", "screen.getByRole('button', { name: '로그인', exact: true })", undefined]);
    expect(end).toMatchObject({ result: { startApp: 'com.app' } });
  });

  it('restartApp 이면 그 앱을 처음 상태로 다시 띄운 뒤 목표를 돌리고, 결과에 freshStart', async () => {
    const { m, done, engine } = setup(script());
    await engine.perform('@e2', 'type', '남은 글자'); // 앞 세션이 남긴 상태
    const { sessionId } = await m.start('SER1', '로그인', { restartApp: 'com.app' });
    const end = await done(sessionId);
    expect(engine.sessionCalls).toEqual(['restart']);
    expect(end).toMatchObject({ result: { ok: true, freshStart: true } });
  });

  it('restartApp 없이 시작하면 지금 화면에서(restart 안 함), freshStart 없음', async () => {
    const { m, done, engine } = setup(script());
    const { sessionId } = await m.start('SER1', '로그인');
    const end = await done(sessionId);
    expect(engine.sessionCalls).toEqual([]);
    expect((end as { result: { freshStart?: boolean } }).result.freshStart).toBeUndefined();
  });

  it('홈 화면에서 시작하면 결과에 startHome — 앱에서 시작하거나, 앱을 다시 띄우거나, 물어보지 못하면 없음', async () => {
    const run = async (onHome: () => Promise<boolean>, opts?: { restartApp: string }) => {
      let end: ((r: SessionResult) => void) | undefined;
      const result = new Promise<SessionResult>((r) => { end = r; });
      const m = createSessionManager({ engineFor: async () => login(), agent: async () => ({ executor: script() }), onHome, emit: (_, e) => { if (e.type === 'done') end!(e.result); } });
      await m.start('SER1', '로그인', opts);
      return result;
    };
    expect(await run(async () => true)).toMatchObject({ ok: true, startHome: true });
    expect(await run(async () => false)).not.toHaveProperty('startHome');
    expect(await run(async () => { throw new Error('기기가 답하지 않음'); })).not.toHaveProperty('startHome');
    expect(await run(async () => true, { restartApp: 'com.app' })).not.toHaveProperty('startHome');
    // 앱 칸에 홈 화면 앱을 직접 넣은 경우
    expect(await run(async () => false, { restartApp: 'com.sec.android.app.launcher' })).toMatchObject({ startHome: true });
  });

  it('restart 가 실패하면 목표를 돌리지 않고 done(ok false, 이유)', async () => {
    const { m, done, engine } = setup(script());
    engine.session.restart = async () => { throw new Error('앱이 설치되지 않음'); };
    const { sessionId } = await m.start('SER1', '로그인', { restartApp: 'com.missing' });
    expect(await done(sessionId)).toMatchObject({ result: { ok: false, reason: expect.stringMatching(/처음부터 시작하지 못함.*앱이 설치되지 않음/), modelCalls: 0 } });
  });

  it('요소 판정(studio 09): 러너 expect 로 지금 화면에서, 모델 없이 통과·실패와 사유', async () => {
    const neverCalled: StepExecutor = { next: () => Promise.reject(new Error('모델 금지')) };
    const { m } = setup(neverCalled);
    expect(await m.expectCheck('SER1', { role: 'button', name: '로그인', exact: true }, 'visible')).toEqual({ pass: true, reason: '통과' });
    expect(await m.expectCheck('SER1', { testId: 'com.app:id/username' }, 'value', '아무개')).toMatchObject({ pass: false, reason: expect.stringMatching(/toHaveValue/) });
    expect(await m.expectCheck('SER1', { text: '없는 글자', exact: true }, 'hidden')).toEqual({ pass: true, reason: '통과' });
  });

  it('비밀값(agent-secrets 03): 목표의 자리표시 이름으로 enter_secret — 키패드에 값을 누르고 turn·결과에 값이 없다; blocked 는 결과로', async () => {
    let typed = '';
    const pad = (n: number) => ({ ref: '@r', role: 'root', children: [{ ref: '@t', role: 'text', text: `PIN ${'●'.repeat(n)}` }, { ref: '@pad', role: 'group', children: '1234567890'.split('').map((d, i) => ({ ref: `@k${i}`, role: 'button', name: d })) }] });
    const engine = new FakeEngine({ root: pad(0), onTap: (n) => { typed += n.name ?? ''; return typed.length === 4 ? { ref: '@r', role: 'root', children: [{ ref: '@d', role: 'text', text: '완료' }] } : pad(typed.length); } });
    const events: Array<{ sessionId: string; event: SessionEvent }> = [];
    const exec = scriptedExecutor([{ name: 'enter_secret', input: { ref: '@pad', name: 'SIMPLE_PIN' } }, { name: 'done', input: { summary: '완료' } }]);
    const m = createSessionManager({ engineFor: async () => engine, agent: async () => ({ executor: exec }), emit: (sessionId, event) => events.push({ sessionId, event }) });
    await m.start('SER1', '문 열기\n비밀값 SIMPLE_PIN: {{secret:SIMPLE_PIN}}', { secrets: { SIMPLE_PIN: '2580' } });
    for (let i = 0; i < 200 && !events.some((e) => e.event.type === 'done'); i++) await new Promise((r) => setTimeout(r, 5));
    expect(typed).toBe('2580');
    expect(JSON.stringify(events)).not.toContain('2580');
    expect(events.at(-1)!.event).toMatchObject({ type: 'done', result: { ok: true, recording: { actions: [expect.objectContaining({ tool: 'enter_secret', text: '{{secret:SIMPLE_PIN}}' })] } } });
    const blockedExec = scriptedExecutor([{ name: 'blocked', input: { reason: 'PIN 화면', secret: 'SIMPLE_PIN' } }]);
    const m2 = createSessionManager({ engineFor: async () => new FakeEngine({ root: pad(0) }), agent: async () => ({ executor: blockedExec }), emit: (sessionId, event) => events.push({ sessionId, event }) });
    const s2 = await m2.start('SER1', '문 열기');
    for (let i = 0; i < 200 && !events.some((e) => e.sessionId === s2.sessionId && e.event.type === 'done'); i++) await new Promise((r) => setTimeout(r, 5));
    expect(events.find((e) => e.sessionId === s2.sessionId && e.event.type === 'done')!.event).toMatchObject({ result: { ok: false, blocked: { reason: 'PIN 화면', secret: 'SIMPLE_PIN' } } });
  });

  it('중지하면 done(ok false, 중지됨)', async () => {
    const slow: StepExecutor = { next: (_r, sig) => new Promise((_, rej) => sig.addEventListener('abort', () => rej(new Error('aborted')), { once: true })) };
    const { m, done } = setup(slow);
    const { sessionId } = await m.start('SER1', '오래 걸리는 목표');
    await m.stop(sessionId);
    expect(await done(sessionId)).toMatchObject({ type: 'done', result: { ok: false, reason: '중지됨' } });
  });

  it('판정: 지금 화면에 대해 judgeAssert(참·거짓과 근거)', async () => {
    const judging: StepExecutor = { next: () => Promise.reject(new Error('x')), judge: async () => ({ answer: { pass: true, reason: '로그인 버튼이 보인다' } }) };
    const { m } = setup(judging);
    expect(await m.assert('SER1', '로그인 화면이다')).toEqual({ pass: true, reason: '로그인 버튼이 보인다' });
  });

  it('에이전트 설정이 없으면 시작하지 않고 그 사유로 던진다', async () => {
    const m = createSessionManager({ engineFor: async () => login(), agent: async () => { throw new Error('ANTHROPIC_API_KEY 없음'); }, emit: () => {} });
    await expect(m.start('SER1', '목표')).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('지나간 화면을 지도에 잇기', () => {
  const graphsDir = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-session-map-'));
  /** 모델이 생각하는 동안(0.2초) 앞 화면 앱을 읽는다 */
  const script = (refs: string[]): StepExecutor => { const items = [...refs.map((ref) => ({ name: 'tap', input: { ref } })), { name: 'done', input: { summary: '봤음' } }]; return scriptedExecutor(async (_r, i) => { await new Promise((r) => { setTimeout(r, 200); }); return items[i]!; }); };
  async function run(dir: string, app: ButtonApp, refs: string[], opts: Parameters<ReturnType<typeof createSessionManager>['start']>[2] = {}): Promise<SessionResult> {
    let end = (_r: SessionResult): void => {};
    const done = new Promise<SessionResult>((r) => { end = r; });
    const m = createSessionManager({ engineFor: async () => app, platformOf: async () => 'android', agent: async () => ({ executor: script(refs) }), emit: (_id, e) => { if (e.type === 'done') { expect(m.busy()).toBe(false); end(e.result); } } });
    await m.start('SER1', '설정을 본다', { graphsDir: dir, ...opts });
    return done;
  }
  const read = (dir: string): ScreenGraph[] => fs.readdirSync(dir).map((d) => JSON.parse(fs.readFileSync(path.join(dir, d, 'graph.json'), 'utf8')) as ScreenGraph);

  it('처음이면 지도를 만들고, 다음 세션은 같은 앱의 그 지도에 더한다', async () => {
    const dir = graphsDir(), app = new ButtonApp();
    // DEMO 의 단추는 위에서부터 b0, b1… : 설정은 넷째
    expect(await run(dir, app, ['b3', 'b1'], { restartApp: 'com.example.app' })).toMatchObject({ ok: true, map: { isNew: true, passed: 3, screens: 3, moves: 2 } });
    expect(await run(dir, app, ['b2'], { restartApp: 'com.example.app' })).toMatchObject({ map: { isNew: false, passed: 2, screens: 1, moves: 1 } });
    const [graph, ...others] = read(dir);
    expect(others).toEqual([]);
    expect(graph!.screens.map((s) => s.title)).toEqual(['For you', 'Settings', 'Open source licenses', 'Search']);
    expect(parseScreenGraph(graph)).toMatchObject({ ok: true });
  }, 20_000);

  it('앱을 띄우지 않고 시작해도 앞에 떠 있던 앱의 지도에 잇는다. 화면 하나만 보았으면 새 지도를 만들지 않는다', async () => {
    const dir = graphsDir(), app = new ButtonApp();
    await app.session!.restart();
    expect((await run(dir, app, [])).map).toBeUndefined();
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(await run(dir, app, ['b3'])).toMatchObject({ map: { isNew: true, passed: 2 } });
    expect(read(dir)[0]!.app.id).toBe('com.example.app');
  }, 20_000);

  it('실패한 세션도 그때까지를 남기고, 지도를 쓰지 못해도 세션의 결과는 그대로다', async () => {
    const dir = graphsDir(), app = new ButtonApp();
    await app.session!.restart();
    expect(await run(dir, app, ['b3', '없는 것', '없는 것', '없는 것'])).toMatchObject({ map: { passed: 2 } });
    const file = path.join(dir, 'not-a-folder');
    fs.writeFileSync(file, '');
    await app.session!.restart();
    const r = await run(file, app, ['b3']);
    expect(r).toMatchObject({ ok: true, map: { failed: expect.any(String) } });
  }, 20_000);
});
