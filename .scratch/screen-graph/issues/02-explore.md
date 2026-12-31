# 02: 탐색을 옮기기

**What to build:** `packages/explorer`(화면 구분, 다음 조작 고르기, 그래프 쓰기), `sinclair-agent graph-explore`, engine-web 의 휴대폰 흉내(`--web-view mobile`).

**Acceptance:** 같은 기기·앱·조작 수에서 QA Factory 보다 적지 않은 화면을 찾고, 그 그래프로 만든 테스트가 같은 빌드에서 통과(Android·iPhone 실기). 샘플 웹 상점을 데스크톱·휴대폰 크기로 끝까지 돈다(실제 Chrome).

**Blocked by:** 01

**Status:** 구현. 가짜 앱과 실제 Chrome(샘플 웹 상점)에서 확인(2026-12-30). 실제 기기 확인이 남았다

스펙: specs/0008-graph-explore.md, specs/0004-web-engine.md

## 남은 확인

1. **실제 Chrome**: 했다. 브랜치를 올릴 때마다 GitHub Actions 가 돈다. 샘플 상점의 3화면을 두 크기로 끝까지 돌고, 만든 테스트 3개가 통과한다.
2. **Android 실기**: 공개 앱 하나(예: Now in Android)를 QA Factory 와 `graph-explore` 로 같은 조작 수(60번)만큼 돌려 화면 수를 견준다. 볼 것: 알림 권한 창을 허용하는가, 화면 키보드가 버튼을 가린 채 두지 않는가, 불러오는 중인 화면을 기록하지 않는가, 스크린샷이 그 화면의 것인가.
3. **iPhone 실기**: 같은 방법. 볼 것: 가장자리 밀기 뒤로가 듣지 않는 화면에서 되돌아오는가, 화면 키보드가 화면의 버튼으로 세어지지 않는가, 권한 알림창에서 멈추고 이유를 말하는가.
   - 2026-12-31 첫 시도(iPhone 11, iOS 27.2.1, Apple 의 팁 앱): 10번 가운데 6번째 조작에서 두 번 다 멈췄다. 까닭과 고친 것은 아래 Comments. 다시 볼 순서는 "iPhone 에서 다시 볼 것".
4. 2·3 의 그래프로 `graph-tests` → `run`: 같은 빌드에서 모두 통과하는가.
5. `--chooser model` 을 실제 모델로 한 번(비용이 든다): 규칙보다 화면을 더 찾는가.

## iPhone 에서 다시 볼 것 (Apple 의 팁 앱, `com.apple.tips`)

모델을 부르지 않는다(비용 0). 러너 코드는 바뀌지 않았다: 전에 만든 빌드의 서명이 살아 있으면 다시 만들지 않는다.

준비: Studio 와 이 iPhone 을 잡고 있는 다른 자동화(WebDriverAgent)를 끈다. 켜져 있으면 러너가 `Device is busy` 로 못 뜬다. 잠금을 풀어 둔다. 전에 만든 `avoid.json` 을 그대로 쓰고, 결과 폴더는 새것을 준다.

```bash
A="node apps/runner-agent/bin/sinclair-agent.mjs"; APP=com.apple.tips; OUT=$HOME/sinclair-iphone-check; NEW=$OUT/<커밋>
$A graph-explore --ios-app $APP --steps 10 --settings $OUT/avoid.json --out $NEW/try
$A graph-explore --ios-app $APP --steps 60 --settings $OUT/avoid.json --out $NEW/graph
$A graph-tests --graph $NEW/graph --out $NEW/tests
```

그다음 `$NEW/tests` 를 `run --target ios --ios-app $APP --cache off` 로 두 번(명령은 01 의 Android 순서와 같고 `--app` 대신 `--ios-app`).

| | 통과 |
| --- | --- |
| 멈추던 곳 | 10번을 다 쓰고 종료 코드 0. 로그의 그 자리에 "할 수 없어 건너뜀" 이 있다 |
| 읽기만 하는 글 | 처음 거절당한 뒤에 찾은 화면에서는 글이 담긴 이름 없는 칸에 다시 입력하지 않는다 |
| 60번 탐색 | 종료 코드 0. 뒤로 밀기가 듣지 않는 화면에서도 이어 가고, 키보드의 키가 버튼으로 적히지 않고, 다른 앱의 화면이 없다 |
| 만든 테스트 | 두 번 모두 전부 통과. 실패하면 다른 화면이었나, 내용만 바뀌었나로 가른다 |

시스템 알림창이 뜨면 누르지 않고 문구를 적는다. 안 뜨면 '확인 못함' 이다.

## 정할 것

- iOS 권한 알림창: 지금은 멈춘다. QA Factory 는 스스로 허용했다. 앱 설정에 "이 문구의 이 버튼은 눌러도 된다" 를 적게 할지.
- Android 액티비티 이름을 엔진 계약에 넣을지: 조작 대상과 제목이 같은 두 화면을 가르는 데만 쓰인다.

## Comments

- 2026-12-30: 구현. 예시 상점에서 모든 조작 수에서 QA Factory 와 같은 수의 화면(끝까지 10화면), 시험용 작은 앱 8화면. 탐색 → 화면별 테스트 10개 → 가짜 엔진에서 모두 통과.
- 2026-12-30: 실제 Chrome 에서 찾아 고친 것 셋. 처음 화면의 주소가 `/` 와 `#/` 두 가지라 두 화면으로 셌다. 축소돼 보이는 페이지에서 자리로 누르면 빗나갔다. 만든 테스트가 물건을 담지 않고 장바구니로 가 실패했다.
- 2026-12-31: 실제 iPhone 의 팁 앱에서 탐색이 멈춘 까닭. 맥의 기록에서 읽기만 하는 설명 글이 트리에 `textbox` 로 왔다(`UITextView` 로 본다. 타입 이름은 확인하지 못했다). 거기에 입력하면 XCUITest 가 "has keyboard focus" 로 실패하는데, 백엔드가 그것을 기기 고장으로 올려 탐색이 끝났다. 거절(invalidParams → `not-actionable`)로 알리게 고쳤고, 탐색은 건너뛴다. XCUITest 의 스냅샷에는 고칠 수 있는지가 없어 미리 가르지 못한다: 거절당하고 글도 그대로면 그 뒤에 찾는 화면의 같은 모양(글이 담긴 것만)에는 입력하지 않는다. 가짜 러너와 가짜 앱에서만 확인했다.
