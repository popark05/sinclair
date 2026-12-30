// 백엔드들을 디스패처에 연결한다. 메서드 파라미터 검증은 여기서 한다.
import { APP_PERMISSIONS, APP_PERMISSION_STATES, DEVICE_BUTTONS, type ActTarget, type AppPermissions, type DeviceAct, type DeviceButton, type DeviceInfo, type Point, type ScreenshotResult } from '@sinclair/protocol';
import type { DeviceBackend } from './backend.ts';
import { RpcDispatcher, RpcError, RPC_ERRORS } from './rpc.ts';

export const SERVER_VERSION = '0.0.0';

/** inUse: 그 기기를 Run 이 쓰는 중인가(기기를 소유한 데몬이 안다). devices.list·device.info 에 실린다 */
export interface DeviceServerOptions { inUse?: (deviceId: string) => boolean }

export function createDeviceServer(backends: DeviceBackend[], opts: DeviceServerOptions = {}): RpcDispatcher {
  const d = new RpcDispatcher();

  const find = async (deviceId: string): Promise<DeviceBackend> => {
    let failure: { error: unknown } | undefined;
    for (const b of backends) {
      try { if ((await b.listDevices()).some((x) => x.id === deviceId)) return b; } catch (error) { failure ??= { error }; }
    }
    if (failure) throw failure.error; // 실패한 백엔드의 기기일 수 있다: '없음' 이 아니라 그 까닭을 알린다
    throw new RpcError(RPC_ERRORS.deviceNotFound, `기기를 찾을 수 없음: ${deviceId}`);
  };
  const str = (p: Record<string, unknown>, k: string): string => {
    const v = p[k];
    if (typeof v !== 'string' || v === '') throw new RpcError(RPC_ERRORS.invalidParams, `${k} 가 필요합니다`);
    return v;
  };
  const num = (p: Record<string, unknown>, k: string, dflt?: number): number => {
    const v = p[k];
    if (typeof v === 'number') return v;
    if (dflt !== undefined) return dflt;
    throw new RpcError(RPC_ERRORS.invalidParams, `${k} 가 필요합니다`);
  };
  // 좌표 키: 접두사가 없으면 x/y, 있으면 fromX/fromY 처럼 camelCase (durationMs 와 같은 규칙).
  const point = (p: Record<string, unknown>, prefix = ''): Point => ({ x: num(p, prefix ? `${prefix}X` : 'x'), y: num(p, prefix ? `${prefix}Y` : 'y') });

  const deviceAct = (v: unknown): DeviceAct => {
    const a = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    if (a['kind'] === 'back' || a['kind'] === 'wait') return { kind: a['kind'] };
    if (a['kind'] === 'swipe') return { kind: 'swipe', fromX: num(a, 'fromX'), fromY: num(a, 'fromY'), toX: num(a, 'toX'), toY: num(a, 'toY'), durationMs: num(a, 'durationMs', 300) };
    const e = (typeof a['expect'] === 'object' && a['expect'] !== null ? a['expect'] : {}) as Record<string, unknown>;
    const r = (typeof e['rect'] === 'object' && e['rect'] !== null ? e['rect'] : {}) as Record<string, unknown>;
    if (a['kind'] !== 'tap') throw new RpcError(RPC_ERRORS.invalidParams, 'act.kind 는 tap|swipe|back|wait 중 하나여야 합니다');
    const word = (k: 'name' | 'text' | 'testId'): Partial<ActTarget> => (typeof e[k] === 'string' ? { [k]: e[k] } : {});
    return { kind: 'tap', expect: { role: str(e, 'role'), ...word('name'), ...word('text'), ...word('testId'), rect: { x: num(r, 'x'), y: num(r, 'y'), width: num(r, 'width'), height: num(r, 'height') } } };
  };

  d.register('server.info', async () => ({ version: SERVER_VERSION, platforms: backends.map((b) => b.platform) }));
  const mark = (info: DeviceInfo): DeviceInfo => (opts.inUse?.(info.id) ? { ...info, inUse: true } : info);
  // 한 백엔드의 실패(예: EverMock 이 Android USB 를 놓지 않음)가 다른 플랫폼의 기기를 가리지 않게. 보일 기기가 없을 때만 까닭을 던진다
  d.register('devices.list', async () => {
    const lists = await Promise.allSettled(backends.map(async (b) => b.listDevices()));
    const devices = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
    const failed = lists.find((l) => l.status === 'rejected');
    if (!devices.length && failed) throw failed.reason;
    return devices.map(mark);
  });
  d.register('device.info', async (p) => mark(await (await find(str(p, 'deviceId'))).info(str(p, 'deviceId'))));
  d.register('device.screenshot', async (p) => {
    const id = str(p, 'deviceId');
    const result: ScreenshotResult = { format: 'png', base64: Buffer.from(await (await find(id)).screenshot(id)).toString('base64') };
    return result;
  });
  d.register('device.dump.ui', async (p) => { const id = str(p, 'deviceId'); return (await find(id)).dumpUi(id); });
  d.register('device.snapshot', async (p) => { const id = str(p, 'deviceId'); return (await find(id)).snapshot(id); });
  d.register('device.io.tap', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).tap(id, point(p)); return null; });
  d.register('device.io.longpress', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).longPress(id, point(p), num(p, 'durationMs', 800)); return null; });
  d.register('device.io.swipe', async (p) => {
    const id = str(p, 'deviceId');
    await (await find(id)).swipe(id, point(p, 'from'), point(p, 'to'), num(p, 'durationMs', 300), num(p, 'holdMs', 0));
    return null;
  });
  d.register('device.io.text', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).text(id, str(p, 'text')); return null; });
  d.register('device.io.keys', async (p) => {
    const id = str(p, 'deviceId');
    const keys = p['keys'];
    if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) throw new RpcError(RPC_ERRORS.invalidParams, 'keys 는 문자열 배열이어야 합니다');
    await (await find(id)).keys(id, keys as string[]);
    return null;
  });
  d.register('device.io.button', async (p) => {
    const id = str(p, 'deviceId');
    const button = str(p, 'button');
    if (!(DEVICE_BUTTONS as readonly string[]).includes(button)) throw new RpcError(RPC_ERRORS.invalidParams, `button 은 ${DEVICE_BUTTONS.join('|')} 중 하나여야 합니다`);
    await (await find(id)).button(id, button as DeviceButton);
    return null;
  });
  d.register('device.io.keyboard', async (p) => {
    const id = str(p, 'deviceId');
    const b = await find(id);
    const shown = b.keyboardShown ? await b.keyboardShown(id) : undefined;
    return { shown: shown ?? null };
  });
  d.register('device.io.act', async (p) => {
    const id = str(p, 'deviceId');
    const b = await find(id);
    if (!b.act) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 조작과 화면을 한 번에 줄 수 없음`);
    return b.act(id, { act: deviceAct(p['act']), changeMs: num(p, 'changeMs'), quietMs: num(p, 'quietMs'), totalMs: num(p, 'totalMs'), ...(p['capture'] === true ? { capture: true } : {}), ...(p['loose'] === true ? { loose: true } : {}) });
  });
  d.register('device.capture', async (p) => {
    const id = str(p, 'deviceId');
    const b = await find(id);
    const png = b.capture ? await b.capture(id, num(p, 'id')) : undefined;
    return png ? { format: 'png', base64: Buffer.from(png).toString('base64') } satisfies ScreenshotResult : null;
  });
  d.register('device.screen.system', async (p) => {
    const id = str(p, 'deviceId');
    const b = await find(id);
    return { system: (b.systemUi ? await b.systemUi(id) : undefined) ?? null };
  });
  d.register('device.apps.foreground', async (p) => {
    const id = str(p, 'deviceId');
    const b = await find(id);
    return { appId: (b.foregroundApp ? await b.foregroundApp(id) : undefined) ?? null };
  });
  d.register('device.apps.launch', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).launchApp(id, str(p, 'appId')); return null; });
  d.register('device.apps.terminate', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).terminateApp(id, str(p, 'appId')); return null; });
  d.register('device.apps.clear', async (p) => {
    const id = str(p, 'deviceId'), appId = str(p, 'appId');
    const b = await find(id);
    if (!b.clearApp) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 데이터를 지울 수 없음`);
    await b.clearApp(id, appId);
    return null;
  });
  d.register('device.apps.permissions', async (p) => {
    const id = str(p, 'deviceId'), appId = str(p, 'appId');
    const permissions = p['permissions'];
    if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) throw new RpcError(RPC_ERRORS.invalidParams, 'permissions 는 { 권한: 상태 } 여야 합니다');
    for (const [name, state] of Object.entries(permissions)) {
      if (!(APP_PERMISSIONS as readonly string[]).includes(name)) throw new RpcError(RPC_ERRORS.invalidParams, `모르는 권한 ${name}: ${APP_PERMISSIONS.join('|')} 중 하나여야 합니다`);
      if (!(APP_PERMISSION_STATES as readonly unknown[]).includes(state)) throw new RpcError(RPC_ERRORS.invalidParams, `${name} 의 상태는 ${APP_PERMISSION_STATES.join('|')} 중 하나여야 합니다`);
    }
    const b = await find(id);
    if (!b.setPermissions) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 권한을 바꿀 수 없음`);
    await b.setPermissions(id, appId, permissions as AppPermissions);
    return null;
  });
  // 실시간 화면(live-stream 02): HTTP 전송이 바이너리로 흘린다. 기기 RPC 줄(직렬화)을 쓰지 않는다 — 별도 adb 스트림
  d.openStream = async (id, streamOpts) => {
    const b = await find(id);
    if (!b.stream) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 실시간 화면이 없음`);
    return b.stream(id, streamOpts);
  };
  d.register('device.url', async (p) => { const id = str(p, 'deviceId'); await (await find(id)).openUrl(id, str(p, 'url')); return null; });
  d.register('device.logs', async (p) => {
    const id = str(p, 'deviceId');
    const appId = str(p, 'appId');
    const sinceMs = p['sinceMs'];
    if (typeof sinceMs !== 'number' || !Number.isFinite(sinceMs) || sinceMs < 0) throw new RpcError(RPC_ERRORS.invalidParams, 'sinceMs 는 0 이상의 숫자여야 합니다');
    const b = await find(id);
    if (!b.logs) throw new RpcError(RPC_ERRORS.methodNotFound, `이 기기(${b.platform})는 앱 로그를 읽을 수 없음`);
    return b.logs(id, appId, sinceMs);
  });

  return d;
}
