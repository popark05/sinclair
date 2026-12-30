# 08: 휴대폰 흉내

**What to build:** engine-web 의 `mobile`·`viewport`·`scale`·`userAgent`, 노드의 `--web-view`.

**Acceptance:** 엔진 계약 스위트가 휴대폰 모습에서도 통과하고, 페이지가 터치·휴대폰 배치를 본다(실제 Chrome).

**Blocked by:** 없음

**Status:** 구현, 좌표 계산만 확인(2026-12-30). 실제 Chrome 에서는 아직 돌리지 않았다: `mobile.browser.test.ts` 와 계약 스위트가 GitHub Actions 에서 돈다

스펙: specs/0004-web-engine.md
