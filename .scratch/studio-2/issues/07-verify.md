# 07: verify-studio 갱신

**What to build:** `verify-studio` 스킬에 테스트 탭 경로 추가: 파일 열기·고쳐 저장 → 실행 → 실패에서 멈춤(Inspector) → 계속 → 트레이스 탭에서 실패 스텝 화면. fake·실기(Android) 모두.

**Blocked by:** 03~06

**Status:** done (2026-11-29)

스펙: .scratch/studio-2/spec.md

## 결과

- verify-studio 에 테스트 탭 경로 검사 4개: Monaco 열기·고쳐 ⌘S, 실행 → 실패에서 멈춤(사유·Inspector 트리), 계속 → 통과 1·실패 1, 트레이스 보기(실패한 시도 먼저·스텝 화면). fake 29/29, 실기 SM-N981N 27/27.
- 드러난 제품 결함: 테스트 탭 목록을 시작 때만 읽음 → 탭이 보일 때마다 다시(테스트 먼저). 스크립트 함정은 SKILL 검증 이력에.
