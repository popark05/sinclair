# 02: 탐색을 옮기기

**What to build:** `packages/explorer`(화면 구분, 다음 조작 고르기, 그래프 쓰기), `sinclair-agent graph-explore`, engine-web 의 휴대폰 흉내(`--web-view mobile`).

**Acceptance:** 같은 기기·앱·조작 수에서 QA Factory 보다 적지 않은 화면을 찾고, 그 그래프로 만든 테스트가 같은 빌드에서 통과(Android·iPhone 실기). 샘플 웹 상점을 데스크톱·휴대폰 크기로 끝까지 돈다(실제 Chrome).

**Blocked by:** 01

**Status:** 구현, 가짜 앱에서만 확인(2026-12-30). 실제 기기와 실제 Chrome 확인이 남았다

스펙: specs/0008-graph-explore.md, specs/0004-web-engine.md

## 남은 확인

1. **실제 Chrome**: `pnpm exec vitest run --project browser packages/engine-web apps/runner-agent/test/explore-web.browser.test.ts`. 휴대폰 흉내의 터치·좌표·긴 문서 그림, 샘플 상점 3화면을 두 크기로 끝까지. 브랜치를 올리면 GitHub Actions 가 돈다.
2. **Android 실기**: 공개 앱 하나(예: Now in Android)를 QA Factory 와 `graph-explore` 로 같은 조작 수(60번)만큼 돌려 화면 수를 견준다. 볼 것: 알림 권한 창을 허용하는가, 화면 키보드가 버튼을 가린 채 두지 않는가, 불러오는 중인 화면을 기록하지 않는가, 스크린샷이 그 화면의 것인가.
3. **iPhone 실기**: 같은 방법. 볼 것: 가장자리 밀기 뒤로가 듣지 않는 화면에서 되돌아오는가, 화면 키보드가 화면의 버튼으로 세어지지 않는가, 권한 알림창에서 멈추고 이유를 말하는가.
4. 2·3 의 그래프로 `graph-tests` → `run`: 같은 빌드에서 모두 통과하는가.
5. `--chooser model` 을 실제 모델로 한 번(비용이 든다): 규칙보다 화면을 더 찾는가.

## 정할 것

- iOS 권한 알림창: 지금은 멈춘다. QA Factory 는 스스로 허용했다. 앱 설정에 "이 문구의 이 버튼은 눌러도 된다" 를 적게 할지.
- Android 액티비티 이름을 엔진 계약에 넣을지: 조작 대상과 제목이 같은 두 화면을 가르는 데만 쓰인다.

## Comments

- 2026-12-30: 구현. 예시 상점에서 모든 조작 수에서 QA Factory 와 같은 수의 화면(끝까지 10화면), 시험용 작은 앱 8화면. 탐색 → 화면별 테스트 10개 → 가짜 엔진에서 모두 통과.
