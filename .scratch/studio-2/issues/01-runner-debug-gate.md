# 01: 러너 디버그 게이트 — 스텝 앞·실패 직후에 멈춤

**What to build:** `RunOptions.debug?: { beforeStep?(s): Promise<void>; onFailure?(s): Promise<void> }`. 러너가 모든 스텝(locator 액션·expect·agent 동사·app.*) 앞에서 `beforeStep({ testId, attemptNo, stepIndex, kind, instruction })` 을, 스텝이 실패한 직후(시도를 끝내기 전, 재시도·아티팩트 전)에 `onFailure({ …, error })` 를 기다린다. 훅이 `DebugStop` 을 던지면 그 시도는 skipped(errorCode `stopped`), 남은 테스트도 skipped, run 은 cancelled. debug 가 없으면 지금과 같다.

**Acceptance:** FakeEngine 으로 — 스텝 앞에서 기다리는 동안 엔진에 아무 호출이 없음, 실패 훅이 실패 스텝 직후·attempt.finished 전에 불림, DebugStop 의 결과·이벤트, debug 없을 때 이벤트가 바뀌지 않음.

**Blocked by:** 없음

**Status:** ready-for-agent

스펙: .scratch/studio-2/spec.md
