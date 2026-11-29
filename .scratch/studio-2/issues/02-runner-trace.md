# 02: 러너 트레이스 기록

**What to build:** `RunOptions.trace?: { dir; mode: 'on' | 'on-failure' }`. 시도마다 `dir/<runId>/<attemptId>/trace.json`(버전, 테스트·시도·결과, 스텝 목록: kind·instruction·시간·cache·오류·화면 파일·대상 rect, act 의 턴: 툴·결과·화면 변화) + 스텝 뒤 화면 `NNN.png`·`NNN.tree.json`. on-failure 는 실패한 시도만 남긴다(다른 시도는 지운다). 형식 타입과 닫힌 검증기(`parseTrace`)는 러너가 내보낸다. 트리·턴은 PII·비밀값 가림을 거친다.

**Acceptance:** FakeEngine 으로 on·on-failure·가림·검증기 계약 테스트. 실기 한 번(스텝 수만큼 화면).

**Blocked by:** 없음(01 과 독립)

**Status:** done (2026-11-29) — 실기 확인 04 에서 함(스텝마다 실기 스크린샷·트리)

스펙: .scratch/studio-2/spec.md

## 결과

- `RunOptions.trace { dir, mode: on|on-failure }`. 스텝이 끝나면 그 뒤 화면(observe pixels)을 잡고, 다음 스텝의 게이트·시도 끝이 캡처를 기다린다(엔진 호출이 섞이지 않게). 실패 경로는 캡처를 기다린 뒤 실패 훅·아티팩트.
- 형식 `trace.ts`: `Trace`(schema 1, 시도·결과·errorCode·스텝), `TraceStep`(지시·시간·모델·오류·cache·screenshot/tree 파일·target rect·turns), `TraceTurn`(툴·ref·결과·사유·화면 변화·guard·retargeted — 입력 글자 없음), `parseTrace` 닫힌 검증(파일 이름은 폴더 안만). 트리·사유·변화는 PII·비밀값 가림.
- locator 스텝이 조작한 노드 rect 를 StepEvent.target 으로.
- 테스트 `trace.test.ts` 5개(on, on-failure, act 턴·입력 글자 없음, PII, parseTrace).
