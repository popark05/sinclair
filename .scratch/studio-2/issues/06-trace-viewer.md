# 06: Trace Viewer

**What to build:** 트레이스 탭: 마지막 실행의 시도(시도 고르기) 또는 트레이스 폴더 열기. 타임라인(스텝·시간·재생/이어받음 표지·실패) → 스텝을 고르면 그 뒤 스크린샷(대상 rect 하이라이트)·트리(Inspector 읽기 전용)·act 턴. 형식은 02 의 `parseTrace` 로 검증(깨진 폴더는 사유).

**Acceptance:** 컴포넌트 테스트(02 의 샘플 트레이스), verify-studio 에서 실행 뒤 트레이스 탭.

**Blocked by:** 02, 04

**Status:** ready-for-agent

스펙: .scratch/studio-2/spec.md
