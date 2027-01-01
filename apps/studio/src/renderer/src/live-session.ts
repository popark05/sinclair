// 실시간 화면을 이어 가는 일(live-stream 07): 재생기 하나는 한 번 끊기면 끝이라, 끊기면 다시 연다.
// 잘 나오다 끊기면 마지막 그림을 잠깐 그대로 두고 곧바로 다시 잇고, 그 안에 못 이으면 사진으로 바꾸고 사유를 알린 뒤 간격을 늘려 가며 다시 해 본다.
import type { StreamConfig } from '@sinclair/protocol';

/** 이만큼 이어졌으면 잘 나오던 것: 다음에는 곧바로 잇는다. 열자마자 끊기는 것은 쉬었다가 한다 */
const STEADY_MS = 5_000;
/** 다시 잇는 동안 마지막 그림을 두는 시간. 넘으면 사진으로 */
const HOLD_MS = 3_000;
/** 다시 잇기 전에 쉬는 시간. 마지막 값으로 계속한다(뽑았던 폰을 나중에 다시 꽂아도 이어지게) */
const WAITS_MS = [0, 1_000, 2_000, 5_000, 10_000, 30_000];

export interface LiveSessionOptions {
  /** 스트림 주소. 이을 때마다 다시 묻는다(작업 프로세스가 새로 뜨면 주소가 바뀐다) */
  open: () => Promise<string>;
  play: (url: string, on: { onConfig: (c: StreamConfig) => void; onError: (message: string) => void }) => { stop(): void };
  /** 끊기면 다시 잇는가 */
  reconnect: boolean;
  onLive: (c: StreamConfig) => void;
  /** 실시간 화면이 없다. retrying: 다시 잇는 중인가 */
  onLost: (message: string, retrying: boolean) => void;
}

export function keepLive(o: LiveSessionOptions): { stop(): void } {
  let stopped = false;
  let failures = 0;
  let wait: ReturnType<typeof setTimeout> | undefined;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let player: { stop(): void } | undefined;

  const attempt = (): void => {
    let over = false;
    let since: number | undefined;
    const fail = (message: string): void => {
      if (over || stopped) return;
      over = true;
      player?.stop(); // 디코더만 실패했으면 읽기가 아직 돈다
      player = undefined;
      if (!o.reconnect) { o.onLost(message, false); return; }
      const steady = since !== undefined && Date.now() - since >= STEADY_MS;
      failures = steady ? 0 : failures + 1;
      clearTimeout(hold);
      if (steady) hold = setTimeout(() => o.onLost(message, true), HOLD_MS);
      else o.onLost(message, true);
      wait = setTimeout(attempt, WAITS_MS[Math.min(failures, WAITS_MS.length - 1)]);
    };
    void o.open().then((url) => {
      if (stopped || over) return;
      const p = o.play(url, {
        onConfig: (c) => { if (over || stopped) return; since ??= Date.now(); clearTimeout(hold); o.onLive(c); },
        onError: fail,
      });
      if (over) p.stop(); else player = p;
    }).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
  };
  attempt();
  return { stop: () => { stopped = true; clearTimeout(wait); clearTimeout(hold); player?.stop(); player = undefined; } };
}
