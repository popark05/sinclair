# 01: protocol: Finding·finding.recorded·explore.finished·run.started.kind

**What to build:** `Finding`(kind·severity·summary·expected·steps·screen·artifacts) 와 이벤트 두 개를 RunEvent 에 더하고 `parseRunEvent` 닫힌 검증, `run.started.kind`(tests|explore). 계약 테스트 먼저.

**Blocked by:** 없음

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현: `Finding`·`FindingRecorded`·`ExploreFinished`·`RunStarted.kind`(events.ts), 상수 `RUN_KINDS`·`FINDING_KINDS`·`FINDING_SEVERITIES`·`FINDING_LIMITS`·`EXPLORE_END_REASONS`·`EXPLORE_ASSESSMENT_MAX`, `parseRunEvent` 닫힌 규칙(발견은 닫힌 객체, 요약 200·기대 300·단계 30개×300자·화면 300, 평가 1000자, 빈 평가 허용). 계약 테스트 먼저(통과 6·거부 13), 이벤트 이름 계약을 `finding|explore` 로 넓힘. Ingest 가 탐색 이벤트를 받아도 Cycle·Run 뷰가 깨지지 않음을 control-plane 테스트로 고정(투영은 04). `AttemptArtifact` 타입을 이름 붙여 attempt·발견이 같이 쓴다.
