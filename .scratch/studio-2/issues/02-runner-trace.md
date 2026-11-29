# 02: 러너 트레이스 기록

**What to build:** `RunOptions.trace?: { dir; mode: 'on' | 'on-failure' }`. 시도마다 `dir/<runId>/<attemptId>/trace.json`(버전, 테스트·시도·결과, 스텝 목록: kind·instruction·시간·cache·오류·화면 파일·대상 rect, act 의 턴: 툴·결과·화면 변화) + 스텝 뒤 화면 `NNN.png`·`NNN.tree.json`. on-failure 는 실패한 시도만 남긴다(다른 시도는 지운다). 형식 타입과 닫힌 검증기(`parseTrace`)는 러너가 내보낸다. 트리·턴은 PII·비밀값 가림을 거친다.

**Acceptance:** FakeEngine 으로 on·on-failure·가림·검증기 계약 테스트. 실기 한 번(스텝 수만큼 화면).

**Blocked by:** 없음(01 과 독립)

**Status:** ready-for-agent

스펙: .scratch/studio-2/spec.md
