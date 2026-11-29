// 이벤트 시각(run 하나 안에서 늘 증가): control-plane 은 시도·스텝을 시각순으로 맞춘다(도착 순서에 기대지 않는다).
// 같은 밀리초에 난 이벤트는 순서를 잃으므로 앞 이벤트보다 1ms 이상 뒤로 민다 — 빠른 엔진(FakeEngine)에서 시도 순서가 무작위 id 로 갈리던 것.
export function monotonicClock(now: () => number = Date.now): () => string {
  let last = 0;
  return () => { last = Math.max(now(), last + 1); return new Date(last).toISOString(); };
}
