# 01: 형식을 protocol 로, 러너가 트레이스를 아티팩트로 신고

**What to build:** `packages/protocol/src/trace.ts`(Trace·parseTrace 등, runner 는 다시 내보냄). 러너는 트레이스를 남기는 시도(on 또는 on-failure 의 failed·blocked)의 attempt.finished 에 kind `trace` 아티팩트 `<attemptId>.trace.json`·각 스텝 png·tree 를 신고한다. 통과해 버린 트레이스는 신고하지 않는다.

**Acceptance:** FakeEngine: on-failure 실패 시도의 신고 키 = 실제로 쓴 파일, 통과 시도는 신고 없음, trace 옵션 없으면 지금과 같음. protocol 계약 테스트에 parseTrace.

**Blocked by:** 없음

**Status:** done (2026-11-29)

**결과:** `packages/protocol/src/trace.ts`(러너는 다시 내보냄)·계약 테스트 `trace.contract.test.ts`, `traceArtifactKey`·`traceFileOfKey`. 러너가 남길 트레이스의 파일을 attempt.finished 에 kind trace 로 신고(신고 = 실제 파일, 버린 시도는 없음).
