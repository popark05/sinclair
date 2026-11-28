// 데몬의 종료 신호 정책. 첫 신호는 우아한 종료(진행 중 테스트까지 마치고 정리), 짧은 간격의 중복은 무시, 그 뒤의 신호는 강제 종료.
// `process.once` 로 받으면 둘째 SIGTERM 이 기본 동작(즉사)이라 정리가 건너뛰어졌다: `pkill -f` 가 런처와 데몬 둘에 보내고 런처가 하나를 더 전달하면 데몬이 첫 신호 직후 죽어
// iOS 러너(xcodebuild)가 아이폰에 남았다(실기기, 2026-11-28). 같은 순간의 중복 전달은 사람이 두 번 누른 것이 아니다.

export interface SignalPolicyOptions {
  /** 첫 신호: 우아한 종료를 시작한다 */
  graceful(signal: string): void;
  /** 창이 지난 뒤의 신호(정리가 끝나지 않는다고 보고 사람이 다시 보냄): 강제 종료. 한 번만 부른다 */
  force(signal: string): void;
  /** 첫 신호 뒤 이 시간 안의 신호는 중복 전달로 보고 무시(기본 1000ms) */
  duplicateWindowMs?: number;
  now?: () => number;
}

export function createSignalPolicy(opts: SignalPolicyOptions): (signal: string) => void {
  const windowMs = opts.duplicateWindowMs ?? 1_000;
  const now = opts.now ?? Date.now;
  let firstAt: number | undefined;
  let forced = false;
  return (signal) => {
    if (firstAt === undefined) { firstAt = now(); opts.graceful(signal); return; }
    if (forced || now() - firstAt < windowMs) return;
    forced = true;
    opts.force(signal);
  };
}
