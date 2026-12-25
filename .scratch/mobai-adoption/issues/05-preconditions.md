# 05: 권한·앱 데이터 사전 상태

**What to build:** 권한 미리 허용·거부와 앱 데이터 초기화를 테스트가 선언한다.

**Blocked by:** None

**Status:** done

- [x] `app.reset(앱?, { permissions? })`, `app.setPermissions(권한, 앱?)` — 계약은 `specs/0002-engine-contract.md` "앱 사전 상태"
- [x] Android pm grant/revoke·pm clear, 바꾼 뒤 다시 읽어 확인
- [x] iOS `ask`(러너 0.4.0), 그 밖은 unsupported-action
- [x] 실기: Z Fold6 Android 17(CLI 종단), iPhone XS Max iOS 18.7(`packages/engine-mobile/test/ios-permission.device.test.ts`)

## 실기에서 안 것 (Android 17)

- `pm grant` 는 앱이 선언하지 않은 권한에도 0 으로 끝난다.
- 권한 요청 창은 헬퍼가 `isAccessibilityTool` 을 선언하지 않으면 "활성 창 없음" 으로 보인다 → 헬퍼 0.2.3.
- 권한 요청 창은 앱을 종료해도 남아 다시 띄운 앱을 덮는다 → 종료할 때 함께 치운다.

## 남긴 것

- `reset` 에 못 맞추는 권한을 함께 주면 데이터는 이미 지워진 뒤에 실패한다(pm clear 가 권한도 되돌려 순서를 바꿀 수 없다).
- 웹의 권한 맞추기.
