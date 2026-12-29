# 01: 비교 핵심과 웹

**What to build:** protocol `ObserveOptions.still`(계약 테스트 먼저), 러너 `expect(screen|locator).toHaveScreenshot`, 기준 그림 저장소, runner-agent `run --update-screenshots`, 웹 엔진의 멈춘 그림.

**Acceptance:** 샘플 웹 상점에서 색 하나를 바꾸면 실패하고, 그대로면 20번 이어서 통과(실제 Chromium).

**Blocked by:** 없음

**Status:** done (2026-12-29)

스펙: specs/0006-screenshot-compare.md

## Comments

- 2026-12-29: 구현. GitHub Actions(ubuntu-24.04, Chrome 158)에서 Acceptance 확인: 샘플 상점의 두 그림(화면·요소)이 20번 이어서 통과, 버튼 바탕색을 바꾸면 20번 모두 실패. 움직이는 표시·입력 커서·비밀번호 칸이 있는 화면은 5번 통과.
- 같은 환경에서 `apps/studio/test/web-device.browser.test.ts` 의 실시간 화면 테스트는 기한(30초)을 넘긴다. 이 변경 전의 main(205d7a0)에서도 같다 — 원인은 보지 않았다.
- 남은 일: 설치본 번들에 `pixelmatch` 의 ISC 고지를 넣기(지금 번들은 다른 의존성의 고지도 싣지 않는다).
