// 여러 플랫폼 백엔드를 하나의 DeviceBackend 로(ios-backend 05): 목록은 합치고(한쪽이 실패해도 나머지는 보인다), 기기 호출은 그 기기를 가진 백엔드로.
// 데몬·Studio 가 디스패처를 거치지 않고 백엔드를 직접 부르는 곳(준비·정리·잠금 확인)에서 Android·iOS 를 가리지 않게 한다.
import type { DeviceBackend, DeviceInfo } from './backend.ts';
import { RpcError, RPC_ERRORS } from './rpc.ts';

export type RoutedBackend = Omit<DeviceBackend, 'platform'> & { readonly platform: DeviceBackend['platform']; readonly backends: readonly DeviceBackend[]; platformOf(deviceId: string): Promise<DeviceBackend['platform']> };

export interface RouteBackendsOptions {
  /** 백엔드 하나의 목록 기한(기본 15초). 넘기면 이번 목록에서 그 백엔드 기기를 뺀다 — 한 플랫폼이 멈춰도 목록 전체가 멈추지 않게 */
  listTimeoutMs?: number;
  /** 기한을 넘긴 백엔드(진단 로그용) */
  onListTimeout?: (platform: DeviceBackend['platform']) => void;
  /** 목록이 실패한 백엔드와 이유. 기기는 그냥 안 보이므로, 알리지 않으면 왜 없는지 알 수 없다(예: EverMock 이 USB 를 놓지 않음) */
  onListError?: (platform: DeviceBackend['platform'], message: string) => void;
}

const LIST_TIMEOUT_MS = 15_000;

export function routeBackends(backends: readonly DeviceBackend[], opts: RouteBackendsOptions = {}): RoutedBackend {
  const limit = opts.listTimeoutMs ?? LIST_TIMEOUT_MS;
  const list = (b: DeviceBackend): Promise<DeviceInfo[]> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<DeviceInfo[]>((resolve) => { timer = setTimeout(() => { opts.onListTimeout?.(b.platform); resolve([]); }, limit); timer.unref?.(); });
    return Promise.race([b.listDevices().catch((err: unknown) => { opts.onListError?.(b.platform, err instanceof Error ? err.message : String(err)); return []; }), late]).finally(() => clearTimeout(timer));
  };
  const owner = async (id: string): Promise<DeviceBackend> => {
    for (const b of backends) if ((await list(b)).some((d) => d.id === id)) return b;
    throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${id}`);
  };
  return {
    platform: backends[0]?.platform ?? 'android',
    backends,
    async platformOf(id) { return (await owner(id)).platform; },
    async listDevices() { return (await Promise.all(backends.map(list))).flat(); },
    async info(id) { return (await owner(id)).info(id); },
    async screenshot(id) { return (await owner(id)).screenshot(id); },
    async dumpUi(id) { return (await owner(id)).dumpUi(id); },
    async snapshot(id) { return (await owner(id)).snapshot(id); },
    async tap(id, p) { return (await owner(id)).tap(id, p); },
    async longPress(id, p, ms) { return (await owner(id)).longPress(id, p, ms); },
    async swipe(id, a, b, ms, holdMs) { return (await owner(id)).swipe(id, a, b, ms, holdMs); },
    async text(id, t) { return (await owner(id)).text(id, t); },
    async keys(id, k) { return (await owner(id)).keys(id, k); },
    async button(id, name) { return (await owner(id)).button(id, name); },
    async act(id, p) { const b = await owner(id); if (!b.act) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 조작과 화면을 한 번에 줄 수 없음`); return b.act(id, p); },
    async capture(id, n) { const b = await owner(id); return b.capture ? b.capture(id, n) : undefined; },
    async keyboardShown(id) { const b = await owner(id); return b.keyboardShown ? b.keyboardShown(id) : undefined; },
    async foregroundApp(id) { const b = await owner(id); return b.foregroundApp ? b.foregroundApp(id) : undefined; },
    async systemUi(id) { const b = await owner(id); return b.systemUi ? b.systemUi(id) : undefined; },
    async screenState(id) { const b = await owner(id); return b.screenState ? b.screenState(id) : {}; },
    async stream(id, opts) { const b = await owner(id); if (!b.stream) throw new Error(`이 기기(${b.platform})는 실시간 화면이 없음`); return b.stream(id, opts); },
    async launchApp(id, a) { return (await owner(id)).launchApp(id, a); },
    async terminateApp(id, a) { return (await owner(id)).terminateApp(id, a); },
    async openUrl(id, u) { return (await owner(id)).openUrl(id, u); },
    async clearApp(id, a) { const b = await owner(id); if (!b.clearApp) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 데이터를 지울 수 없음`); return b.clearApp(id, a); },
    async setPermissions(id, a, p) { const b = await owner(id); if (!b.setPermissions) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 권한을 바꿀 수 없음`); return b.setPermissions(id, a, p); },
    async logs(id, a, ms) { const b = await owner(id); if (!b.logs) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 로그를 읽을 수 없음`); return b.logs(id, a, ms); },
  };
}
