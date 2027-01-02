// Studio 작업 프로세스(ADR 0005): plain Node 로 돌아 기기·러너·에이전트를 맡는다.
// Electron 의 Node(BoringSSL)가 아니라 순정 Node 라 TLS·사내망 CA·네이티브 모듈(node-usb) 경로가 runner-agent 와 같다.
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { createAndroidBackend, createDeviceServer, createIosBackend, defaultDiscoveryFile, devicectlApps, devicectlCrashes, devicectlLocked, iosLauncherFromEnv, iosSimulatorsFromEnv } from '@sinclair/device-layer';
import { createMobileEngine, rpcOverDispatcher } from '@sinclair/engine-mobile';
import { agentFromEnv, APP_NOTES_DIR, createAppNotes, createPiiFilter, claudeOptionsFromEnv, probeClaude, DEFAULT_AGENT_MODEL } from '@sinclair/agent';
import type { Engine } from '@sinclair/protocol';
import type { AgentStatus, FromWorker, StudioRequest, StudioResponses, ToWorker } from '../shared/studio-ipc.ts';
import { connectDevices } from './device-session.ts';
import { createWebDevice, withWebDevice, WEB_DEVICE_ID } from './web-device.ts';
import { createSessionManager, type SessionAgent } from './sessions.ts';
import { saveRecording } from './save-recording.ts';
import { startLiveServer, type LiveServer } from './live-server.ts';
import { listRecordings, openRecording, saveEditedRecording, deleteRecording, restoreRecording, replayHere } from './recordings.ts';
import { runAsCycle, cycleStatus } from './run-cycle.ts';
import { fetchOpenRequests, ackOpenRequest } from './open-requests.ts';
import * as runnerModule from '@sinclair/runner';
import { installRunnerBridge } from './runner-bridge.ts';
import { createTestRunManager } from './test-runs.ts';
import { createTraceReader, traceShot } from './trace-reader.ts';
import { createExplorationManager } from './explorations.ts';
import { groupGraph } from './group-graph.ts';
import { createGraphReader, readGraphDir } from './graph-reader.ts';
import { graphStart } from './screen-walk.ts';
import { impactOf, impactRepo, recheckWith, writeScreenTests } from './impact.ts';

// 사용자 테스트 파일의 '@sinclair/runner' 를 이 프로세스의 러너 인스턴스로(test() 레지스트리가 하나여야 runTests 가 그 파일의 테스트를 본다)
installRunnerBridge(runnerModule as unknown as Record<string, unknown>);

const send = (m: FromWorker): void => { process.send?.(m); };

/** 헬퍼 APK: SINCLAIR_STUDIO_HELPER_APK, 없으면 리포 빌드 산출물(개발). 없어도 열 수는 있다(헬퍼가 이미 깔린 기기) */
function helperApk(): string | undefined {
  if (process.env.SINCLAIR_STUDIO_HELPER_APK) return process.env.SINCLAIR_STUDIO_HELPER_APK;
  const repo = path.resolve(import.meta.dirname, '../../../../packages/device-layer/android-helper/app/build/outputs/apk/debug/app-debug.apk');
  return existsSync(repo) ? repo : undefined;
}

// 웹 기기(studio-web): 이 머신의 Chromium 하나. 디바이스 연결과 따로라 기기가 없어도 쓴다
const web = createWebDevice({ env: process.env });
let connection: Promise<ReturnType<typeof withWebDevice>> | undefined;
const devices = (): Promise<ReturnType<typeof withWebDevice>> => (connection ??= connectDevices({
  discoveryFile: process.env.SINCLAIR_DEVICE_RPC_FILE || defaultDiscoveryFile(process.env),
  openOwn: async () => {
    const apk = helperApk();
    const backend = createAndroidBackend({ dadb: { includeEmulators: true }, ...(apk ? { helperApkPath: apk } : {}) });
    // iOS(ios-backend 05·08): macOS 에서만, 켜져 있는 시뮬레이터도(Android 에뮬레이터처럼). 러너 빌드는 SINCLAIR_IOS_XCTESTRUN 또는 리포 빌드 산출물
    const apps = devicectlApps();
    const ios = process.platform === 'darwin' ? createIosBackend({ launcher: iosLauncherFromEnv(process.env).launcher, simulators: iosSimulatorsFromEnv(process.env), appInstalled: apps.installed, installedApps: apps.list, locked: devicectlLocked(), crashes: devicectlCrashes() }) : undefined;
    const server = createDeviceServer([backend, ...(ios ? [ios] : [])]);
    return { rpc: rpcOverDispatcher(server), openStream: (id, o) => server.openStream!(id, o), close: async () => { await backend.close(); await ios?.close(); } };
  },
}).then((c) => withWebDevice(c, web)));

// 에이전트: SINCLAIR_AGENT_* · ANTHROPIC_* 환경변수로(runner-agent 와 같은 설정). 실행기는 한 번 만들어 둔다
let agentSetup: SessionAgent | undefined;
const agent = async (): Promise<SessionAgent> => {
  if (agentSetup) return agentSetup;
  const status = await agentStatus();
  if (!status.ready) throw new Error(status.reason ?? '에이전트를 쓸 수 없음');
  const a = agentFromEnv(process.env);
  agentSetup = { executor: a.executor, ...(a.pii ? { pii: a.pii } : {}), ...(a.vision ? { vision: a.vision } : {}), ...(a.maxTurns !== undefined ? { maxTurns: a.maxTurns } : {}), ...(a.timeoutMs !== undefined ? { timeoutMs: a.timeoutMs } : {}) };
  return agentSetup;
};
/** 자격 증명·API 연결 점검(토큰 세기 한 번, 과금 없음). 준비되면 기억, 아니면 다음에 다시 본다 */
let readyStatus: AgentStatus | undefined;
async function agentStatus(): Promise<AgentStatus> {
  if (readyStatus) return readyStatus;
  const model = process.env.SINCLAIR_AGENT_MODEL || DEFAULT_AGENT_MODEL;
  try {
    const r = await probeClaude(claudeOptionsFromEnv(process.env));
    if (r === 'ok') return (readyStatus = { ready: true, model });
    return { ready: false, model, reason: 'Claude API 에 닿지 않음 — 네트워크·사내망이면 NODE_EXTRA_CA_CERTS 를 확인' };
  } catch (err) {
    return { ready: false, model, reason: err instanceof Error ? err.message : String(err) };
  }
}
const platformOf = async (deviceId: string): Promise<string | undefined> => (await (await devices()).listDevices()).find((d) => d.id === deviceId)?.platform; // 웹 기기 포함 목록
/** 앱 로그의 개인정보 가림. 화면을 모델에 보낼 때 가림을 껐어도 로그는 가린다 */
const mask = createPiiFilter({ terms: (process.env.SINCLAIR_AGENT_PII_TERMS ?? '').split(',') }).redact;
const sessions = createSessionManager({
  engineFor: (deviceId) => engineFor(deviceId),
  platformOf, mask,
  onHome: async (deviceId) => (await devices()).onHome(deviceId),
  agent,
  emit: (sessionId, payload) => send({ type: 'event', event: { kind: 'session', sessionId, payload } }),
});

/** 세션·판정·테스트 실행의 엔진: 웹 기기는 패널과 같은 탭의 웹 엔진, 기기는 디바이스 RPC 위 engine-mobile */
async function engineFor(deviceId: string): Promise<Engine> {
  if (deviceId === WEB_DEVICE_ID) return web.engine();
  const c = await devices();
  if (!c.rpc) throw new Error(`기기 연결이 없음: ${c.connection.detail}`);
  return createMobileEngine(c.rpc, { deviceId });
}
const traces = createTraceReader();
// 실시간 화면(live-stream 03): 처음 요청 때 로컬 스트림 서버를 연다. 렌더러가 그 주소로 바로 읽는다(IPC 는 JSON 이라 동영상을 싣지 않는다)
let liveServer: Promise<LiveServer> | undefined;
const live = (): Promise<LiveServer> => (liveServer ??= startLiveServer({ openStream: async (id) => { const c = await devices(); if (!c.openStream) throw new Error('실시간 화면이 없는 연결'); return c.openStream(id, { maxSize: 1280, bitRate: 6_000_000 }); } }));
const testRuns = createTestRunManager({ engineFor, agent, emit: (runId, payload) => send({ type: 'event', event: { kind: 'test-run', runId, payload } }) });
const graphs = createGraphReader();
const explorations = createExplorationManager({
  engineFor,
  platformOf,
  mask,
  emit: (exploreId, payload) => send({ type: 'event', event: { kind: 'explore', exploreId, payload } }),
});

async function handle(req: StudioRequest): Promise<StudioResponses[StudioRequest['kind']]> {
  if (req.kind === 'agent-status') return agentStatus();
  if (req.kind === 'session-start' && testRuns.busy()) throw new Error('테스트 실행이 도는 중 — 끝난 뒤 세션');
  if (req.kind === 'session-start' && explorations.busy()) throw new Error('탐색이 도는 중 — 끝난 뒤 세션');
  if (req.kind === 'session-start') {
    const from = req.from ? graphStart(graphs.graph(req.from.handle), req.from.screen, { platform: await platformOf(req.deviceId), ...(req.from.avoid ? { avoid: req.from.avoid } : {}) }) : undefined;
    const app = from?.app ?? req.restartApp;
    return sessions.start(req.deviceId, req.goal, { ...(req.graphsDir ? { graphsDir: req.graphsDir } : {}), ...(from ? { from } : req.restartApp ? { restartApp: req.restartApp } : {}), ...(req.secrets ? { secrets: req.secrets } : {}), ...(req.testsDir ? { appNotes: createAppNotes(path.join(req.testsDir, APP_NOTES_DIR), app ? { defaultApp: app } : {}) } : {}) });
  }
  if (req.kind === 'session-stop') { await sessions.stop(req.sessionId); return null; }
  if (req.kind === 'session-assert') return sessions.assert(req.deviceId, req.statement);
  if (req.kind === 'expect-check') return sessions.expectCheck(req.deviceId, req.query, req.matcher, req.expected);
  if (req.kind === 'run-cycle') {
    if (!req.controlPlane || !req.testsDir) throw new Error('설정(control-plane·테스트 폴더)이 없음');
    // 타깃 플랫폼은 그 기기의 것(기기 목록에서) — iPhone Cycle 이 Android 조건으로 등록되지 않게
    const c = await devices();
    const platform = (await c.listDevices().catch(() => [])).find((d) => d.id === req.deviceId)?.platform; // 웹 기기 포함 목록
    return runAsCycle({ controlPlane: req.controlPlane, testsDir: req.testsDir, testName: req.testName, code: req.code, deviceId: req.deviceId, deviceLabel: req.deviceLabel, ...(platform === 'ios' || platform === 'android' || platform === 'web' ? { platform } : {}) });
  }
  if (req.kind === 'open-requests') return req.controlPlane ? fetchOpenRequests({ controlPlane: req.controlPlane, devices: req.devices }) : [];
  if (req.kind === 'open-ack') { if (req.controlPlane) await ackOpenRequest({ controlPlane: req.controlPlane, id: req.id }); return null; }
  if (req.kind === 'cycle-status') {
    if (!req.controlPlane) throw new Error('설정(control-plane)이 없음');
    return cycleStatus({ controlPlane: req.controlPlane, cycleId: req.cycleId });
  }
  if (req.kind === 'save-recording') return saveRecording(req);
  if (req.kind === 'stream-open') return { url: (await live()).urlFor(req.deviceId) };
  // 녹화 편집(recording-edit 03)
  if (req.kind.startsWith('recording-')) {
    if (!('controlPlane' in req) || !req.controlPlane) throw new Error('설정(control-plane)이 없음 — 녹화는 control-plane 에 있다');
    const controlPlane = req.controlPlane;
    if (req.kind === 'recording-list') return listRecordings({ controlPlane, ...(req.app ? { app: req.app } : {}), ...(req.q ? { q: req.q } : {}) });
    if (req.kind === 'recording-get') return openRecording({ controlPlane, key: req.key });
    if (req.kind === 'recording-save') return saveEditedRecording({ controlPlane, key: req.key, entry: req.entry, by: req.by, reason: req.reason });
    if (req.kind === 'recording-delete') { await deleteRecording({ controlPlane, key: req.key }); return null; }
    if (req.kind === 'recording-restore') return restoreRecording({ controlPlane, key: req.key });
    if (req.kind === 'recording-replay') {
      if (sessions.busy() || testRuns.busy() || explorations.busy()) throw new Error('세션·테스트 실행·탐색이 도는 중 — 끝난 뒤 재생');
      const { entry } = await openRecording({ controlPlane, key: req.key });
      return replayHere(await engineFor(req.deviceId), entry, { ...(req.restartApp ? { restartApp: req.restartApp } : {}), ...(req.secrets ? { secrets: req.secrets } : {}) });
    }
    throw new Error(`알 수 없는 녹화 요청: ${req.kind}`);
  }
  if (req.kind === 'test-list') { if (!req.testsDir) throw new Error('테스트 폴더 설정이 없음'); return testRuns.list(req.testsDir, req.file); }
  if (req.kind === 'test-run-start') {
    if (!req.testsDir || !req.traceDir) throw new Error('테스트 폴더·트레이스 폴더 설정이 없음');
    if (sessions.busy()) throw new Error('에이전트 세션이 도는 중 — 끝난 뒤 실행');
    if (explorations.busy()) throw new Error('탐색이 도는 중 — 끝난 뒤 실행');
    return testRuns.start({ deviceId: req.deviceId, testsDir: req.testsDir, file: req.file, traceDir: req.traceDir, ...(req.only ? { only: req.only } : {}), ...(req.stepMode ? { stepMode: true } : {}), ...(req.pauseOnFailure ? { pauseOnFailure: true } : {}), ...(req.controlPlane ? { controlPlane: req.controlPlane } : {}) });
  }
  if (req.kind === 'test-run-stop') { testRuns.stop(req.runId); return null; }
  if (req.kind === 'trace-load') {
    const dir = req.dir ?? (req.runId && req.traceRoot ? path.join(req.traceRoot, req.runId) : undefined);
    if (!dir) throw new Error('트레이스 위치가 없음');
    return traces.load(dir);
  }
  if (req.kind === 'trace-shot') { if (!req.traceRoot) throw new Error('트레이스 폴더를 모름'); return traceShot(req.traceRoot, req); }
  if (req.kind === 'trace-file') return traces.file(req.handle, req.attemptId, req.file);
  if (req.kind === 'test-run-resume') { testRuns.resume(req.runId, req.mode); return null; }
  // 탐색·화면 그래프(studio-graph)
  if (req.kind === 'explore-start') {
    if (!req.graphsDir) throw new Error('그래프 폴더가 없음');
    if (sessions.busy() || testRuns.busy()) throw new Error('세션·테스트 실행이 도는 중 — 끝난 뒤 탐색');
    return explorations.start({ ...req, graphsDir: req.graphsDir }); // 하나씩 옮겨 적으면 새로 생긴 값이 빠진다(only 가 빠져 '여기부터 탐색' 이 '이어서 탐색' 으로 돌았다)
  }
  if (req.kind === 'explore-stop') { explorations.stop(req.exploreId); return null; }
  if (req.kind === 'graph-list') return req.graphsDir ? graphs.list(req.graphsDir) : [];
  if (req.kind === 'graph-load') {
    const dir = req.dir ?? (req.id && req.graphsDir ? path.join(req.graphsDir, req.id) : undefined);
    if (!dir) throw new Error('그래프 위치가 없음');
    return graphs.load(dir);
  }
  if (req.kind === 'graph-group') { if (!req.graphsDir) throw new Error('그래프 폴더가 없음'); return groupGraph(req.graphsDir, req.id); }
  if (req.kind === 'graph-shot') return graphs.shot(req.handle, req.screen);
  if (req.kind === 'graph-log') return graphs.log(req.handle, req.problem);
  // 변경 영향(spec 0010). 저장소 폴더는 메인이 사람이 고른 것에서 넣는다
  if (req.kind === 'impact-repo') return req.repoDir ? impactRepo(req.repoDir, req.since) : null;
  if (req.kind === 'impact-analyze') {
    if (!req.repoDir || !req.graphsDir) throw new Error('앱 저장소를 먼저 골라야 함');
    return impactOf({ graphDir: path.join(req.graphsDir, req.graph), repoDir: req.repoDir, base: req.base, avoid: req.avoid });
  }
  if (req.kind === 'impact-run') {
    if (!req.graphsDir || !req.testsDir || !req.traceDir) throw new Error('테스트 폴더·트레이스 폴더 설정이 없음');
    if (sessions.busy() || explorations.busy() || testRuns.busy()) throw new Error('세션·탐색·테스트 실행이 도는 중 — 끝난 뒤 실행');
    const graph = await readGraphDir(path.join(req.graphsDir, req.graph)), platform = await platformOf(req.deviceId);
    if (platform !== graph.app.platform) throw new Error(`이 화면 흐름은 ${graph.app.platform} 의 것인데 고른 기기는 ${platform ?? '알 수 없음'}`);
    const { files, kept } = await writeScreenTests({ graph, name: req.graph, testsDir: req.testsDir, screens: req.screens, avoid: req.avoid });
    if (!files.length) throw new Error('고른 화면으로 만들 수 있는 테스트가 없음');
    return { ...(await testRuns.start({ deviceId: req.deviceId, testsDir: req.testsDir, file: files, traceDir: req.traceDir, recheck: recheckWith({ graph, avoid: req.avoid, kept, mask }), ...(req.controlPlane ? { controlPlane: req.controlPlane } : {}) })), kept };
  }
  const c = await devices();
  if (req.kind === 'connection') return c.connection;
  switch (req.kind) {
    case 'devices': return c.listDevices();
    case 'foreground-app': return c.foregroundApp(req.deviceId);
    case 'snapshot': return c.snapshot(req.deviceId);
    case 'tap': await c.tap(req.deviceId, req.x, req.y); return null;
    case 'swipe': await c.swipe(req.deviceId, { x: req.fromX, y: req.fromY }, { x: req.toX, y: req.toY }, req.durationMs); return null;
    case 'text': await c.text(req.deviceId, req.text); return null;
    case 'key': await c.key(req.deviceId, req.key); return null;
    case 'button': await c.button(req.deviceId, req.button); return null;
    case 'navigate': await c.navigate(req.deviceId, req.url); return null;
    default: throw new Error(`알 수 없는 요청: ${req.kind}`);
  }
}

process.on('message', (raw: unknown) => {
  const m = raw as ToWorker;
  if (m?.type === 'ping' && typeof m.id === 'string') {
    const reply = () => send({ type: 'pong', id: m.id, node: process.version, pid: process.pid });
    if (m.delayMs) setTimeout(reply, m.delayMs); else reply();
    return;
  }
  if (m?.type === 'request' && typeof m.id === 'string') {
    handle(m.request).then(
      (value) => send({ type: 'response', id: m.id, ok: true, value }),
      (err: unknown) => send({ type: 'response', id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
  }
});
// 메인이 사라지면(IPC 끊김) 곧바로 끝난다 — 고아로 남아 기기를 잡고 있지 않게. 터미널에서 Ctrl+C 로 끌 때도 폰에 보내던 메시지는 끝까지 보내고 끝난다
const quit = (): void => { void (connection ? connection.then((c) => c.close()).catch(() => {}) : Promise.resolve()).finally(() => process.exit(0)); };
process.on('disconnect', quit).on('SIGINT', quit).on('SIGTERM', quit);
send({ type: 'ready', node: process.version, pid: process.pid });
