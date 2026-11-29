# 03: Console 트레이스 화면

**What to build:** 케이스 상세 시도에 '트레이스' 링크, `/console/runs/:runId/attempts/:attemptId/trace` — 타임라인·스텝 뒤 화면(대상 자리)·act 턴·트리. trace.json 은 protocol parseTrace 로 검증, 형식이 틀리면 사유.

**Acceptance:** 컴포넌트 테스트(가짜 API): 링크, 타임라인, 스텝 고르기, 대상 표시, 턴, 깨진 trace.json 사유.

**Blocked by:** 01

**Status:** done (2026-11-29)

**결과:** 경로 `/console/runs/:runId/attempts/:attemptId/trace`(`traceHref`), API `artifactJson`, 케이스 상세 시도에 "트레이스 보기"(트레이스 파일은 아티팩트 목록에서 뺌), `TraceView`: 타임라인(실패 스텝 먼저)·스텝 뒤 화면과 조작한 노드 자리·act 턴 표·화면 트리(펼치면 불러옴), 깨진 trace.json 은 사유. 테스트 `trace-view.test.tsx` 5.
