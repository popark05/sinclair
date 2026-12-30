# 08: 켜져 있는 iOS 시뮬레이터를 기기 목록에

**What to build:** 켜져 있는 시뮬레이터가 iPhone 과 같은 목록에 나오고 같은 테스트가 돈다. 화면·입력은 이미 있는 XCUITest 러너(시뮬레이터용 빌드), 목록·데이터 지우기·권한은 `xcrun simctl`.

**Acceptance:** 기기 목록에 시뮬레이터가 나오고 기존 테스트가 돈다(Mac).

**Blocked by:** 05

**Status:** 구현, simctl 과 러너를 흉내 낸 단위 테스트만 통과(2026-12-30). Mac 확인이 남았다

## Mac 에서 확인하기

꽂힌 iPhone 과 Android 폰은 열지 않는다. 다른 작업이 그 폰을 쓰고 있어도 된다.

```bash
pnpm install --frozen-lockfile
packages/device-layer/ios-runner/build.sh --simulator            # 마지막 줄에 …iphonesimulator….xctestrun
xcrun simctl boot "iPhone 17"; xcrun simctl bootstatus "iPhone 17"   # 이미 켜진 것이 하나 있으면 그대로
SINCLAIR_TEST_SIMULATOR=1 npx vitest run --project unit --no-file-parallelism \
  packages/engine-mobile/test/ios-simulator.device.test.ts packages/engine-mobile/test/ios-alert.device.test.ts \
  packages/engine-mobile/test/ios-permission.device.test.ts packages/engine-mobile/test/ios-crash.device.test.ts
SINCLAIR_TEST_SIMULATOR=1 npx vitest run --project unit apps/runner-agent/test/screenshot.device.test.ts
```

켜진 시뮬레이터가 여럿이면 `1` 대신 UDID. 통과의 모습:

1. `ios-simulator`: 3개 통과. 목록에 이름과 iOS 버전으로 나오고, 설정 앱에서 일반으로 들어갔다 나오고, 데이터를 지운 앱이 이미 답한 알림 권한을 다시 묻는다.
2. `ios-alert`·`ios-permission`·`ios-crash`: 하나씩 통과. 실제 iPhone 용으로 있던 테스트를 그대로 돌리는 것이다.
3. `screenshot`: 시뮬레이터 하나 통과, 나머지 건너뜀. 그대로인 화면은 모두 통과하고 버튼 색을 바꾸면 실패한다.
4. 끝난 뒤 `ps aux | grep xcodebuild` 에 `test-without-building` 이 남지 않는다.

이어서 Studio(`pnpm --filter @sinclair/studio dev`)의 기기 목록에 "… (시뮬레이터)" 가 보이고, 고르면 화면 사진과 트리가 나오는지 본다.

## Mac 에서만 알 수 있는 것

- `simctl` 이 실제로 주는 글의 모양(없는 앱의 오류 문구, `listapps`). 없는 앱의 문구가 다르면 '모름' 이 되어 없는 앱을 러너에 띄우라고 보낸다(1분 넘게 붙잡힌다).
- 러너가 도는 중에 호스트 앱을 지우고 다시 설치해도 러너가 살아 있는지.
- 시뮬레이터에서 카메라 권한 창이 뜨는지(`ios-permission`).
- macOS 방화벽이 러너의 연결을 묻는지.

## Comments

- 2026-12-30: 구현. 러너는 이 Mac 의 포트를 그대로 열어 usbmux 를 거치지 않고, 여럿이면 저마다 빈 포트로 띄운다. `simctl` 이 한 번 답하지 않아도 쓰던 시뮬레이터를 놓지 않는다.
- 데이터 지우기는 앱 폴더를 비우는 대신 앱을 떠 두고 지운 뒤 다시 설치한다: 폴더만 비우면 설정값을 시스템이 쥐고 있다가 다시 쓸 수 있고 권한도 남는다. 다시 설치하지 못하면 떠 둔 앱의 자리를 알린다.
- 데몬·`run` 은 기본으로 시뮬레이터를 쓰지 않는다(Android 에뮬레이터와 같게): 실기기로 확인할 Run 을 시뮬레이터가 받아 통과로 끝나면 안 된다.
