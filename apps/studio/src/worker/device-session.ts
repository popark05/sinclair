// 작업 프로세스의 기기 연결(studio 02, ADR 0005): 같은 머신에 살아 있는 데몬이 디바이스 RPC 를 열어 두었으면 거기 붙고(USB 를 다투지 않게),
// 없으면 직접 Android 백엔드와 디바이스 서버를 연다. 둘 다 안 되면 none 과 사유.
import http from 'node:http';
import { readDeviceRpc, type DeviceRpcDiscovery, type DeviceStream, type DeviceStreamOptions } from '@sinclair/device-layer';
import { createStreamFrameParser, type StreamFrame } from '@sinclair/protocol';
import { DeviceRpcTransportError, rpcOverHttp, type DeviceRpc } from '@sinclair/engine-mobile';
import { appPackageOf, isLauncherPackage } from '@sinclair/agent';
import type { DeviceInfo, DeviceRpcMethod, SemanticNode } from '@sinclair/protocol';
import type { ConnectionInfo, StudioDevice, StudioKey, StudioSnapshot } from '../shared/studio-ipc.ts';
import type { ForegroundAppResult, SnapshotResult } from '@sinclair/protocol';

export interface OwnDevices { rpc: DeviceRpc; close(): Promise<void>; /** 실시간 화면(live-stream 03): 자기 디스패처의 openStream */ openStream?: (deviceId: string, opts: DeviceStreamOptions) => Promise<DeviceStream> }
export interface ConnectDeps {
  discoveryFile: string;
  /** 데몬이 없을 때 직접 연다 */
  openOwn: () => Promise<OwnDevices>;
  /** 데몬 RPC 가 응답하는지 보는 기한(기본 2초) */
  probeTimeoutMs?: number;
}
export interface DeviceConnection {
  /** 지금의 연결. 데몬이 다시 켜지면 바뀌므로 들고 있지 말고 물을 때마다 읽는다 */
  readonly connection: ConnectionInfo;
  rpc?: DeviceRpc;
  listDevices(): Promise<StudioDevice[]>;
  foregroundApp(deviceId: string): Promise<string | null>;
  /** 앞 화면이 홈 화면 앱인가. 기기가 모르면 거짓(iOS 는 홈 화면과 모르는 앱을 똑같이 '앱 없음' 으로 알려 늘 거짓) */
  onHome(deviceId: string): Promise<boolean>;
  snapshot(deviceId: string): Promise<StudioSnapshot>;
  tap(deviceId: string, x: number, y: number): Promise<void>;
  swipe(deviceId: string, from: { x: number; y: number }, to: { x: number; y: number }, durationMs: number): Promise<void>;
  text(deviceId: string, text: string): Promise<void>;
  key(deviceId: string, key: StudioKey): Promise<void>;
  button(deviceId: string, button: 'back' | 'home'): Promise<void>;
  /** 실시간 화면(live-stream 03): 없으면 스냅샷만 */
  openStream?(deviceId: string, opts: DeviceStreamOptions): Promise<DeviceStream>;
  close(): Promise<void>;
}

const KEYCODES: Record<StudioKey, string> = { enter: 'KEYCODE_ENTER', backspace: 'KEYCODE_DEL', tab: 'KEYCODE_TAB', escape: 'KEYCODE_ESCAPE', up: 'KEYCODE_DPAD_UP', down: 'KEYCODE_DPAD_DOWN', left: 'KEYCODE_DPAD_LEFT', right: 'KEYCODE_DPAD_RIGHT' };
const noDevice = async (): Promise<never> => { throw new Error('기기 연결이 없음'); };

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${ms}ms 안에 응답 없음`)), ms))]);
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const toStudioDevice = (d: DeviceInfo): StudioDevice => ({ id: d.id, platform: d.platform, model: d.model, osVersion: d.osVersion, state: d.state, ...(d.stateDetail ? { stateDetail: d.stateDetail } : {}), ...(d.helper ? { helper: d.helper.state } : {}), ...(d.inUse ? { inUse: true } : {}) });

function over(rpc: DeviceRpc, connection: () => ConnectionInfo, close: () => Promise<void>, openStream?: DeviceConnection['openStream']): DeviceConnection {
  const askForeground = async (deviceId: string): Promise<string | null | undefined> =>
    (await (rpc.call('device.apps.foreground', { deviceId }) as Promise<ForegroundAppResult>).catch(() => undefined))?.appId;
  return {
    get connection() { return connection(); }, rpc, close, ...(openStream ? { openStream } : {}),
    listDevices: async () => ((await rpc.call('devices.list', {})) as DeviceInfo[]).map(toStudioDevice),
    // 기기에 직접 묻고(화면 트리에 resource-id 가 없는 앱도), 모르거나 구버전 데몬(메서드 없음)이면 화면 트리의 resource-id 패키지로.
    // 홈 화면 런처는 앱이 아니다: 앱 id 로 채우면 세션·내보내기가 app.restart(런처)로 시작하고 Cycle 은 실행 실패(실기 SM-N981N)
    foregroundApp: async (deviceId) => {
      const asked = await askForeground(deviceId);
      if (asked) return isLauncherPackage(asked) ? null : asked;
      return appPackageOf((await rpc.call('device.dump.ui', { deviceId })) as SemanticNode) ?? null;
    },
    onHome: async (deviceId) => { const app = await askForeground(deviceId); return !!app && isLauncherPackage(app); },
    snapshot: async (deviceId) => {
      const s = (await rpc.call('device.snapshot', { deviceId })) as SnapshotResult;
      return { png: s.screenshot.base64, root: s.root, capturedAt: s.capturedAt };
    },
    tap: async (deviceId, x, y) => { await rpc.call('device.io.tap', { deviceId, x, y }); },
    swipe: async (deviceId, a, b, durationMs) => { await rpc.call('device.io.swipe', { deviceId, fromX: a.x, fromY: a.y, toX: b.x, toY: b.y, durationMs }); },
    text: async (deviceId, text) => { await rpc.call('device.io.text', { deviceId, text }); },
    key: async (deviceId, key) => { await rpc.call('device.io.keys', { deviceId, keys: [KEYCODES[key]] }); },
    button: async (deviceId, button) => { await rpc.call('device.io.button', { deviceId, button }); },
  };
}

/** 읽기만 하는 것: 데몬이 끊기며 답을 못 받았어도 새 데몬에 다시 물어도 된다. 입력은 이미 눌렸을 수 있어 다시 보내지 않는다 */
const READS: ReadonlySet<DeviceRpcMethod> = new Set<DeviceRpcMethod>(['devices.list', 'device.snapshot', 'device.dump.ui', 'device.apps.foreground']);

/**
 * 데몬을 따라간다. 데몬은 켤 때마다 포트와 토큰이 바뀌므로, 닿지 않으면 발견 파일을 다시 읽어 새 데몬으로 옮긴다(Studio 는 켜 둔 채).
 * 닿는 동안은 옮기지 않는다(같은 머신의 다른 데몬이 파일을 새로 쓸 수 있다). 데몬이 꺼진 동안 기기를 직접 열지도 않는다: 다시 켜진 데몬이 USB 를 못 잡는다
 */
function followDaemon(file: string, first: DeviceRpcDiscovery): { rpc: DeviceRpc; connection: () => ConnectionInfo; openStream: NonNullable<DeviceConnection['openStream']> } {
  const linkTo = (d: DeviceRpcDiscovery) => ({ d, rpc: rpcOverHttp({ port: d.port, token: d.token }) });
  let now = linkTo(first);
  const through = async <T>(use: (link: typeof now) => Promise<T>, again: boolean): Promise<T> => {
    const used = now;
    try { return await use(used); } catch (err) {
      if (!(err instanceof DeviceRpcTransportError)) throw err;
      const found = await readDeviceRpc(file);
      if (now === used) { // 함께 실패한 다른 호출이 먼저 옮겼으면 그대로 따른다
        if (!found) throw new DeviceRpcTransportError(`데몬이 꺼져 있음(pid ${used.d.pid}) — 다시 켜지면 저절로 붙는다`, { cause: err, neverSent: err.neverSent });
        if (found.port === used.d.port && found.token === used.d.token) throw err;
        now = linkTo(found);
      }
      if (!again && !err.neverSent) throw err;
      return use(now);
    }
  };
  return {
    rpc: { call: (method, params) => through((l) => l.rpc.call(method, params), READS.has(method)) },
    connection: () => ({ mode: 'daemon', detail: `데몬${now.d.agentId ? ` ${now.d.agentId}` : ''}(pid ${now.d.pid})의 디바이스 RPC` }),
    openStream: (id, o) => through((l) => httpStream(l.d.port, l.d.token, id, o), true),
  };
}

export async function connectDevices(deps: ConnectDeps): Promise<DeviceConnection> {
  const found = await readDeviceRpc(deps.discoveryFile);
  let daemonProblem = '';
  if (found) {
    try {
      await withTimeout(rpcOverHttp({ port: found.port, token: found.token }).call('devices.list', {}), deps.probeTimeoutMs ?? 2_000);
      const daemon = followDaemon(deps.discoveryFile, found);
      return over(daemon.rpc, daemon.connection, async () => {}, daemon.openStream);
    } catch (err) { daemonProblem = `데몬 디바이스 RPC 가 응답하지 않음(${errMsg(err)}) — 직접 연다. `; }
  }
  try {
    const own = await deps.openOwn();
    return over(own.rpc, () => ({ mode: 'own', detail: `${daemonProblem}작업 프로세스가 직접 연 디바이스 서버` }), () => own.close(), own.openStream);
  } catch (err) {
    return { connection: { mode: 'none', detail: `${daemonProblem}기기를 열 수 없음: ${errMsg(err)}` }, listDevices: async () => [], foregroundApp: async () => null, onHome: async () => false, snapshot: noDevice, tap: noDevice, swipe: noDevice, text: noDevice, key: noDevice, button: noDevice, close: async () => {} };
  }
}

/**
 * 데몬의 디바이스 RPC GET /stream/:deviceId(live-stream 02)를 프레임 스트림으로. close 는 연결을 끊는다(데몬이 기기 쪽 서버를 정리).
 * fetch 로 읽지 않는다: Node 의 fetch 는 본문이 5분 조용하면 스스로 끊는데, 멈춘 화면은 프레임을 내지 않는다
 */
async function httpStream(port: number, token: string, deviceId: string, opts: DeviceStreamOptions): Promise<DeviceStream> {
  const qs = new URLSearchParams({ ...(opts.maxSize ? { maxSize: String(opts.maxSize) } : {}), ...(opts.bitRate ? { bitRate: String(opts.bitRate) } : {}) });
  const req = http.get({ host: '127.0.0.1', port, path: `/stream/${encodeURIComponent(deviceId)}${qs.size ? `?${qs}` : ''}`, headers: { authorization: `Bearer ${token}` }, agent: false });
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => { req.once('response', resolve); req.on('error', reject); })
    .catch((err: unknown) => { throw new DeviceRpcTransportError(`데몬 실시간 화면에 연결하지 못함: ${errMsg(err)}`, { cause: err }); });
  if (res.statusCode === 401) { res.resume(); throw new DeviceRpcTransportError('데몬 실시간 화면에 연결하지 못함: HTTP 401'); }
  if (res.statusCode !== 200) {
    let why = '';
    try { for await (const c of res.setEncoding('utf8')) why += c as string; } catch { /* 사유를 다 못 받음 */ }
    throw new Error(`데몬 실시간 화면 ${res.statusCode}: ${why.slice(0, 200)}`);
  }
  let closed = false;
  const close = async (): Promise<void> => { closed = true; req.destroy(); };
  async function* frames(): AsyncGenerator<StreamFrame> {
    const parser = createStreamFrameParser();
    try {
      for await (const chunk of res) for (const f of parser.push(chunk as Buffer)) yield f;
    } catch (err) { if (!closed) throw err; }
    finally { await close(); }
  }
  return { frames: frames(), close };
}
