# 버그 배시 보고 — 샘플 상점(`io.sinclair.sample.shop`, 빌드 `shop-defects`) + iPhone 설정 탐색

- 날짜: 2026-11-29 (KST 12:16 ~ 12:47)
- 기기: Android SM-N981N (Android 13, …XLZW), iPhone XS Max (iPhone11,6, iOS 17.6.1, …002E)
- control-plane: `http://127.0.0.1:4795` (sqlite `cp.db`, Console 동봉)
- 탐색 Cycle: `bugbash-202611290318` — Console `http://127.0.0.1:4795/console/cycles/bugbash-202611290318`
- 확정 Cycle(최종): `bugbash-confirm-1795923640968` (`confirm.json`, 완전 실행, 7/7 reproduced). 앞선 시도: `confirm-1.json`·`confirm-2.json`·`confirm-3.json`

## 1. 확정 버그 (Android, 6건)

재현 테스트는 `repro/` 에 `@bugbash` 로 남아 있다. 판정 사유는 최종 확정 실행(`confirm.json`)의 것이다.

### B1. 수량을 늘려도 상품 금액·합계가 줄 금액 합과 맞지 않음 (high)
- 기대: 상품 금액 = 각 줄 금액(수량 × 단가)의 합.
- 재현 테스트: `repro/subtotal-ignores-qty.sinclair.ts`
- 단계: 장바구니 비우기 → 사과·우유 하나씩 담기 → 장바구니에서 우유 + 한 번(수량 2).
- 판정 사유: "각 줄 금액은 사과 1,200원과 우유 5,000원이라 합이 6,200원이다. 하지만 상품 금액은 3,700원으로 표시되어 있어 서로 같지 않다." (세 번의 확정 실행 모두 reproduced)
- 근거: `shots/d6d07037-f2.png`, `shots/c1dd9e0c-f4.png`, `shots/05ffd492-f2.png`, `shots/05ffd492-f3.png`. 관찰상 상품 금액이 수량과 무관하게 줄마다 단가만큼(음수 수량이면 −단가) 더해진다. 쿠폰이 걸리면 할인·합계도 이 잘못된 상품 금액을 따른다.
- 탐색: /console/cycles/bugbash-202611290318/explores/d6d07037-b95f-47b5-9d82-d0f450cd415a , /console/cycles/bugbash-202611290318/explores/c1dd9e0c-bf09-4a99-93ce-9a047402645b , /console/cycles/bugbash-202611290318/explores/05ffd492-78ac-4358-941a-f983d9c57f12

### B2. 수량을 1 아래로 내리면 0·음수 수량과 음수 금액이 보임 (high)
- 기대: 수량은 1 아래로 내려가지 않거나 0 이면 줄이 빠진다. 금액은 음수가 되지 않는다.
- 재현 테스트: `repro/qty-below-one.sinclair.ts`
- 단계: 장바구니 비우기 → 사과 하나 담기 → 장바구니에서 사과 − 두 번(눌리지 않으면 멈춤).
- 판정 사유: "사과 수량이 \"-1\"이고, 금액도 \"-1,200원\", \"상품 금액 -1,200원\", \"합계 -1,200원\"으로 음수로 표시되어 있다."
- 근거: `shots/c1dd9e0c-f1.png`, `shots/c1dd9e0c-f2.png`
- 탐색: /console/cycles/bugbash-202611290318/explores/c1dd9e0c-bf09-4a99-93ce-9a047402645b

### B3. 앱을 다시 열면 장바구니가 비어 있음 — 화면은 "장바구니는 앱을 다시 열어도 그대로 남아요" 라고 안내 (high)
- 기대: 다시 열어도 담은 상품·수량이 남는다(앱이 화면에서 그렇게 약속함).
- 재현 테스트: `repro/cart-after-restart.sinclair.ts`
- 단계: 장바구니 비우기 → 사과·우유 담기 → `app.restart` → 장바구니 화면.
- 판정 사유: "화면에 \"장바구니가 비어 있어요\"가 표시되고 상품 금액과 합계가 모두 0원이다. 사과나 우유 상품 항목은 보이지 않아 담겨 있지 않다."
- 근거: `shots/d6d07037-f3.png`, `shots/05ffd492-f4.png`
- 탐색: /console/cycles/bugbash-202611290318/explores/d6d07037-b95f-47b5-9d82-d0f450cd415a , /console/cycles/bugbash-202611290318/explores/05ffd492-78ac-4358-941a-f983d9c57f12

### B4. 빈 장바구니에서 결제 버튼이 활성 (medium)
- 기대: 담긴 것이 없으면 결제 버튼이 비활성이거나 보이지 않는다.
- 재현 테스트: `repro/empty-cart-checkout.sinclair.ts`
- 단계: 장바구니 비우기 → 빈 장바구니 화면(결제는 누르지 않고 판정으로 묻는다).
- 판정 사유: "버튼(id=checkout)이 화면에 보이고, 비활성(disabled) 상태 표시가 없어 활성으로 보인다. 장바구니는 비어 있다."
- 근거: `shots/ac2899a5-f1.png`
- 탐색: /console/cycles/bugbash-202611290318/explores/ac2899a5-95e7-46b2-9a55-efa99a123c1d , /console/cycles/bugbash-202611290318/explores/4febb289-8fde-4d7e-8bdf-7c59292cdeb4

### B5. 쿠폰 적용 실패 시 안내 문구가 없음 — 없는 코드·빈 칸 모두 (medium)
- 기대: 없는 코드면 "유효하지 않은 쿠폰" 같은 안내, 빈 칸이면 입력 안내.
- 재현 테스트: `repro/coupon-invalid-message.sinclair.ts` (빈 칸 변형 `coupon-empty-message` 도 reproduced 였으나 판정 사유가 같아 — `coupon_message` 가 비어 있음 — 하나로 합쳤다)
- 단계: 장바구니 비우기 → 사과 담기 → 쿠폰 칸에 `NOPE123` → 쿠폰 적용.
- 판정 사유: "쿠폰 메시지 노드(coupon_message)는 텍스트가 비어 있어 유효하지 않다는 문구가 화면에 보이지 않는다."
- 근거: `shots/ce842479-f3.png`(잘못된 코드 `welcome10 !@#` 뒤에도 앞서 걸린 할인 -120원이 남음), `shots/ce842479-f1.png`(빈 칸)
- 탐색: /console/cycles/bugbash-202611290318/explores/ce842479-748f-4cbd-bdfa-257084c169dd

### B6. 결제 버튼 문구 오타 "결재하기" (low)
- 기대: "결제하기".
- 재현 테스트: `repro/checkout-label.sinclair.ts`
- 단계: 장바구니 비우기 → 사과 담기 → 장바구니 화면.
- 판정 사유: "결제 버튼(id=checkout)의 문구는 \"결재하기\"이며 \"결제하기\"가 아니다."
- 근거: `shots/a2a1fafb-f1.png` (Android 탐색 10개 중 9개가 같은 것을 보고)
- 탐색: /console/cycles/bugbash-202611290318/explores/a2a1fafb-aee3-4b9e-a648-be967c3af366

## 2. 확인할 수 없는 위험

- **유효한 쿠폰 뒤 없는 코드를 넣으면 이전 할인이 말없이 남는지**: 재현 테스트가 두 번 inconclusive. 처음엔 시작 상태 act 의 반복 고리, 두 번째는 에이전트 `type` 이 칸에 덧붙이기만 하고 지우는 툴이 없어 `WELCOME10` 이 든 칸을 비우지 못함(blocked). 탐색 스크린샷 `shots/ce842479-f3.png` 에는 남아 있다. 사람이 확인할 것.
- **쿠폰 엣지 입력(소문자 `welcome10`, 앞뒤 공백, 특수문자)**: 해당 탐색(ce842479)이 같은 tap→type 묶음 반복으로 blocked 로 끝나, 어느 입력에서 -120원 할인이 걸렸는지 모른다.
- 빈 장바구니에서 결제를 실제로 눌렀을 때의 동작(누르지 않음).
- iPhone 배터리 탐색은 행동 기록이 남지 않아 무엇을 했는지 확인할 수 없다(아래 iPhone 절).

## 3. 버린 발견 (Android 발견 22건 중)

| 이유 | 개수 | 예 |
|---|---|---|
| 같은 결함 합침(한 원인 = 한 후보) | 15 | "결재하기" 9건 → B6, 상품 금액 불일치 5건 → B1, 재시작 2건 → B3 (B5 는 빈 칸·잘못된 코드 2건 합침) |
| 재현 안 됨(not-reproduced) | 2 후보 | 상품 목록 사과 3,000원 vs 장바구니 1,200원(ac2899a5/f2, 4febb289/f2): 확정 판정 "상품 목록에서 사과 바로 다음에 가격 1,200원" 으로 참. 탐색기의 화면 변화 요약이 가격을 잘못 붙인 것으로 보인다(ff09476b 평가: "요약엔 3,000원, 화면엔 1,200원"). / 쿠폰 적용 뒤 수량 변경 시 할인 미재계산(05ffd492/f2·f3 의 할인 부분): 판정 "할인 = 줄 금액 합의 10%" 가 참(상품 금액 오류 자체는 B1) |
| 재현 테스트 inconclusive 두 번 | 1 후보 | 유효 쿠폰 뒤 없는 코드 — 2절 |

## 4. 경고

- 빈 쿠폰 칸 적용 시 무반응(ce842479/f1, warning) — B5 로 합쳐 확정.
- 나머지 warning 2건은 "결재하기" 중복(B6).

## 5. 비용

- 탐색 13개: Android 10(charter 9 + 동시 실행 확인용 재실행 1), iOS 3(charter 2 + 배터리 재등록 1).
- 끝 사유: Android covered 9 · blocked 1(ce842479, 같은 tap→type 묶음 네 번 반복). iOS infra-failed 1(XCUITest "Timed out while enabling automation mode") · covered 1 · budget-turns 1.
- 토큰(`findings.json` usage): 탐색 입력 339,184 / 출력 27,078 (캐시 읽기 621,624). 확정 실행 4회(`/cycles/:id/usage` 합): 입력 237,989 / 출력 35,860 (모델 호출 287회). 합계 입력 약 577k / 출력 약 63k.
- 시간: 탐색 시작 12:18:17 → Android 탐색 끝 12:26:53(약 8.5분) → 최종 확정 끝 12:43:49. 준비 포함 약 28분, iOS 재시도·동시 실행 확인까지 약 31분.

## iPhone 설정 탐색(확정하지 않음)

- 첫 시도(12:18~12:24): 데몬이 iOS 러너(xcodebuild)를 두 번 띄웠으나 둘 다 XCUITest 초기화 실패 "Timed out while enabling automation mode"(코드 65). 배터리 탐색 `1f7052b0` infra-failed, 저장 공간 탐색 `7fa1c439` 는 queued 로 남음. 기기는 `unreachable` 로 빠졌고 데몬은 다시 시도하지 않았다(대체 Run 도 없음). 폰이 잠겨 있었던 것으로 추정.
- 데몬을 다시 띄운 12:44 에는 러너가 약 30초 만에 떴다.
  - 저장 공간(`7fa1c439`, 첫 사용자): covered, 모델 5회, 입력 15,603 토큰, 발견 0. 평가: "64GB 중 56.98GB 사용됨" 과 앱 목록(용량순, 최근 사용 날짜)을 끝까지 스크롤해 확인, iOS 17.6.1 10.14GB·시스템 데이터 36.8GB. "삭제, 오프로드, 권장 사항 활성화는 누르지 않았고 어떤 설정도 바꾸지 않았다."
  - 배터리(`d907c7a5`, 숫자·문구, 재등록): budget-turns(15턴 모두 씀), 입력 68,617 토큰, 발견 0, 평가 없음.
- 발견: 없음.
- 바뀐 것: 저장 공간 탐색은 아무것도 바꾸지 않았다고 스스로 보고. 배터리 탐색은 턴 기록이 control-plane 에 남지 않아(이벤트는 run.started·explore.finished·run.finished 뿐) 확인할 수 없다. 금지 문장은 목표에 붙어 있었다.
- 동시 실행: 첫 등록에서는 iPhone 러너 실패로 동시에 돌지 않았다. 같은 Cycle 에 배터리(iOS)와 Android 재실행을 함께 등록해 확인: Android `4febb289` 03:45:14.553Z~03:45:38.964Z, iOS `d907c7a5` 03:45:15.278Z~03:47:09.616Z, 약 24초 겹침.
