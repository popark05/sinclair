// preload(CJS, 샌드박스): 렌더러에 StudioApi 만 노출한다. ipcRenderer 자체는 넘기지 않는다.
import { contextBridge, ipcRenderer } from 'electron';
import { STUDIO_CHANNELS, type ConnectionInfo, type StudioApi, type StudioDevice, type StudioSnapshot, type WorkerStatus, type AgentStatus, type JudgeView, type StudioEvent, type TraceLoad, type TraceFileView, type GraphLoad, type GraphShotView, type GraphSummaryView, type ImpactRepoView, type ImpactView } from '../shared/studio-ipc.ts';
import type { UpdateStatus } from '../shared/update.ts';
import type { StudioCommand } from '../shared/commands.ts';

const api: StudioApi = {
  getWorkerStatus: () => ipcRenderer.invoke(STUDIO_CHANNELS.workerStatus) as Promise<WorkerStatus>,
  onWorkerStatus: (cb) => {
    const listener = (_e: unknown, s: WorkerStatus) => cb(s);
    ipcRenderer.on(STUDIO_CHANNELS.workerStatusChanged, listener);
    return () => { ipcRenderer.removeListener(STUDIO_CHANNELS.workerStatusChanged, listener); };
  },
  ping: () => ipcRenderer.invoke(STUDIO_CHANNELS.ping) as Promise<{ roundTripMs: number; node: string }>,
  connection: () => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'connection' }) as Promise<ConnectionInfo>,
  listDevices: () => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'devices' }) as Promise<StudioDevice[]>,
  foregroundApp: (deviceId) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'foreground-app', deviceId }) as Promise<string | null>,
  snapshot: (deviceId) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'snapshot', deviceId }) as Promise<StudioSnapshot>,
  tap: async (deviceId, x, y) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'tap', deviceId, x, y }); },
  swipe: async (deviceId, a, b, durationMs) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'swipe', deviceId, fromX: a.x, fromY: a.y, toX: b.x, toY: b.y, durationMs }); },
  text: async (deviceId, text) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'text', deviceId, text }); },
  key: async (deviceId, key) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'key', deviceId, key }); },
  button: async (deviceId, button) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'button', deviceId, button }); },
  navigate: async (deviceId, url) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'navigate', deviceId, url }); },
  liveUrl: async (deviceId) => ((await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'stream-open', deviceId })) as { url: string }).url,
  recordings: {
    list: (filter) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-list', ...filter }),
    get: (key) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-get', key }),
    save: (key, entry, by, reason) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-save', key, entry, by, reason }),
    remove: async (key) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-delete', key }); },
    restore: (key) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-restore', key }),
    replay: (deviceId, key, opts) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'recording-replay', deviceId, key, ...(opts ?? {}) }),
  },
  agentStatus: () => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'agent-status' }) as Promise<AgentStatus>,
  startSession: (deviceId, goal, opts) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'session-start', deviceId, goal, ...(opts?.restartApp ? { restartApp: opts.restartApp } : {}), ...(opts?.from ? { from: opts.from } : {}), ...(opts?.secrets && Object.keys(opts.secrets).length ? { secrets: opts.secrets } : {}) }) as Promise<{ sessionId: string }>,
  stopSession: async (sessionId) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'session-stop', sessionId }); },
  assertNow: (deviceId, statement) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'session-assert', deviceId, statement }) as Promise<JudgeView>,
  expectCheck: (deviceId, query, matcher, expected) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'expect-check', deviceId, query, matcher, ...(expected !== undefined ? { expected } : {}) }) as Promise<JudgeView>,
  runAsCycle: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'run-cycle', ...input }),
  cycleStatus: (cycleId) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'cycle-status', cycleId }),
  openRequests: (devices) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'open-requests', devices }),
  openAck: (id) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'open-ack', id }),
  onOpenLink: (cb) => {
    const listener = (_e: unknown, id: string) => cb(id);
    ipcRenderer.on(STUDIO_CHANNELS.openLink, listener);
    return () => { ipcRenderer.removeListener(STUDIO_CHANNELS.openLink, listener); };
  },
  onCommand: (cb) => {
    const listener = (_e: unknown, c: StudioCommand) => cb(c);
    ipcRenderer.on(STUDIO_CHANNELS.command, listener);
    return () => { ipcRenderer.removeListener(STUDIO_CHANNELS.command, listener); };
  },
  openConsole: (url) => ipcRenderer.invoke(STUDIO_CHANNELS.openConsole, url),
  getSettings: () => ipcRenderer.invoke(STUDIO_CHANNELS.getSettings),
  getUpdateStatus: () => ipcRenderer.invoke(STUDIO_CHANNELS.updateStatus) as Promise<UpdateStatus>,
  onUpdateStatus: (cb) => {
    const listener = (_e: unknown, s: UpdateStatus) => cb(s);
    ipcRenderer.on(STUDIO_CHANNELS.updateStatusChanged, listener);
    return () => { ipcRenderer.removeListener(STUDIO_CHANNELS.updateStatusChanged, listener); };
  },
  checkUpdate: () => ipcRenderer.invoke(STUDIO_CHANNELS.updateCheck) as Promise<UpdateStatus>,
  installUpdate: () => ipcRenderer.invoke(STUDIO_CHANNELS.updateInstall) as Promise<UpdateStatus>,
  setSettings: (settings) => ipcRenderer.invoke(STUDIO_CHANNELS.setSettings, settings),
  saveRecording: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'save-recording', ...input }) as Promise<{ key: string }>,
  tests: {
    list: () => ipcRenderer.invoke(STUDIO_CHANNELS.testsList) as Promise<{ dir: string; files: string[] }>,
    read: (file) => ipcRenderer.invoke(STUDIO_CHANNELS.testsRead, file) as Promise<string>,
    write: (file, content) => ipcRenderer.invoke(STUDIO_CHANNELS.testsWrite, file, content) as Promise<void>,
    create: (file, content) => ipcRenderer.invoke(STUDIO_CHANNELS.testsCreate, file, content) as Promise<void>,
    rename: (from, to) => ipcRenderer.invoke(STUDIO_CHANNELS.testsRename, from, to) as Promise<void>,
  },
  trace: {
    load: (runId) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'trace-load', runId }) as Promise<TraceLoad>,
    openDir: () => ipcRenderer.invoke(STUDIO_CHANNELS.traceOpenDir) as Promise<TraceLoad | null>,
    shot: (runId, attemptId, step) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'trace-shot', runId, attemptId, step }) as Promise<GraphShotView | null>,
    file: (handle, attemptId, file) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'trace-file', handle, attemptId, file }) as Promise<TraceFileView>,
  },
  graphs: {
    explore: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'explore-start', ...input }) as Promise<{ exploreId: string }>,
    stop: async (exploreId) => { await ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'explore-stop', exploreId }); },
    list: () => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'graph-list' }) as Promise<GraphSummaryView[]>,
    load: (id) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'graph-load', id }) as Promise<GraphLoad>,
    group: (id) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'graph-group', id }) as Promise<{ id: string }>,
    openDir: () => ipcRenderer.invoke(STUDIO_CHANNELS.graphOpenDir) as Promise<GraphLoad | null>,
    shot: (handle, screen) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'graph-shot', handle, screen }) as Promise<GraphShotView | null>,
    log: (handle, problem) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'graph-log', handle, problem }) as Promise<string | null>,
  },
  impact: {
    repo: (app, since) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'impact-repo', app, since }) as Promise<ImpactRepoView | null>,
    chooseRepo: (app, since) => ipcRenderer.invoke(STUDIO_CHANNELS.impactOpenRepo, app, since) as Promise<ImpactRepoView | null>,
    analyze: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'impact-analyze', ...input }) as Promise<ImpactView>,
    run: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'impact-run', ...input }) as Promise<{ runId: string; kept: string[] }>,
  },
  testRun: {
    list: (file) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'test-list', file }) as Promise<Array<{ name: string; skip: boolean }>>,
    start: (input) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'test-run-start', ...input }) as Promise<{ runId: string }>,
    stop: (runId) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'test-run-stop', runId }) as Promise<void>,
    resume: (runId, mode) => ipcRenderer.invoke(STUDIO_CHANNELS.request, { kind: 'test-run-resume', runId, mode }) as Promise<void>,
  },
  saveTestFile: (suggestedName, content) => ipcRenderer.invoke(STUDIO_CHANNELS.saveTestFile, suggestedName, content) as Promise<string | null>,
  onEvent: (cb) => {
    const listener = (_e: unknown, ev: StudioEvent) => cb(ev);
    ipcRenderer.on(STUDIO_CHANNELS.event, listener);
    return () => { ipcRenderer.removeListener(STUDIO_CHANNELS.event, listener); };
  },
};
contextBridge.exposeInMainWorld('sinclair', api);
