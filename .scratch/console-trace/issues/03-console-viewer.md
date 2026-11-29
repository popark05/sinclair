# 03: Console 트레이스 화면

**What to build:** 케이스 상세 시도에 '트레이스' 링크, `/console/runs/:runId/attempts/:attemptId/trace` — 타임라인·스텝 뒤 화면(대상 자리)·act 턴·트리. trace.json 은 protocol parseTrace 로 검증, 형식이 틀리면 사유.

**Acceptance:** 컴포넌트 테스트(가짜 API): 링크, 타임라인, 스텝 고르기, 대상 표시, 턴, 깨진 trace.json 사유.

**Blocked by:** 01

**Status:** ready-for-agent
