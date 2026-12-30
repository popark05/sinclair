# 01: 그래프 형식과 화면별 테스트

**What to build:** protocol `ScreenGraph`(계약 테스트 먼저), `packages/screen-graph`(옛 QA Factory 그래프 읽기, 화면별 테스트 만들기), `sinclair-agent graph-tests`. runner-agent 의 명령을 표로 바꿔 명령을 더할 때 파일 하나와 한 줄만 바뀌게 한다.

**Acceptance:** 실제 앱의 그래프로 만든 테스트가 같은 빌드에서 모두 통과하고, 바뀐 빌드에서는 바뀐 화면만 실패(실기).

**Blocked by:** 없음

**Status:** 구현, 가짜 앱에서만 확인(2026-12-30). 실제 앱 확인이 남았다

스펙: specs/0007-screen-graph.md

## 가짜 앱 확인

`packages/screen-graph/test/fixtures/shop-app.json` 은 지어낸 상점 앱(12화면: 첫 실행의 관심사 고르기, 탭 셋, 상품 상세 셋, 검색, 설정)이다. 이 앱을 QA Factory 의 탐색기로 52번 조작해 얻은 기록이 `shop-graph.qa-factory.json`(10화면, 상품 상세 셋은 하나로 묶였다). FakeEngine 이 같은 앱을 흉내 내고 만든 테스트를 러너로 돌린다.

## 실제 앱 확인에 필요한 것

1. 탐색 결과 폴더(`graph.json`)가 있는 노드에서 `sinclair-agent graph-tests --graph <폴더> --out <새 폴더>`. 알림 권한 창이 뜨는 앱은 `--allow notifications`.
2. 같은 빌드에서 `sinclair-agent run … <새 폴더>`: 모두 통과해야 한다.
3. 화면 하나의 문구를 바꾼 빌드를 설치하고 다시: 그 화면만(그리고 그 버튼으로만 갈 수 있던 화면) 실패해야 한다.

## Comments

- 2026-12-30: 구현. 가짜 앱에서 같은 빌드 10/10 통과. 문구 하나를 바꾸면 그 화면만, 메뉴 하나를 없애면 그 화면과 그 메뉴로만 가는 화면이 실패. 목록의 상품·가격이 달라진 것은 실패가 아님.
- 목록 카드의 상품 이름을 화면의 버튼으로 보고 확인하던 것을, 카드 안에 숫자가 든 글자(가격)가 있거나 id 에 번호가 있으면 내용으로 보도록 고쳤다. 둘 다 없는 카드는 아직 버튼으로 본다.
