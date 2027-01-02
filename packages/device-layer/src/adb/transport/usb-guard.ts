/**
 * USB 호출 하나가 돌아오지 않아도 나머지가 멈추지 않게 한다.
 *
 * 네이티브 USB 호출은 취소할 수 없고, 돌아오지 않는 일이 있다(맥, 2027-01-02). 그래서 셋을 지킨다:
 * 1. 부른 스레드를 막는 동기 호출은 쓰지 않는다(usb-inspect.ts). 막힌 스레드에서는 기한도 신호도 돌지 않는다
 * 2. 비동기 호출마다 기한을 두고, 넘으면 그 폰의 실패로 끝내며 어느 호출인지 적는다
 * 3. 걸린 호출은 네이티브 스레드 하나를 계속 붙잡으므로 같은 기기를 거듭 건드리지 않는다. 다시 꽂으면 새 handle 이라 처음부터 다시 한다
 */
import { AdbUsbStuckException } from '../errors.ts';

/** 한 기기에서 걸린 채 남은 호출이 이만큼이면 다시 꽂을 때까지 건드리지 않는다 */
const MAX_STUCK = 3;
/** 걸린 뒤 이만큼 지나야 다시 해 본다 */
const RETRY_AFTER_MS = 30_000;
/** 정상이면 수십 ms 안에 끝나는 호출들이다 */
const CALL_TIMEOUT_MS = 3_000;

interface Stuck { /** 아직 돌아오지 않은 호출 */ calls: Set<string>; retryAt: number }
const stuck = new Map<string, Stuck>();

/** 기한을 넘기고 아직 돌아오지 않은 USB 호출들. 남아 있으면 프로세스가 저절로 끝나지 않는다 */
export function stuckUsbCalls(): string[] {
  return [...stuck.values()].flatMap((s) => [...s.calls]);
}

export interface UsbCallOptions {
  timeoutMs?: number;
  /** 놓는 호출: 앞서 걸린 것이 있어도 해 본다 */
  always?: boolean;
  /** 기한을 넘긴 뒤에야 성공했다: 기다리는 사람이 없으므로 얻은 것(연 기기, 점유한 인터페이스)을 놓는다 */
  onLate?: () => Promise<unknown>;
}

/** 부르는 기기. 기기를 가리지 않는 호출은 'list' */
export type UsbTarget = { readonly handle?: string; readonly vendorId: number; readonly productId: number } | 'list';

/** 기록에 적을 기기. 시리얼은 적지 않는다 */
export const usbLabel = (target: UsbTarget): string => (target === 'list' ? 'USB 전체' : `${hex4(target.vendorId)}:${hex4(target.productId)}`);
const hex4 = (value: number): string => value.toString(16).padStart(4, '0');

/** 네이티브 호출 하나를 기한 안에서 기다린다 */
export async function usbCall<T>(target: UsbTarget, name: string, start: () => Promise<T>, opts: UsbCallOptions = {}): Promise<T> {
  const label = usbLabel(target);
  const key = target === 'list' ? target : target.handle ?? label;
  const before = stuck.get(key);
  if (before && !opts.always && (before.calls.size >= MAX_STUCK || Date.now() < before.retryAt)) {
    throw new AdbUsbStuckException(`앞서 걸린 USB 호출이 아직 돌아오지 않았습니다(${label}: ${[...before.calls].join(', ')}). ${REPLUG}`);
  }
  const limit = opts.timeoutMs ?? CALL_TIMEOUT_MS;
  const started = Date.now();
  const work = start();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const entry = stuck.get(key) ?? { calls: new Set<string>(), retryAt: 0 };
      const call = `${name}, ${new Date(started).toISOString()}`;
      entry.calls.add(call);
      entry.retryAt = Date.now() + RETRY_AFTER_MS;
      stuck.set(key, entry);
      // 기록은 늘 남긴다: 조용하면 폰이 왜 안 보이는지 알 길이 없다
      console.error(`USB 호출이 ${limit}ms 안에 돌아오지 않음: ${name} (${label}). ${target === 'list' ? '이번 목록은 실패로 두고' : '이 기기만 빼고'} 계속합니다.`);
      void work.then(() => opts.onLate?.()).catch(() => undefined).then(() => {
        entry.calls.delete(call);
        if (entry.calls.size === 0) stuck.delete(key);
        console.error(`늦게 돌아온 USB 호출: ${name} (${label}), ${Date.now() - started}ms`);
      });
      reject(new AdbUsbStuckException(`USB 호출 ${name} 이(가) ${limit}ms 안에 돌아오지 않았습니다(${label}). ${REPLUG}`));
    }, limit);
  });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

const REPLUG = '케이블을 뽑았다가 다시 꽂아 보세요.';
