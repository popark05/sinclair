// 시도 하나에만 유효한 엔진: 테스트 기한이 지나면 문을 닫아, 멈추지 못한 옛 테스트 코드가 다음 테스트의 화면을 건드리지 못하게 한다.
import type { Engine } from '@sinclair/protocol';

export interface AttemptEngine {
  engine: Engine;
  /** 이 뒤의 호출은 기기로 가지 않고 끝나지도 않는다(거부하면 오류를 삼키며 도는 테스트 코드가 쉬지 않고 돈다) */
  close(): void;
  /** 이미 기기로 간 호출이 모두 끝날 때까지 기다린다(상한 ms). 상한을 넘기면 false */
  idle(limitMs: number): Promise<boolean>;
}

export function attemptEngine(target: Engine): AttemptEngine {
  let closed = false;
  const inFlight = new Set<Promise<unknown>>();
  // Proxy 의 대상은 빈 객체다: 원본을 대상으로 하면 재정의할 수 없는 속성(session 등)을 감싸 돌려줄 때 Proxy 불변식에 걸린다
  const guard = <T extends object>(obj: T): T => new Proxy({} as T, {
    has: (_, prop) => Reflect.has(obj, prop),
    get(_, prop) {
      const v: unknown = Reflect.get(obj, prop, obj);
      if (typeof v === 'function') {
        return (...args: unknown[]): unknown => {
          if (closed) return new Promise(() => {});
          const r: unknown = Reflect.apply(v, obj, args);
          if (!(r instanceof Promise)) return r;
          const done = r.then(() => undefined, () => undefined).finally(() => inFlight.delete(done));
          inFlight.add(done);
          return r;
        };
      }
      return (prop === 'session' || prop === 'keyboard') && typeof v === 'object' && v !== null ? guard(v) : v;
    },
  });
  return {
    engine: guard(target),
    close: () => { closed = true; },
    async idle(limitMs) {
      if (inFlight.size === 0) return true;
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<false>((r) => { timer = setTimeout(() => r(false), limitMs); });
      try { return await Promise.race([Promise.all(inFlight).then(() => true as const), limit]); } finally { clearTimeout(timer); }
    },
  };
}

/** 러너의 정리(화면 저장·앱 재시작) 하나를 기한 안에서 돌린다. 기한이 지나면 엔진을 닫아 늦게 풀린 정리가 다음 테스트의 기기를 건드리지 못하게 하고 던진다 */
export async function withinDeadline<T>(target: Engine, limitMs: number, run: (engine: Engine) => Promise<T>): Promise<T> {
  const guard = attemptEngine(target);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { guard.close(); reject(new Error(`${limitMs}ms 안에 끝나지 않음`)); }, limitMs); });
  try { return await Promise.race([run(guard.engine), late]); } finally { clearTimeout(timer); }
}
