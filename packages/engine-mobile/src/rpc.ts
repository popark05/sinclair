// 디바이스 레이어 JSON-RPC 호출 추상화. 테스트는 디스패처를 직접, 운영은 HTTP(토큰)를 쓴다.
import type { DeviceRpcMethod, DeviceRpcParams, JsonRpcResponse } from '@sinclair/protocol';
import type { RpcDispatcher } from '@sinclair/device-layer';

export interface DeviceRpc {
  call<M extends keyof DeviceRpcParams & DeviceRpcMethod>(method: M, params: DeviceRpcParams[M]): Promise<unknown>;
}

/** 디바이스 레이어가 돌려준 JSON-RPC 오류(code 는 RPC_ERRORS 값). */
export class DeviceRpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'DeviceRpcError';
  }
}

/** 디바이스 레이어에 닿지 못함: 기한 초과·연결 실패. 답을 받지 못했으니 기기 문제로 다룬다(엔진이 device-unavailable 로 바꾼다) */
export class DeviceRpcTransportError extends Error {
  override name = 'DeviceRpcTransportError';
  /** 그 호출이 디바이스 레이어에 닿지 않은 것이 확실한가(연결이 거부됐거나 토큰이 안 맞음). 거짓이면 이미 했을 수도 있어, 입력을 다시 보내면 두 번 눌린다 */
  readonly neverSent: boolean;
  constructor(message: string, options: ErrorOptions & { neverSent?: boolean } = {}) {
    super(message, options);
    this.neverSent = options.neverSent ?? false;
  }
}

function unwrap(response: JsonRpcResponse): unknown {
  if (response.error) throw new DeviceRpcError(response.error.code, response.error.message, response.error.data);
  return response.result;
}

let nextId = 1;

export function rpcOverDispatcher(dispatcher: RpcDispatcher): DeviceRpc {
  return {
    async call(method, params) {
      return unwrap(await dispatcher.handle({ jsonrpc: '2.0', id: nextId++, method, params: params as Record<string, unknown> }));
    },
  };
}

/** HTTP 호출 상한. 가장 느린 호출(device.snapshot, 수 MB)도 수 초면 끝나고, 디바이스 레이어가 멈추면 영원히 기다리지 않게 한다 */
const HTTP_TIMEOUT_MS = 30_000;
/** 앱 실행·종료·URL 은 기기 준비(iOS 러너 기동 최대 120초)를 기다릴 수 있다. 그보다 길게 두어 디바이스 레이어의 구체적인 오류가 먼저 온다 */
const APP_TIMEOUT_MS = 130_000;
const APP_METHODS: ReadonlySet<string> = new Set<DeviceRpcMethod>(['device.apps.launch', 'device.apps.terminate', 'device.apps.clear', 'device.apps.permissions', 'device.url']);
/** 입력(device.io.*): iOS 러너의 기한(75초)보다 길게. 먼저 포기하면 실패라고 해 놓은 입력이 뒤늦게 일어난다 */
const IO_TIMEOUT_MS = 90_000;
export const httpTimeoutMs = (method: DeviceRpcMethod): number => (APP_METHODS.has(method) ? APP_TIMEOUT_MS : method.startsWith('device.io.') ? IO_TIMEOUT_MS : HTTP_TIMEOUT_MS);

export function rpcOverHttp(options: { port: number; token: string; host?: string; /** 메서드별 상한(테스트용). 기본 httpTimeoutMs */ timeoutMs?: (method: DeviceRpcMethod) => number }): DeviceRpc {
  const url = `http://${options.host ?? '127.0.0.1'}:${options.port}/rpc`;
  return {
    async call(method, params) {
      const limit = (options.timeoutMs ?? httpTimeoutMs)(method);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${options.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
          signal: AbortSignal.timeout(limit),
        });
        // 토큰·경로에서 거절되면 그 포트에 있는 것은 우리가 아는 디바이스 레이어가 아니다(다시 켜져 토큰이 바뀌었거나 다른 프로그램이 그 포트를 쓴다)
        if (res.status === 401 || res.status === 404) throw new DeviceRpcTransportError(`디바이스 레이어에 연결하지 못함(${method}): HTTP ${res.status}`, { neverSent: true });
        if (!res.ok) throw new DeviceRpcError(-32603, `디바이스 레이어 HTTP ${res.status}`);
        return unwrap((await res.json()) as JsonRpcResponse);
      } catch (err) {
        if (err instanceof DeviceRpcError || err instanceof DeviceRpcTransportError) throw err;
        const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : '';
        const neverSent = err instanceof Error && (err.cause as NodeJS.ErrnoException | undefined)?.code === 'ECONNREFUSED';
        throw new DeviceRpcTransportError(err instanceof Error && err.name === 'TimeoutError' ? `디바이스 레이어가 ${limit}ms 안에 답하지 않음(${method})` : `디바이스 레이어에 연결하지 못함(${method})${cause}`, { cause: err, neverSent });
      }
    },
  };
}
