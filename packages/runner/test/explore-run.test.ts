// 탐색 실행(spec 0003 티켓 03): run.started(kind explore) → 앱 다시 띄움 → runExplore. 발견마다 그 순간의 화면 근거를 남기고 곧바로 finding.recorded,
// 끝나면 explore.finished → run.finished. 이벤트는 모두 protocol 의 닫힌 검증을 통과한다.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { parseRunEvent, type Engine, type RunEvent, type SemanticNode } from '@sinclair/protocol';
import { createPiiFilter, scriptedExecutor, type ToolCall } from '@sinclair/agent';
import { runExploreRun } from '../src/index.ts';

const app = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined), screens: { 'com.app': LOGIN_SCREEN } });
const finding = (summary: string, kind = 'issue'): ToolCall => ({ name: 'report_finding', input: { kind, severity: 'high', summary, expected: '기대 동작' } });
const end: ToolCall = { name: 'end_exploration', input: { assessment: '로그인 화면을 덮음' } };
const collect = () => { const events: RunEvent[] = []; return { events, reporter: { onEvent: (e: RunEvent) => { events.push(e); } } }; };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'explore-art-'));

describe('runExploreRun', () => {
  it('이벤트 순서: run.started(kind explore) → finding.recorded(근거 포함) → explore.finished → run.finished, 모두 닫힌 검증 통과', async () => {
    const { events, reporter } = collect();
    const artifactsDir = dir();
    const r = await runExploreRun({
      engine: app(), goal: '로그인 화면을 둘러본다', budget: { maxTurns: 10, timeoutMs: 10_000 }, agent: { executor: scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, finding('환영 문구에 이름이 없다'), end]) },
      reporter, runId: 'rx', cycleId: 'c', targetId: 'android', agentId: 'node', deviceId: 'D1', app: 'com.app', artifactsDir,
    });
    expect(events.map((e) => e.type)).toEqual(['run.started', 'finding.recorded', 'explore.finished', 'run.finished']);
    for (const e of events) expect(parseRunEvent(e)).toMatchObject({ ok: true });
    expect(events[0]).toMatchObject({ kind: 'explore', cycleId: 'c', targetId: 'android', deviceId: 'D1', agentId: 'node' });
    const f = (events[1] as Extract<RunEvent, { type: 'finding.recorded' }>).finding;
    expect(f).toMatchObject({ findingId: 'f1', summary: '환영 문구에 이름이 없다', steps: ['tap button "로그인"'] });
    expect(f.artifacts!.map((a) => a.kind).sort()).toEqual(['screen-tree', 'screenshot']);
    for (const a of f.artifacts!) expect(fs.existsSync(path.join(artifactsDir, a.key))).toBe(true); // 업로드할 파일이 있다
    expect(events[2]).toMatchObject({ endedBy: 'covered', assessment: '로그인 화면을 덮음', actions: ['tap button "로그인"'] }); // 감사용 액션 기록
    expect(events[3]).toMatchObject({ state: 'finished' });
    expect(r).toMatchObject({ runId: 'rx', issues: 1, warnings: 0, result: { endedBy: 'covered' } });
  });

  it('앱을 주면 처음 화면에서 시작한다(앞 실행이 남긴 상태 위에서 탐색하지 않게)', async () => {
    const engine = app();
    await engine.perform('@e4', 'tap'); // 홈 화면으로 가 있다
    const { reporter } = collect();
    const exec = scriptedExecutor([end]);
    await runExploreRun({ engine, goal: 'x', budget: { maxTurns: 3, timeoutMs: 5_000 }, agent: { executor: exec }, reporter, runId: 'r', targetId: 't', app: 'com.app' });
    expect(exec.requests[0]!.observation).toMatch(/로그인/);
  });

  describe('앱 크래시', () => {
    const launcher: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', testId: 'com.sec.android.app.launcher:id/icon', name: '상점' }] };
    const shop: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', testId: 'com.shop:id/pay', name: '결제' }] };
    const crash = (summary: string) => ({ kind: 'crash' as const, at: 't', summary, detail: 'at com.shop.Pay kim@corp.com' });
    /** 결제를 누르면 죽는 앱. after: 죽은 뒤의 화면 */
    const crashing = (after: SemanticNode, summary = 'NPE: kim@corp.com') => {
      const crashes: Array<ReturnType<typeof crash>> = [];
      const engine = new FakeEngine({ root: shop, onTap: () => { crashes.push(crash(summary)); return after; }, screens: { 'com.shop': shop } });
      (engine as Engine).diagnostics = async () => ({ appId: 'com.shop', crashes, text: '앱 로그', truncated: false });
      return engine;
    };
    const go = async (engine: FakeEngine, script: ToolCall[], goal = '결제를 둘러본다') => {
      const executor = scriptedExecutor(script); const artifactsDir = dir();
      const r = await runExploreRun({ engine, goal, budget: { maxTurns: 10, timeoutMs: 10_000 }, agent: { executor, pii: createPiiFilter() }, targetId: 't', app: 'com.shop', artifactsDir });
      for (const e of r.events) expect(parseRunEvent(e)).toMatchObject({ ok: true });
      return { executor, artifactsDir, found: r.events.flatMap((e) => (e.type === 'finding.recorded' ? [e.finding] : [])) };
    };
    const tap: ToolCall = { name: 'tap', input: { ref: '@e1' } };

    it('앱이 홈 화면으로 튕기면 모델이 보고하지 않아도 critical 발견으로 남기고, 모델에 이미 기록했다고 알린다. 기록은 가려서 아티팩트로', async () => {
      const { found, executor, artifactsDir } = await go(crashing(launcher), [tap, end]);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ kind: 'issue', severity: 'critical', steps: ['tap button "결제"'], appCrash: expect.stringMatching(/^앱이 죽음\(com\.shop\): NPE/) });
      expect(executor.requests[1]!.incident).toMatch(/발견 f1 로 이미 기록함/);
      const log = found[0]!.artifacts!.find((a) => a.kind === 'device-log')!;
      const text = fs.readFileSync(path.join(artifactsDir, log.key), 'utf8');
      expect(text).toContain('at com.shop.Pay');
      expect(text + JSON.stringify(found)).not.toContain('kim@corp.com');
    });

    it('화면에 흔적이 없으면(시스템이 다시 띄움) 다음 결함 보고에 붙고, 보고가 없으면 끝에서 남긴다', async () => {
      const reported = await go(crashing(shop), [tap, finding('결제가 처음으로 돌아간다'), end]);
      expect(reported.found).toMatchObject([{ summary: '결제가 처음으로 돌아간다', severity: 'high', appCrash: expect.stringContaining('NPE') }]);
      const silent = await go(crashing(shop), [tap, end]);
      expect(silent.found).toMatchObject([{ severity: 'critical', summary: expect.stringMatching(/^앱이 죽음/) }]);
    });

    it('앱을 다시 띄우기 전에 본다. 같은 크래시는 한 번만', async () => {
      const { found } = await go(crashing(shop), [tap, { name: 'restart_app', input: {} }, tap, end]);
      expect(found).toMatchObject([{ severity: 'critical', steps: ['tap button "결제"'] }]);
    });

    it('이미 보고된 발견으로 목표에 붙어 온 크래시, warning, 크래시 없는 결함에는 남기지 않는다. 기록을 못 읽어도 탐색은 끝난다', async () => {
      expect((await go(crashing(shop, 'NPE: x'), [tap, end], '둘러본다\n- 앱이 죽음(com.shop): NPE: x')).found).toEqual([]);
      const warned = await go(crashing(shop), [tap, finding('문구가 어색하다', 'warning'), end]);
      expect(warned.found.map((f) => [f.kind, !!f.appCrash])).toEqual([['warning', false], ['issue', true]]);
      const broken = crashing(shop); (broken as Engine).diagnostics = async () => { throw new Error('logcat 없음'); };
      expect((await go(broken, [tap, finding('결함'), end])).found).toMatchObject([{ summary: '결함' }]);
    });
  });

  it('warning 은 issue 로 세지 않는다; 중지 신호면 run.finished cancelled', async () => {
    const { events, reporter } = collect();
    const ac = new AbortController();
    const exec = scriptedExecutor((_, i) => { if (i === 1) ac.abort(); return i === 0 ? finding('어색한 문구', 'warning') : { name: 'tap', input: { ref: '@e1' } }; });
    const r = await runExploreRun({ engine: app(), goal: 'x', budget: { maxTurns: 10, timeoutMs: 5_000 }, agent: { executor: exec }, reporter, runId: 'r', targetId: 't', signal: ac.signal });
    expect(r).toMatchObject({ issues: 0, warnings: 1, result: { endedBy: 'cancelled' } });
    expect(events.at(-1)).toMatchObject({ type: 'run.finished', state: 'cancelled' });
  });

  it('기기 오류(인프라)는 던지지 않고 run.finished infra-failed 로 닫는다', async () => {
    const engine = app();
    engine.observe = async () => { const { EngineError } = await import('@sinclair/protocol'); throw new EngineError('device-unavailable', '기기 없음'); };
    const { events, reporter } = collect();
    const r = await runExploreRun({ engine, goal: 'x', budget: { maxTurns: 3, timeoutMs: 5_000 }, agent: { executor: scriptedExecutor([end]) }, reporter, runId: 'r', targetId: 't' });
    expect(events.map((e) => e.type)).toEqual(['run.started', 'run.finished']);
    expect(events.at(-1)).toMatchObject({ state: 'infra-failed' });
    expect(r.infraError).toMatch(/기기 없음/);
  });
});
