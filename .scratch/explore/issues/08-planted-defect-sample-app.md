# 08: 결함 심은 Android 샘플 앱

**What to build:** 성공 기준 측정용. 결함 5개 이상: 문구 오류·잘못된 합계·재시작 뒤 상태 유실·오류 화면 없음·음수 수량. 빌드·설치 스크립트.

**Blocked by:** 없음

**Status:** done (2026-11-29)

스펙: specs/0003-explore-and-bug-bash.md

## 결과

- `samples/android-bugbash/`: Java(의존성 없음) 상점 앱, 한 소스에서 결함판·수정판(`-Pfixed=true`, 같은 applicationId). 결함 6개(D1 문구 "결재하기", D2 합계가 수량 무시, D3 재시작 뒤 장바구니 유실, D4 잘못된 쿠폰에 문구 없음, D5 수량 음수, D6 빈 장바구니 결제) — `Shop.java` 의 `FIXED` 분기, 정답표 `answer-key.md`.
- 스크립트: `scripts/build.sh`(두 APK), `scripts/install.ts`(시스템 adb 없이 직접 ADB, `-r -d`), `scripts/answer-key.ts`(설치 → 메모리 control-plane → 정답 테스트 8개 → 기대와 비교, 실패 사유를 증거에).
- 실기기 R3CR…XLZW: 결함판 PASS(D1~D6 이 모두 그 결함의 실제 값으로 실패 — "결재하기"·"합계 1,200원"·줄 없음·문구 없음·"-1"·버튼 켜짐, 대조 2 통과, 104초), 수정판 PASS(8/8, 59초). 증거 `samples/android-bugbash/evidence/answer-key-{defects,fixed}.json`.
- 발견: 수정판이 수량 1 에서 `−` 를 끄자 러너가 비활성 버튼 탭을 거부해 정답 테스트가 막혔다(러너는 옳다). 수정판은 버튼을 켜 둔 채 1 에서 멈추게 했다 — 탐색기가 같은 동작을 시도할 수 있어야 결함판과 같은 경로로 비교된다.
- 기기에는 결함판이 설치된 채 둔다(09).
