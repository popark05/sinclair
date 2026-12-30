# 01: 그래프 형식과 화면별 테스트

**What to build:** protocol `ScreenGraph`(계약 테스트 먼저), `packages/screen-graph`(옛 QA Factory 그래프 읽기, 화면별 테스트 만들기), `sinclair-agent graph-tests`. runner-agent 의 명령을 표로 바꿔 명령을 더할 때 파일 하나와 한 줄만 바뀌게 한다.

**Acceptance:** 실제 앱의 그래프로 만든 테스트가 같은 빌드에서 모두 통과하고, 바뀐 빌드에서는 바뀐 화면만 실패(실기).

**Blocked by:** 없음

**Status:** 구현. 실기에서 한 번 돌려 47개 중 31개 통과(2026-12-30). 까닭을 찾은 것을 고쳤고, 실기에서 다시 돌리는 것이 남았다(아래 순서)

스펙: specs/0007-screen-graph.md

## 가짜 앱 확인

`packages/screen-graph/test/fixtures/shop-app.json` 은 지어낸 상점 앱(12화면: 첫 실행의 관심사 고르기, 탭 셋, 상품 상세 셋, 검색, 설정)이다. 이 앱을 QA Factory 의 탐색기로 52번 조작해 얻은 기록이 `shop-graph.qa-factory.json`(10화면, 상품 상세 셋은 하나로 묶였다). FakeEngine 이 같은 앱을 흉내 내고 만든 테스트를 러너로 돌린다.

## 실제 앱 확인에 필요한 것

1. 탐색 결과 폴더(`graph.json`)가 있는 노드에서 `sinclair-agent graph-tests --graph <폴더> --out <새 폴더>`. 알림 권한 창이 뜨는 앱은 `--allow notifications`.
2. 같은 빌드에서 `sinclair-agent run … <새 폴더>`: 모두 통과해야 한다.
3. 화면 하나의 문구를 바꾼 빌드를 설치하고 다시: 그 화면만(그리고 그 버튼으로만 갈 수 있던 화면) 실패해야 한다.

## 실기 확인 순서 (Android, Now in Android)

모델을 부르지 않는다(비용 0). 앱을 새로 깔지 않는다. 테스트 하나에 약 20초.

준비: Studio 를 끄고, 다른 앱의 떠 있는 창(동영상 작은 창)을 닫고, `adb kill-server`. 폰은 잠금을 풀어 둔다.

1. **전에 만든 그래프로 비교.** 이 브랜치에서 전의 `fast` 그래프 둘로 `graph-tests` → `run`. 통과: 'Saved' 와 'Now in Android' 가 `Back` 이 없다고 실패하지 않는다.
2. **처음부터.** 앱 데이터를 지우므로 허락을 받고 한다. 받지 못하면 `--reset`, `--allow` 를 빼고, 북마크 때문에 실패한 것을 따로 센다.
   ```bash
   A="node apps/runner-agent/bin/sinclair-agent.mjs"; APP=<앱 id>; OUT=$HOME/sinclair-export-check
   $A graph-explore --app $APP --steps 60 --reset on --out $OUT/graph
   $A graph-tests --graph $OUT/graph --allow notifications --out $OUT/tests
   node apps/control-plane/bin/sinclair-control-plane.mjs --port 4781 --store memory &
   for N in 1 2; do
     curl -s -XPOST http://127.0.0.1:4781/cycles -H 'content-type: application/json' -d "{\"cycleId\":\"export-$N\",\"build\":\"nia\",\"targets\":[\"android\"]}"
     $A run --control-plane http://127.0.0.1:4781 --cycle export-$N --target android --tests $OUT/tests --app $APP --cache off --spool $OUT/spool --artifacts $OUT/artifacts/$N
   done
   ```
   통과: 두 번 모두 전부 통과하고, 만들지 않은 화면마다 이유가 적힌다.
3. **실패가 있으면** 테스트 파일, 오류 한 줄, 실패 화면의 그림과 트리를 남긴다. 다른 화면에 있었나, 있어야 할 버튼만 없었나로 가른다.

하지 않는 것: 문구를 바꾼 빌드에서 그 화면만 실패하는지. 바꾼 앱을 폰에 깔아야 하므로 따로 허락을 받는다.

## Comments

- 2026-12-30: 구현. 가짜 앱에서 같은 빌드 10/10 통과. 문구 하나를 바꾸면 그 화면만, 메뉴 하나를 없애면 그 화면과 그 메뉴로만 가는 화면이 실패. 목록의 상품·가격이 달라진 것은 실패가 아님.
- 목록 카드의 상품 이름을 화면의 버튼으로 보고 확인하던 것을, 카드 안에 숫자가 든 글자(가격)가 있거나 id 에 번호가 있으면 내용으로 보도록 고쳤다. 둘 다 없는 카드는 아직 버튼으로 본다.
- 2026-12-30: 실기에서 실패한 16개의 까닭. 5개는 떠 있던 다른 앱의 창. 'Saved' 의 `Back` 은 검색에서 돌아오는 도중에 기록된 화면을 그대로 확인해서다: 섞이지 않은 같은 화면이 있으면 그것으로 확인한다. `Unbookmark` 2개는 앱 데이터를 지우지 않고 시작해 북마크가 앞 테스트에서 달라진 것으로 본다(지어낸 책 앱에서 같은 오류가 난다): `--reset on` 으로 탐색한다. 주제 화면(UI, Accessibility 등)의 `Back` 은 그 화면에 가지 못한 것으로 짐작한다(탭이 앞서 연 화면을 다시 연다). 뒤의 둘은 실기에서 확인하지 않았다.
- 2026-12-30: 글자를 넣어 넘어간 이동은 탐색처럼 Enter 까지 누른다. 전에는 글자만 넣어 다음 화면에 가지 못했다.
