# 샘플 웹 상점 (결함 심은 정적 웹 앱)

spec 0004(웹 엔진) 티켓 05 의 샘플. 상품 목록 → 장바구니(수량·쿠폰·금액) → 주문 완료의 세 화면(해시 경로 `#/`·`#/cart`·`#/done`, 브라우저 뒤로가 된다)이고, **한 파일에서 두 판**을 낸다.

| 판 | 주소 | 설명 |
| --- | --- | --- |
| 결함판 | `http://127.0.0.1:<port>/defects/` | 결함 5개가 심겨 있다 |
| 수정판 | `http://127.0.0.1:<port>/fixed/` | 같은 페이지의 고친 판 |

결함은 모두 `site/index.html` 의 `FIXED` 분기에 있다. 무엇이 결함인지는 `answer-key.md` 와 `tests/answer-key.sinclair.ts` 에 있다 — **버그 배시를 돌리는 에이전트에게는 둘 다 보여 주지 않는다**.

## 띄우기·채점·실제 모델

```bash
node --experimental-transform-types samples/web-shop/scripts/serve.ts [--port 4810]   # READY http://127.0.0.1:4810
node --experimental-transform-types samples/web-shop/scripts/answer-key.ts [--fixed]  # 정답 테스트 7개(W1~W5 + 대조 2), evidence/answer-key-<판>.json
set -a; . ~/.config/sinclair/env; set +a                                               # 모델 키(출력하지 않는다)
node --experimental-transform-types samples/web-shop/scripts/agent-live.ts [--skip-explore | --explore-only]
```

- 브라우저는 노드의 것(설치된 Chrome → `SINCLAIR_WEB_BROWSER` → Playwright Chromium). 노드에서는 `sinclair-agent run|explore --engine web --app <판 주소>`.
- 채점: 결함판은 W1~W5 실패·대조 통과, 수정판은 모두 통과일 때 PASS. `apps/runner-agent/test/web-shop.browser.test.ts` 가 같은 채점을 테스트로 돈다.
- `agent-live.ts`: 수정판에 자연어 테스트(`tests-agent/`)를 같은 control-plane 에 두 번 — 두 번째 act 가 녹화 재생(모델 0회)인지, 그리고 결함판 탐색 Run 의 발견. 결과 `evidence/agent-live.json`·`explore-live.json`.
- 장바구니는 브라우저 저장소에 남는다. `app.restart()` 는 새 탭으로 시작 URL 을 연다(저장소 유지 — 모바일 '앱 다시 띄우기' 와 같은 뜻).

## 화면 (버그 배시 charter 를 쓸 때 볼 표면)

- 상품 목록: 사과 1,200원 · 우유 2,500원 · 식빵 3,000원, 줄마다 `담기`, 아래 `장바구니 (n)`.
- 장바구니: 줄마다 `−`·수량·`+`·줄 금액·`삭제`, 쿠폰 코드 입력과 `쿠폰 적용`, 상품 금액·할인·합계, 결제 버튼, `전체 삭제`·`계속 쇼핑`. 위에 "장바구니는 창을 닫았다 열어도 그대로 남아요".
- 주문 완료: 결제 금액, `처음으로`(장바구니를 비움).
- 쓸 수 있는 쿠폰: `WELCOME10`(10% 할인).

## 스크린샷 비교 (spec 0006)

`apps/runner-agent/test/screenshot.browser.test.ts` 가 이 상점으로 `toHaveScreenshot` 을 확인한다: 기준을 만든 뒤 그대로면 20번 이어서 통과, 버튼 색 하나를 바꾸면 실패. 기준 그림은 임시 폴더에만 만든다(글꼴이 기계마다 다르다).
