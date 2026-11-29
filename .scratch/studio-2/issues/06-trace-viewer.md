# 06: Trace Viewer

**What to build:** 트레이스 탭: 마지막 실행의 시도(시도 고르기) 또는 트레이스 폴더 열기. 타임라인(스텝·시간·재생/이어받음 표지·실패) → 스텝을 고르면 그 뒤 스크린샷(대상 rect 하이라이트)·트리(Inspector 읽기 전용)·act 턴. 형식은 02 의 `parseTrace` 로 검증(깨진 폴더는 사유).

**Acceptance:** 컴포넌트 테스트(02 의 샘플 트레이스), verify-studio 에서 실행 뒤 트레이스 탭.

**Blocked by:** 02, 04

**Status:** done (2026-11-29)

스펙: .scratch/studio-2/spec.md

## 결과

- 작업 프로세스 `trace-reader.ts`: 실행 폴더(시도 폴더들) 또는 시도 폴더 하나를 parseTrace 로 검증해 시도 목록(시작 순)·깨진 시도 사유, 스크린샷(base64)·트리는 손잡이로 하나씩(시도 폴더 안 파일 이름만).
- IPC: `trace-load`(렌더러는 runId 만 — traceRoot 는 메인, 임의 폴더는 메인의 폴더 고르기 대화상자 `trace-open-dir` 로만), `trace-file`.
- 화면: '트레이스' 탭 — 폴더 열기, 시도 고르기(실패한 시도 먼저), 타임라인(✓/✗·번호·종류·지시·재생/이어받음·시간) → 스텝을 고르면 그 뒤 화면 + 조작한 노드 테두리(기기 픽셀 rect → 그림 비율) + 오류 + act 턴. 그 스텝의 트리를 Inspector 로(트레이스 탭에서만, 기기 패널은 라이브). 실행 결과의 [트레이스 보기].
- 실기(SM-N981N, Playwright): D1 실행 → [트레이스 보기] → 4번 스텝(사과 담기) 화면에 누른 버튼 테두리, Inspector 에 그 스텝 트리(장바구니 (1)).
- 테스트: trace-reader 3, trace-viewer 4, studio-ipc +1, test-run-panel(트레이스 보기).
