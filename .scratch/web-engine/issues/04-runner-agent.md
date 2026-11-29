# 04: runner-agent·Fleet·Console

**What to build:** --engine web(run·explore·daemon), --app 시작 URL, --web-slots, Fleet 에 브라우저 슬롯 보고, 데몬이 Android 기기와 브라우저를 한 Cycle 에서 함께, Console 플랫폼 표시.

**Acceptance:** 가짜 대신 실제 Chromium 으로 run·daemon 테스트, Android + web 혼합 Cycle(실기)이 매트릭스 두 열.

**Blocked by:** 03

**Status:** done (2026-11-29)

**결과:** `--engine web`(run·explore·daemon), `--web-slots`(web 기본 2), `--web-app`. 슬롯 id `<agentId>:web-chromium-<n>`(lease 가 id 로 가르므로 Fleet 에서 유일). 웹 슬롯 run 은 데몬이 준비하지 않고 워커가 브라우저를 직접 띄운다. engine-web 은 지연 import, 번들에서 playwright-core external + 배포본 node_modules 에 동봉(06 의 설치본 실행 확인은 남음). 이름 있는 웹 노드에 `text`(getByText 가 제목·버튼 글자를 찾게). Console 플릿은 슬롯을 '브라우저 N'·Web 으로. 테스트 `apps/runner-agent/test/web.browser.test.ts`(실제 Chrome: run·daemon·혼합·워커 모드). 실기 혼합 Cycle(SM-N981N 설정 앱 + Chrome 슬롯) 매트릭스 두 열 passed, verified — `.scratch/web-engine/04-mixed-cycle-live.json`.

스펙: specs/0004-web-engine.md
