// @vitest-environment node
// --engine web(spec 0004 티켓 04): 실제 Chromium 으로 run 하나, 브라우저 슬롯만 보고하는 데몬, 가짜 Android 기기 + 브라우저 슬롯 혼합 Cycle(매트릭스 두 열).
// 이 머신에 브라우저(설치된 Chrome·SINCLAIR_WEB_BROWSER·Playwright Chromium)가 없으면 건너뛴다.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { startControlPlane, type RunningControlPlane, type CycleView, type FleetView } from '@sinclair/control-plane';
import { findBrowser } from '@sinclair/engine-web';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { runOnce, runDaemon, parseDaemonArgs, parseRunArgs, AgentConfigError, EXIT } from '../src/index.ts';
import { isWebSlot, webSlotId } from '../src/web-node.ts';

const PAGE = fs.readFileSync(path.resolve(import.meta.dirname, '../../../packages/engine-web/test/fixtures/login.html'));
const TESTS = path.resolve(import.meta.dirname, 'fixtures/web-login');
const hasBrowser = findBrowser(process.env) !== undefined;
let site: http.Server;
let siteUrl: string;
let cp: RunningControlPlane | undefined;
let url: string;
let spool: string;
const logs: string[] = [];
beforeAll(async () => {
  site = http.createServer((_q, s) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(PAGE); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/login`;
});
afterAll(() => new Promise<void>((r) => site.close(() => r())));
beforeEach(async () => { cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' }); url = `http://127.0.0.1:${cp.server.port}`; spool = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-web-')); logs.length = 0; });
afterEach(async () => { await cp?.close(); fs.rmSync(spool, { recursive: true, force: true }); });
const post = (p: string, body: unknown) => fetch(`${url}${p}`, { method: 'POST', body: JSON.stringify(body) });
const view = async (id: string) => (await (await fetch(`${url}/cycles/${id}`)).json()) as CycleView;
const common = () => ({ controlPlane: url, tests: TESTS, spool, helperCache: path.join(spool, 'hc') });

describe('웹 슬롯 id·인자', () => {
  it('슬롯 id 는 노드마다 달라 Fleet 에서 유일하다', () => {
    expect(webSlotId('node-a', 1)).toBe('node-a:web-chromium-1');
    expect(isWebSlot('node-a:web-chromium-2')).toBe(true);
    expect(isWebSlot('web-chromium-1')).toBe(true);
    expect(isWebSlot('R5CT-web-chromium')).toBe(false);
    expect(isWebSlot(undefined)).toBe(false);
  });
  it('--engine web 과 --web-slots(0~8), --web-app', () => {
    const base = ['--control-plane', 'http://x', '--tests', 't'];
    expect(parseRunArgs([...base, '--cycle', 'c', '--target', 'w', '--engine', 'web', '--app', 'https://shop.example.com'], {})).toMatchObject({ engine: 'web', app: 'https://shop.example.com' });
    expect(parseDaemonArgs([...base, '--engine', 'mobile', '--web-slots', '3', '--web-app', 'https://shop.example.com'], {})).toMatchObject({ engine: 'mobile', webSlots: 3, webApp: 'https://shop.example.com' });
    expect(() => parseDaemonArgs([...base, '--web-slots', '9'], {})).toThrow(AgentConfigError);
    expect(() => parseDaemonArgs([...base, '--engine', 'firefox'], {})).toThrow(/fake\|mobile\|web/);
  });
});

describe.skipIf(!hasBrowser)('--engine web (실제 Chromium)', () => {
  it('run: 시작 URL(--app)의 로그인 화면에서 테스트가 통과하고 run.started 기기는 web-chromium-1', async () => {
    await post('/cycles', { cycleId: 'w1', build: 'b', targets: [{ id: 'chromium', platform: 'web' }] });
    const code = await runOnce({ ...common(), cycle: 'w1', target: 'chromium', engine: 'web', app: siteUrl }, { log: (l) => logs.push(l) });
    if (code !== EXIT.ok) console.log(logs.join('\n'));
    expect(code).toBe(EXIT.ok);
    const v = await view('w1');
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' });
    expect(v.matrix['로그인하면 환영 화면']!.chromium).toMatchObject({ verdict: 'passed' });
    expect(logs.join('\n')).toMatch(/브라우저 .+ \d+\.\d+.*시작 URL http:\/\/127\.0\.0\.1/);
    const run = (await (await fetch(`${url}/runs/${v.runs[0]!.runId}`)).json()) as { deviceId?: string };
    expect(run.deviceId).toBe('web-chromium-1');
  }, 60_000);

  it('daemon: 브라우저 슬롯 2개를 Fleet 에 보고하고 웹 조건 타깃 Run 을 슬롯으로 받는다', async () => {
    await post('/cycles', { cycleId: 'w2', build: 'b', targets: [{ id: 'chromium', platform: 'web' }], suite: { tests: TESTS } });
    await post('/cycles/w2/runs', { targetId: 'chromium', runId: 'r-web' });
    const r = await runDaemon({ ...common(), targets: [], engine: 'web', app: siteUrl, agent: 'node-w', pollMs: 50 }, {
      log: (l) => logs.push(l), maxRuns: 1,
    });
    const fleet = (await (await fetch(`${url}/fleet`)).json()) as FleetView;
    expect(r.runs).toEqual([{ runId: 'r-web', targetId: 'chromium', exitCode: EXIT.ok }]);
    const devices = fleet.nodes.find((n) => n.agentId === 'node-w')!.devices;
    expect(devices.map((d) => [d.id, d.platform, d.model])).toEqual([['node-w:web-chromium-1', 'web', 'Chromium'], ['node-w:web-chromium-2', 'web', 'Chromium']]);
    expect(devices[0]!.osVersion).toMatch(/^\d+\./);
    const v = await view('w2');
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' });
    expect(v.runs[0]!.lease?.deviceId).toBe('node-w:web-chromium-1');
  }, 60_000);

  it('혼합 Cycle: 가짜 Android 기기 + 브라우저 슬롯 1개 노드가 Android·웹 타깃 Run 을 함께 돌려 매트릭스에 두 열', async () => {
    await post('/cycles', { cycleId: 'w3', build: 'b', targets: [{ id: 'android', platform: 'android' }, { id: 'chromium', platform: 'web' }], suite: { tests: TESTS } });
    await post('/cycles/w3/runs', { targetId: 'android' });
    await post('/cycles/w3/runs', { targetId: 'chromium' });
    const androidEngines: Array<string | undefined> = [];
    const r = await runDaemon({ ...common(), targets: [], engine: 'fake', webSlots: 1, webApp: siteUrl, agent: 'node-m', pollMs: 50 }, {
      log: (l) => logs.push(l), maxRuns: 2,
      createEngine: async (a) => { androidEngines.push(a.device); const e = new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) }); return { engine: e, dispose: () => e.dispose(), deviceId: a.device! }; },
    });
    expect(r.runs.map((x) => [x.targetId, x.exitCode]).sort()).toEqual([['android', EXIT.ok], ['chromium', EXIT.ok]]);
    expect(androidEngines).toEqual(['fake-node-m']); // 웹 Run 은 끼운 엔진(모바일)을 쓰지 않았다
    const v = await view('w3');
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' });
    expect(v.matrix['로그인하면 환영 화면']).toMatchObject({ android: { verdict: 'passed' }, chromium: { verdict: 'passed' } });
  }, 60_000);

  it('워커 모드(bin): 브라우저 슬롯 2개에서 웹 Run 2개가 각자 워커로 동시에 돈다', async () => {
    const BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
    const WORKER = [process.execPath, '--experimental-transform-types', '--no-warnings=ExperimentalWarning', BIN];
    await post('/cycles', { cycleId: 'w4', build: 'b', targets: [{ id: 'chromium', platform: 'web' }], suite: { tests: TESTS } });
    await post('/cycles/w4/runs', { targetId: 'chromium', runId: 'r-a' });
    await post('/cycles/w4/runs', { targetId: 'chromium', runId: 'r-b' });
    const pids: number[] = [];
    const r = await runDaemon({ ...common(), targets: [], engine: 'web', app: siteUrl, agent: 'node-k', pollMs: 50 }, { log: (l) => logs.push(l), maxRuns: 2, workerCommand: WORKER, onWorkerSpawn: (_id, pid) => pids.push(pid) });
    if (r.runs.some((x) => x.exitCode !== EXIT.ok)) console.log(logs.join('\n'));
    expect(r.runs.map((x) => x.exitCode)).toEqual([EXIT.ok, EXIT.ok]);
    expect(new Set(pids).size).toBe(2);
    const v = await view('w4');
    expect(v).toMatchObject({ state: 'finished', verdict: 'verified' });
    expect(v.runs.map((x) => x.lease?.deviceId).sort()).toEqual(['node-k:web-chromium-1', 'node-k:web-chromium-2']);
  }, 90_000);
});
