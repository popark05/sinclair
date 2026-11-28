# 07: Console: 탐색 칸·발견 상세

**What to build:** Cycle 화면의 탐색 칸(목표·기기·issue/warning 수·평가), 발견 상세(단계·기대·스크린샷). verify-console 갱신.

**Blocked by:** 04

**Status:** done (2026-11-28)

스펙: specs/0003-explore-and-bug-bash.md

## 결과

- control-plane: Cycle 뷰 `explores[]` 행에 `assessment`(Console 탐색 칸의 평가).
- Console: Cycle 화면 "탐색" 칸(목표 → 상세 링크·타깃·기기 끝 4자리·상태·끝·issue(있으면 강조)·warning·평가), Run 행에 `(탐색)` 표지. 탐색 상세 `/console/cycles/:c/explores/:run`(머리: 목표·끝·issue/warning 수·기기, 평가·토큰 사용량, 발견은 issue 먼저·심각도 순 — 종류·심각도·요약·기대·재현 단계 순서 목록·화면·스크린샷·트리 링크; 끝나지 않은 동안 5초마다 새로 고침). `/console/runs/:id` 는 탐색 Run 이면 탐색 상세로. 상세 위에 "발견은 의심 — 확정은 재현 테스트(@bugbash) 실패" 안내.
- 테스트: `apps/console/test/explore-view.test.tsx` 8개, control-plane explores 행 assessment.
- verify-console 10/10(탐색 칸·탐색 상세·발견 근거 업로드, 원시 시리얼 없음). 증거 `.scratch/console/evidence/verify-console-latest.json`.
- 관찰: 가짜 엔진 스크린샷은 그림으로 풀리지 않아 숨겨지고 키만 보인다(케이스 상세와 같음). 실제 그림은 09 실기 종단에서 본다.
