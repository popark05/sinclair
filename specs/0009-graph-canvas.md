# 0009. 화면 그래프 보기와 화면별 최근 결과

- 상태: 구현(2026-12-30). 가짜 앱과 흉내 낸 브라우저(jsdom)로만 확인. 실제 브라우저에서 눈으로 보지 않았고, 실제 앱의 그래프로 열어 보지 않았다
- 관련: specs/0007-screen-graph.md(형식·화면별 테스트), 티켓 `.scratch/screen-graph/issues/02-canvas.md`

화면 그래프를 지도로 보고, 그 그래프로 만든 테스트가 어느 화면에서 실패했는지 같은 지도에서 본다.

## 흐름

```bash
sinclair-agent graph-upload --control-plane <주소> --graph <탐색 결과 폴더>   # graph.json 과 화면 그림을 올린다
sinclair-agent graph-tests --graph <같은 폴더> --out <테스트 폴더>            # 화면별 테스트(0007). Cycle 에서 돌린다
```

Console `/console/graphs` 에 목록, `/console/graphs/<id>` 에 그래프. 고른 화면은 `?screen=<화면 id>` 로 남아 링크로 나눌 수 있다.

## 그래프와 결과를 잇는 법

- 이벤트에는 테스트 이름만 실린다. 이벤트를 늘리지 않고 이름의 태그 둘로 잇는다: `@screen-<화면 id> @graph-<그래프 id>`. 쓰고 읽는 규칙은 `packages/protocol/src/screen-graph.ts`(`screenTestTags`, `screenOfTest`) 한 곳.
- 그래프 id 는 내용의 해시 앞 12자리(`graphId`). 화면 id 는 그래프마다 s1 부터 다시 쓰이므로 그래프를 함께 적지 않으면 다른 앱의 결과가 섞인다. 내용에서 정하므로 테스트를 만든 노드와 그래프를 받은 서버가 서로 묻지 않는다. 다시 탐색한 그래프는 새 id 이고, 옛 그래프의 결과는 옛 그래프에 남는다.
- 그래프 태그가 없는 테스트(2026-12-30 전에 만든 것)는 붙지 않는다. 다시 만들면 된다.
- 화면의 최근 결과: 그 화면의 테스트가 결과를 낸 가장 최근 Cycle(기본 최근 20개 안). 타깃이 여럿이면 가장 나쁜 것. 막힘·건너뜀은 실패도 통과도 아닌 것으로 보인다. 저장하지 않고 조회마다 계산한다.

## control-plane

| 요청 | 답 |
| --- | --- |
| `POST /graphs` | `parseScreenGraph` 를 통과한 것만. `{ graphId, created, missing }` — missing 은 아직 없는 그림의 화면 |
| `GET /graphs` | 최근에 올린 것부터 100개 |
| `GET /graphs/:id` | `{ summary, graph, shots }` |
| `GET /graphs/:id/results?limit=` | 화면 id → 최근 결과 |
| `PUT·GET /graphs/:id/screens/:screen` | 화면 그림 |

- 그림은 그래프에 적힌 경로가 아니라 화면 id 로 받고 준다. 그래프에 있는 화면만, 내용이 PNG·JPEG 인 것만 받는다. 상한은 아티팩트와 같은 20MB.
- 저장: `--graphs-dir`(기본 데이터 디렉터리/graphs, memory 저장소면 메모리). 화면 그림과 글자는 그대로라 개인정보가 보일 수 있다. 다른 요청처럼 인증은 없다.

## 화면 부품(`packages/ui`)

`ScreenGraphView`: 그래프, 그림 주소를 주는 함수, 화면마다의 표시(`ScreenMark`: 테스트 결과·변경 영향·재검증)를 받아 그리기만 한다. Console 은 서버에서, Studio 는 내 컴퓨터의 파일에서 읽으므로 부품은 읽지 않는다. 색은 앱이 `.sg` 에 `--sg-*` 로 준다.

- 시작 화면에서 먼 순서로 왼쪽에서 오른쪽, 한 열에 셋. 끌기·확대·전체 보기·자동 정렬. 뒤로 가기 이동은 켰을 때와 고른 화면에 닿을 때만.
- 상세: 최근 결과, 재검증(기록·지금), 그림(이동과 조작의 대상을 두른다), 변경 영향, 나가고 들어오는 이동, 해 보지 않은 조작.
- 상세 위쪽에는 앱이 버튼을 넣을 수 있다(`renderActions`). 지금은 쓰는 앱이 없다(Studio 가 넣던 '여기서 세션 시작' 은 지도 탭의 옆 칸으로 갔다).
- 키보드만으로도 쓴다: Tab 으로 카드, 화살표로 옮기기, +·-·0, Shift+화살표로 카드 옮기기, Escape. 선은 그림일 뿐이고 같은 내용이 상세에 글로 있다. 표시는 색만이 아니라 글로도 낸다.
- 자리와 선의 계산은 `layout.ts` 의 순수 함수다. 카드 크기를 화면 크기에서 정하므로 그려 보지 않고 안다.

변경 영향과 재검증의 표시는 받을 자리만 있고 Console 은 아직 테스트 결과만 준다. Studio 는 2026-12-31 부터 이 부품 대신 같은 폴더의 `ScreenMap` 을 쓴다(`.scratch/studio-graph/issues/03-map-tab.md`): 상세를 앱이 옆에 따로 두고, 처음 간 길로 놓고, 화면이 많으면 작은 네모로, 순서를 주면 그 순서만 그린다. 끌기와 확대는 둘이 같은 코드(`useCanvas.ts`)다.

## 끝난 것으로 보는 기준

같은 그래프를 열면 화면 수와 이동 수가 QA Factory 의 캔버스와 같고(`packages/ui/test/layout.test.ts`), 실패한 화면이 표시된다(`apps/console/test/graph-e2e.test.tsx`: 올리기 → 테스트 만들기 → 문구 하나가 바뀐 가짜 앱에서 실행 → 그 화면만 실패).
