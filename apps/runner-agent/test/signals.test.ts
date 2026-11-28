// 데몬의 종료 신호 정책: 첫 신호는 우아하게(진행 중 테스트까지 마치고 정리), 짧은 간격의 중복 전달은 무시, 그 뒤의 신호는 강제 종료.
// 실기기에서 `pkill -f` 가 런처와 데몬 둘에 보내고 런처가 하나를 더 전달해 데몬이 첫 신호 처리 직후 둘째 SIGTERM 으로 정리 없이 즉사했다(xcodebuild 러너가 아이폰에 남음).
import { describe, it, expect } from 'vitest';
import { createSignalPolicy } from '../src/signals.ts';

function setup(duplicateWindowMs?: number) {
  let t = 1_000;
  const calls: string[] = [];
  const onSignal = createSignalPolicy({
    graceful: (sig) => calls.push(`graceful:${sig}`),
    force: (sig) => calls.push(`force:${sig}`),
    now: () => t,
    ...(duplicateWindowMs === undefined ? {} : { duplicateWindowMs }),
  });
  return { onSignal, calls, advance: (ms: number) => { t += ms; } };
}

describe('createSignalPolicy', () => {
  it('첫 신호는 우아한 종료', () => {
    const { onSignal, calls } = setup();
    onSignal('SIGTERM');
    expect(calls).toEqual(['graceful:SIGTERM']);
  });

  it('창 안의 중복(런처 전달 + 직접 전송)은 무시한다 — 우아한 종료를 끊지 않는다', () => {
    const { onSignal, calls, advance } = setup();
    onSignal('SIGTERM');
    advance(50);
    onSignal('SIGTERM');
    advance(900);
    onSignal('SIGINT');
    expect(calls).toEqual(['graceful:SIGTERM']);
  });

  it('창이 지난 뒤의 신호는 강제 종료이고, 그 뒤로는 더 부르지 않는다(강제 종료 도중 또 오면 무시)', () => {
    const { onSignal, calls, advance } = setup();
    onSignal('SIGTERM');
    advance(1_500);
    onSignal('SIGINT');
    onSignal('SIGINT');
    expect(calls).toEqual(['graceful:SIGTERM', 'force:SIGINT']);
  });

  it('중복 창은 조절할 수 있다', () => {
    const { onSignal, calls, advance } = setup(100);
    onSignal('SIGTERM');
    advance(150);
    onSignal('SIGTERM');
    expect(calls).toEqual(['graceful:SIGTERM', 'force:SIGTERM']);
  });
});
