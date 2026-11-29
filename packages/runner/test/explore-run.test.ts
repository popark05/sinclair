// 탐색 실행(spec 0003 티켓 03): run.started(kind explore) → 앱 다시 띄움 → runExplore. 발견마다 그 순간의 화면 근거를 남기고 곧바로 finding.recorded,
// 끝나면 explore.finished → run.finished. 이벤트는 모두 protocol 의 닫힌 검증을 통과한다.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { parseRunEvent, type RunEvent } from '@sinclair/protocol';
import { scriptedExecutor, type ToolCall } from '@sinclair/agent';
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
