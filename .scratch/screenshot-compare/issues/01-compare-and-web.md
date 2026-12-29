# 01: 비교 핵심과 웹

**What to build:** protocol `ObserveOptions.still`(계약 테스트 먼저), 러너 `expect(screen|locator).toHaveScreenshot`, 기준 그림 저장소, runner-agent `run --update-screenshots`, 웹 엔진의 멈춘 그림.

**Acceptance:** 샘플 웹 상점에서 색 하나를 바꾸면 실패하고, 그대로면 20번 이어서 통과(실제 Chromium).

**Blocked by:** 없음

**Status:** ready-for-human

스펙: specs/0006-screenshot-compare.md

## Comments

- 2026-12-29: 구현과 페이크 엔진 테스트 완료. 만든 환경에 브라우저가 없어 Acceptance 는 아직 돌리지 못했다 — Chrome 이 있는 컴퓨터에서 `npx vitest run --project browser apps/runner-agent/test/screenshot.browser.test.ts packages/engine-web`.
- 남은 일: 설치본 번들에 `pixelmatch` 의 ISC 고지를 넣기(지금 번들은 다른 의존성의 고지도 싣지 않는다).
