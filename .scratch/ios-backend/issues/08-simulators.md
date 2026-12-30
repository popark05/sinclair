# 08: 켜져 있는 iOS 시뮬레이터를 기기 목록에

**What to build:** 켜져 있는 시뮬레이터가 iPhone 과 같은 목록에 나오고 같은 테스트가 돈다. 화면·입력은 이미 있는 XCUITest 러너(시뮬레이터용 빌드), 목록·데이터 지우기·권한은 `xcrun simctl`.

**Acceptance:** 기기 목록에 시뮬레이터가 나오고 기존 테스트가 돈다(Mac).

**Blocked by:** 05

**Status:** 끝. Intel Mac·iOS 26.3 시뮬레이터에서 아래 확인이 모두 통과(2026-12-30, 커밋 c669aa6). 그 뒤 main 의 옵션 표(`args.ts`)와 합쳤고, 합친 코드는 단위 테스트로만 봤다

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

켜진 시뮬레이터가 여럿이면 `1` 대신 UDID. 확인용 시뮬레이터에만 돌린다: 러너 앱을 지웠다 다시 깔고, 떠 있는 시스템 알림창에 '허용 안 함' 으로 답한다. 통과의 모습:

1. `ios-simulator`: 3개 통과. 목록에 이름과 iOS 버전으로 나오고, 설정 앱에서 일반으로 들어갔다 나오고, 데이터를 지운 앱이 이미 답한 알림 권한을 다시 묻는다.
2. `ios-alert`·`ios-permission`·`ios-crash`: 하나씩 통과. 실제 iPhone 용으로 있던 테스트를 그대로 돌리는 것이다.
3. `screenshot`: 시뮬레이터 하나 통과, 나머지 건너뜀. 그대로인 화면은 모두 통과하고 버튼 색을 바꾸면 실패한다.
4. 끝난 뒤 `ps aux | grep xcodebuild` 에 `test-without-building` 이 남지 않는다.

이어서 Studio(`pnpm --filter @sinclair/studio dev`)의 기기 목록에 "… (시뮬레이터)" 가 보이고, 고르면 화면 사진과 트리가 나오는지 본다.

## Mac 에서만 알 수 있는 것

- `simctl` 이 없는 앱에 주는 오류 문구. 없는 앱의 문구가 다르면 '모름' 이 되어 없는 앱을 러너에 띄우라고 보낸다(1분 넘게 붙잡힌다).
- macOS 방화벽이 러너의 연결을 묻는지(확인한 Mac 은 방화벽이 꺼져 있었다).
- 시계가 바뀌는 동안의 화면 비교(확인할 때 시뮬레이터의 시계가 멈춰 있었다).
- Studio 의 기본 연결로 보기. 꽂힌 폰도 함께 열므로 폰을 쓰는 다른 작업이 없을 때만 한다.

## Comments

- 2026-12-30: 구현. 러너는 이 Mac 의 포트를 그대로 열어 usbmux 를 거치지 않고, 여럿이면 저마다 빈 포트로 띄운다. `simctl` 이 한 번 답하지 않아도 쓰던 시뮬레이터를 놓지 않는다.
- 데이터 지우기는 앱 폴더를 비우는 대신 앱을 떠 두고 지운 뒤 다시 설치한다: 폴더만 비우면 설정값을 시스템이 쥐고 있다가 다시 쓸 수 있고 권한도 남는다. 다시 설치하지 못하면 떠 둔 앱의 자리를 알린다.
- 데몬·`run` 은 기본으로 시뮬레이터를 쓰지 않는다(Android 에뮬레이터와 같게): 실기기로 확인할 Run 을 시뮬레이터가 받아 통과로 끝나면 안 된다.
- 2026-12-30: Mac 확인(Intel, 새로 만든 iPhone 17·iOS 26.3). `ios-simulator` 3개, 러너 정리, Studio 의 목록·사진·트리(시뮬레이터만 담은 서버로)는 통과. 앱을 다시 깔아도 러너는 살아 있고 카메라 권한 창도 뜬다. 실패 넷은 테스트 쪽이라 고쳤다:
  - `ios-alert`·`ios-permission`·`ios-crash` 의 첫 실패: `ios-simulator` 의 마지막 테스트가 알림 권한 창에 답하지 않고 끝났고, 그 창은 앱을 지웠다 깔아도 남아 다음 테스트를 가렸다. 답하고 끝내고, 시작할 때 남은 창에도 답한다.
  - `ios-crash`: Intel Mac 에서는 Swift 의 멈춤이 `EXC_BAD_INSTRUCTION` 이다. 시뮬레이터에서만 둘 다 받는다. 버튼을 누르지 못한 것을 삼키던 것도 고쳤다.
  - `screenshot`: 첫 화면을 30초 기다린다고 적었지만 `toBeVisible` 은 기한을 받지 않아 5초였다(`expect(대상, { timeoutMs })` 가 맞다). 시뮬레이터는 Safari 를 한 번 열었다 닫고 시작한다.
  - `pnpm install --frozen-lockfile` 이 1 로 끝난 것: `electron-winstaller` 를 `allowBuilds` 에 false 로 적었다.
- 2026-12-30: 고친 테스트를 같은 Mac 에서 다시 돌려 한 번에 모두 통과. 아직 보지 못한 것: 갓 만든 시뮬레이터에서 Safari 를 처음 여는 경우, 시계가 바뀌는 동안의 비교, Studio 의 기본 연결, 방화벽 창, 없는 앱의 `simctl` 문구.
