# 02: 그래프 화면과 화면별 최근 결과

**What to build:** `packages/ui` 의 `ScreenGraphView`(Console·Studio 공용), control-plane 의 그래프 저장과 화면별 최근 결과, `sinclair-agent graph-upload`, Console 의 목록·그래프 화면.

**Acceptance:** 같은 그래프를 열면 화면 수와 이동 수가 QA Factory 캔버스와 같고, 실패한 화면이 표시된다.

**Blocked by:** 01

**Status:** 구현, 가짜 앱과 jsdom 으로만 확인(2026-12-30)

스펙: specs/0009-graph-canvas.md

## 남은 것

- 실제 브라우저에서 눈으로 보기: 만든 컴퓨터에 브라우저가 없었다. 볼 것: 카드 그림의 비율, 선 글자의 겹침, 상세가 열릴 때 고른 카드가 보이는지, 터치로 끌기.
- 화면이 수백 개인 실제 앱의 그래프에서 끌기가 매끄러운지.
- Studio 의 화면 그래프 탭(같은 부품, 파일에서 읽기).
- 그래프 지우기: 올린 그래프는 쌓인다. 지금은 `--graphs-dir` 의 폴더를 지우면 목록에서 빠진다.
