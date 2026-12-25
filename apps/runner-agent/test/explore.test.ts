// @vitest-environment node
// sinclair-agent explore(spec 0003 티켓 03): 목표 하나로 Run 을 등록해 탐색하고, 발견·평가와 발견의 화면 근거를 control-plane 까지 보낸다.
// 종료 코드: 0 issue 없음, 1 issue 있음, 2 기기 불가·막힘, 3 설정 오류.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import type { RunEvent } from '@sinclair/protocol';
import { scriptedExecutor, type ToolCall } from '@sinclair/agent';
import { startControlPlane, type RunningControlPlane } from '@sinclair/control-plane';
import { exploreOnce, parseExploreArgs, createSpoolReporter, EXIT, main, type ExploreArgs } from '../src/index.ts';

let cp: RunningControlPlane;
let url: string;
let spool: string;
const logs: string[] = [];
/** 이 노드가 보낸 이벤트(스풀 Reporter 로 control-plane 에 간다) */
const sent: RunEvent[] = [];
beforeEach(async () => { cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'unused' }); url = `http://127.0.0.1:${cp.server.port}`; spool = fs.mkdtempSync(path.join(os.tmpdir(), 'explore-spool-')); logs.length = 0; sent.length = 0; });
afterEach(async () => { await cp.close(); fs.rmSync(spool, { recursive: true, force: true }); });

const engine = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const finding = (summary: string, kind = 'issue'): ToolCall => ({ name: 'report_finding', input: { kind, severity: 'high', summary, expected: '기대' } });
const end: ToolCall = { name: 'end_exploration', input: { assessment: '덮음' } };
const args = (extra: Partial<ExploreArgs> = {}): ExploreArgs => ({ controlPlane: url, cycle: 'c1', target: 'android', engine: 'fake', goal: '로그인 화면을 둘러본다', maxTurns: 10, maxMinutes: 1, spool, helperCache: path.join(spool, 'hc'), ...extra });
const deps = (script: ToolCall[], extra: Record<string, unknown> = {}) => ({
  log: (l: string) => logs.push(l), agent: { executor: scriptedExecutor(script) },
  createEngine: async () => ({ engine: engine(), dispose: async () => {}, deviceId: 'D1', deviceLabel: 'fake' }),
  createReporter: (a: Pick<ExploreArgs, 'spool' | 'controlPlane'>, r: { runId: string; cycleId: string; targetId: string }) => {
    const spoolReporter = createSpoolReporter({ dir: a.spool, runId: r.runId, controlPlane: a.controlPlane, cycleId: r.cycleId, targetId: r.targetId, backoffMs: 5, maxBackoffMs: 20, maxRetryMs: 500, flushIntervalMs: 20 });
    return { ...spoolReporter, onEvent: (e: RunEvent) => { sent.push(e); return spoolReporter.onEvent(e); }, flush: () => spoolReporter.flush(), close: () => spoolReporter.close() };
  },
  ...extra,
});
const cycle = () => fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: 'c1', build: 'b', targets: ['android'] }) });

describe('exploreOnce', () => {
  it('issue 발견이 있으면 1: 이벤트가 control-plane 에 닿고, 발견의 근거(스크린샷·트리)가 올라간다', async () => {
    await cycle();
    const code = await exploreOnce(args(), deps([{ name: 'tap', input: { ref: '@e4' } }, finding('환영 문구에 이름이 없다'), end]));
    expect(code).toBe(EXIT.testsFailed);
    const runId = /run (\S+) 등록/.exec(logs.join('\n'))![1]!;
    expect(sent.map((e) => e.type)).toEqual(['run.started', 'finding.recorded', 'explore.finished', 'run.finished']);
    expect((await fetch(`${url}/runs/${runId}`)).status).toBe(200); // 이벤트가 Ingest 에 닿았다
    const f = sent.find((e): e is Extract<RunEvent, { type: 'finding.recorded' }> => e.type === 'finding.recorded')!.finding;
    expect(f.artifacts!.length).toBe(2);
    // 업로드는 저장된 finding.recorded 에 신고된 키만 받는다 — 근거가 GET 되면 발견 이벤트도 control-plane 에 있다
    for (const a of f.artifacts!) expect((await fetch(`${url}/artifacts/${runId}/${a.key}`)).status).toBe(200);
    // 탐색 Run 으로 등록됐다(티켓 04): Cycle 의 explores 에 보이고 상태·매트릭스·Verdict 에는 들지 않는다
    const view = (await (await fetch(`${url}/cycles/c1`)).json()) as { state: string; matrix: object; explores?: Array<Record<string, unknown>> };
    expect(view.explores).toEqual([expect.objectContaining({ runId, goal: '로그인 화면을 둘러본다', state: 'finished', endedBy: 'covered', issues: 1, warnings: 0 })]);
    expect(view).toMatchObject({ state: 'draft', matrix: {} });
    expect(logs.join('\n')).toMatch(/⚑ issue high 환영 문구에 이름이 없다/);
    expect(logs.join('\n')).toMatch(/끝: covered/);
  });

  it('앱 노트(--app-notes)를 탐색 요청에 싣는다', async () => {
    await cycle();
    const notes = path.join(spool, 'notes'); fs.mkdirSync(notes); fs.writeFileSync(path.join(notes, 'com.app.md'), '로그인은 qa 로');
    const executor = scriptedExecutor([end]);
    expect(await exploreOnce(args({ appNotes: notes }), { ...deps([]), agent: { executor } })).toBe(EXIT.ok);
    expect(executor.requests[0]!.appNotes).toBe('로그인은 qa 로');
  });

  it('issue 가 없으면 0(warning 은 실패가 아니다)', async () => {
    await cycle();
    expect(await exploreOnce(args(), deps([finding('어색한 문구', 'warning'), end]))).toBe(EXIT.ok);
  });

  it('엔진을 못 만들면(기기 불가) 2, run.finished infra-failed 로 닫는다', async () => {
    await cycle();
    const code = await exploreOnce(args(), deps([end], { createEngine: async () => { throw new Error('꽂힌 기기가 없음'); } }));
    expect(code).toBe(EXIT.blocked);
    expect(sent.map((e) => e.type)).toEqual(['run.started', 'run.finished']);
    expect(sent.at(-1)).toMatchObject({ state: 'infra-failed' });
    expect(sent[0]).toMatchObject({ kind: 'explore' });
  });

  it('탐색이 막혀 끝나면(반복 고리) 2', async () => {
    await cycle();
    let i = 0;
    const exec = scriptedExecutor(() => (i++ % 2 === 0 ? { name: 'tap', input: { ref: '@e1' } } : { name: 'tap', input: { ref: '@e0' } }) as ToolCall);
    expect(await exploreOnce(args(), { ...deps([]), agent: { executor: exec } })).toBe(EXIT.blocked);
  });

  it('없는 Cycle 이면 설정 오류 3', async () => {
    expect(await exploreOnce(args({ cycle: 'nope' }), deps([end]))).toBe(EXIT.config);
  });
});

describe('parseExploreArgs', () => {
  const base = ['--control-plane', 'http://x', '--cycle', 'c', '--target', 't'];
  it('--goal 이 필요하고, 예산 기본값은 40턴·15분', () => {
    expect(() => parseExploreArgs(base, {})).toThrow(/--goal/);
    expect(parseExploreArgs([...base, '--goal', 'g'], {})).toMatchObject({ goal: 'g', maxTurns: 40, maxMinutes: 15, engine: 'mobile' });
  });
  it('예산 플래그: --max-turns 1~200, --max-minutes 1~120, --max-tokens 1 이상', () => {
    expect(parseExploreArgs([...base, '--goal', 'g', '--max-turns', '12', '--max-minutes', '3', '--max-tokens', '50000'], {})).toMatchObject({ maxTurns: 12, maxMinutes: 3, maxTokens: 50000 });
    expect(() => parseExploreArgs([...base, '--goal', 'g', '--max-turns', '0'], {})).toThrow(/--max-turns/);
    expect(() => parseExploreArgs([...base, '--goal', 'g', '--max-minutes', '500'], {})).toThrow(/--max-minutes/);
  });
  it('테스트 전용 옵션(--tests 등)은 받지 않는다', () => {
    expect(() => parseExploreArgs([...base, '--goal', 'g', '--tests', 'd'], {})).toThrow(/모르는 옵션/);
  });
});

describe('main explore', () => {
  it('--help 는 0, 명령 목록에 explore 가 있다', async () => {
    expect(await main(['explore', '--help'], {})).toBe(EXIT.ok);
    expect(await main(['explore'], {})).toBe(EXIT.config);
  });
});
