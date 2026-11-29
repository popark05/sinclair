# 샘플 상점 (결함 심은 Android 앱)

spec 0003(탐색과 버그 배시)의 성공 기준을 재는 앱. 상품 목록 → 장바구니(수량·쿠폰·금액) → 주문 완료의 세 화면이고, **한 소스에서 두 판**을 만든다.

| 판 | 파일 | versionName | 설명 |
| --- | --- | --- | --- |
| 결함판 | `dist/shop-defects.apk` | 1.0-defects | 결함 6개가 심겨 있다 |
| 수정판 | `dist/shop-fixed.apk` | 1.0-fixed | 같은 applicationId(`io.sinclair.sample.shop`). 덮어 설치하면 "고친 빌드" |

결함은 모두 `Shop.java` 의 `FIXED` 분기에 있다. 무엇이 결함인지는 `answer-key.md` 와 `tests/answer-key.sinclair.ts` 에 있다 — **버그 배시를 돌리는 에이전트에게는 둘 다 보여 주지 않는다**(답을 알면 측정이 아니다).

## 빌드·설치·채점

```bash
samples/android-bugbash/scripts/build.sh          # dist/ 에 두 판(헬퍼 APK 를 빌드한 머신이면 오프라인)
node --experimental-transform-types samples/android-bugbash/scripts/install.ts [--fixed] [--serial <시리얼>]
node --experimental-transform-types samples/android-bugbash/scripts/answer-key.ts [--fixed] [--serial <시리얼>] [--no-install]
```

- 설치는 시스템 adb 없이 리포의 직접 ADB(USB)로 한다. 데몬·Studio 가 그 기기를 쓰는 중이면 USB 를 다투니 먼저 끈다. `adb` 를 썼다면 `adb kill-server`.
- 채점(`answer-key.ts`)은 그 판을 설치하고 메모리 control-plane 에 Cycle 을 만들어 정답 테스트 8개(결함 D1~D6 + 대조 2)를 녹화 캐시 없이 돌린다. 결함판: D1~D6 실패·대조 통과 / 수정판: 모두 통과일 때 PASS. 테스트마다 실패 사유(실제 값)가 `evidence/answer-key-<판>.json` 에 남는다 — 결함 때문에 실패했는지 거기서 본다.
- 정답 테스트는 매번 앱을 다시 띄우고 장바구니를 비운 뒤 시작한다(`전체 삭제`).

## 화면 (버그 배시 charter 를 쓸 때 볼 표면)

- 상품 목록: 사과 1,200원 · 우유 2,500원 · 식빵 3,000원, 줄마다 `담기`, 아래 `장바구니 (n)`.
- 장바구니: 줄마다 `−`·수량·`+`·줄 금액·`삭제`, 쿠폰 코드 입력과 `쿠폰 적용`, 상품 금액·할인·합계, 결제 버튼, `전체 삭제`·`계속 쇼핑`. 위에 "장바구니는 앱을 다시 열어도 그대로 남아요".
- 주문 완료: 결제 금액, `처음으로`(장바구니를 비움).
- 쓸 수 있는 쿠폰: `WELCOME10`(10% 할인). 시드 데이터라 charter 에 알려 줘도 된다.
