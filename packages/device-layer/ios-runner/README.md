# Sinclair iOS 러너

iPhone 안에서 화면 트리·스크린샷·입력·앱 실행을 맡는 XCUITest 러너입니다(ios-backend 04). Android 접근성 헬퍼와 같은 HTTP API 모양이며, 호스트 쪽은 `src/ios/runner-client.ts`·`ios-backend.ts` 입니다.

- `RunnerUITests/RunnerTests.swift`: 끝나지 않는 테스트 하나가 HTTP 서버(포트 `SINCLAIR_PORT`, 기본 22087)를 띄웁니다.
- `RunnerUITests/Runner.swift`: 계약(Bearer `SINCLAIR_TOKEN`, `GET /ping·/dump·/snapshot·/app/foreground`, `POST /action·/app·/url`). 좌표는 포인트이고, 호스트가 배율로 픽셀과 바꿉니다.
- `RunnerApp/`: 호스트 앱. 시스템 알림창 확인용 버튼(알림 권한 요청)만 있습니다(`packages/engine-mobile/test/ios-alert.device.test.ts`). XCUITest 가 처음 열 때 설치됩니다.

## 빌드

Xcode 와 XcodeGen(`brew install xcodegen`)이 필요합니다. `.xcodeproj` 는 `project.yml` 에서 생성되며 커밋하지 않습니다.

```bash
./build.sh --simulator                                      # 시뮬레이터(서명 없음)
./build.sh --team <TEAM_ID> --device <UDID> --bundle-prefix dev.sinclair.<이름>   # 실기기: Xcode 에 Apple ID 로그인(개인 팀은 --device 필수, 기기를 팀에 등록)
```

마지막 줄에 `.xctestrun` 경로가 나옵니다. 데몬·Studio 는 `SINCLAIR_IOS_XCTESTRUN` 으로 그 경로를 받아 `xcodebuild test-without-building` 으로 러너를 띄웁니다(토큰·포트는 `TEST_RUNNER_SINCLAIR_*` 환경변수).

실기기는 개발자 모드를 켜고 이 Mac 을 신뢰해야 합니다. 개인(무료) 팀 서명은 7일마다 다시 빌드해야 하고, 처음 설치 뒤 iPhone 설정 → 일반 → VPN 및 기기 관리에서 개발자 앱을 신뢰합니다.

### 시뮬레이터

`./build.sh --simulator` 로 한 번 빌드해 두면 켜져 있는 시뮬레이터가 iPhone 과 같은 기기 목록에 "iPhone 17 (시뮬레이터)" 처럼 나옵니다. 빌드는 실기기용과 따로 찾습니다(`SINCLAIR_IOS_SIM_XCTESTRUN`, 없으면 이 폴더의 산출물). 켜고 끄는 것은 Simulator 앱이나 `xcrun simctl boot` 로 합니다.

- Studio 는 늘 보여 줍니다. `sinclair-agent run`·`daemon` 은 실기기로 확인할 Run 을 시뮬레이터가 받지 않게 `--ios-simulators on` 일 때만, 또는 `--device <시뮬레이터 UDID>` 로 고른 것만 씁니다.
- 실제 iPhone 과 달리 `app.reset` 이 됩니다: 앱을 떠 두고 지운 뒤 다시 설치합니다(데이터·설정·권한이 처음으로, 키체인은 남음). 시스템 앱은 안 됩니다. 위치·마이크·연락처·캘린더·사진 권한은 미리 허용·거부할 수 있습니다.
- 실시간 화면은 없습니다(Studio 는 화면 사진으로 봅니다). 볼륨 버튼도 없습니다.
- 러너는 이 Mac 의 빈 포트를 그대로 엽니다. 요청마다 실행할 때 만든 토큰이 있어야 하지만, 같은 네트워크에서 포트 자체는 보입니다. macOS 방화벽이 연결 허용을 물을 수 있습니다.

## 확인

```bash
TEST_RUNNER_SINCLAIR_TOKEN=t xcodebuild test-without-building -xctestrun <경로> -destination id=<시뮬레이터 udid> &
node --experimental-transform-types packages/device-layer/scripts/ios-runner-check.ts --token t
```

설정 앱으로 ping·토큰 거부·앱 종료/실행·앞 화면 앱·트리·스냅샷·탭(push 화면)·뒤로 제스처·입력과 delete·잘못된 키 거부·홈 버튼을 차례로 확인합니다. 화면 글자는 출력하지 않습니다.

## 제약

- 설치되지 않은 앱을 activate 하면 XCUITest 가 1분 넘게 붙잡아 그동안 모든 요청이 밀립니다. 기기 안에서는 설치 여부를 알 수 없어(샌드박스) 호스트가 `xcrun devicectl device info apps` 로 먼저 거릅니다(`devicectlAppInstalled`).
- 앱은 백그라운드로 갈 때 화면 상태를 저장해 다음 실행에 복원합니다(실기 iOS 17). `terminate` 는 앞 화면이 아니면 먼저 앞으로 가져와 앞 화면인 채로 종료해, terminate → launch 가 처음 화면이 되게 합니다(그래서 백그라운드 앱의 종료는 잠깐 앱을 띄웁니다).
- 앞 화면 앱은 공개 API 로 물을 수 없어, 이 러너가 띄운 앱과 호스트가 준 후보(`POST /app/foreground` — devicectl 설치 목록) 중 앞에 있는 것으로 셉니다(없으면 홈 = `null`).
- 무료 팀 서명은 7일입니다. 만료 전에 다시 빌드하면 Xcode 가 아직 유효한 프로필을 그대로 써 만료일이 늘지 않습니다. 미리 늘리려면 `~/Library/Developer/Xcode/UserData/Provisioning Profiles` 에서 이 러너의 프로필(번들 접두로 확인)을 다른 곳으로 옮긴 뒤 빌드합니다. 데몬이 기동 때 만료일을 알리고, 만료되면 xcodebuild 를 띄우지 않고 다시 빌드하라고 실패합니다.
- 이름 있는 셀(목록 행)은 `button` 역할입니다(Android 의 클릭 가능한 행과 같게).
- `launch` 는 이미 떠 있으면 앞으로만 가져옵니다. 처음부터 시작하려면 호스트가 terminate 뒤 launch 합니다.
- XCUITest 는 동작마다 앱이 잠잠해지길 기다려 Android 보다 느립니다(앱 실행 수 초, 입력 수 초).
- 앱 위의 시스템 알림창은 `/dump`·`/snapshot` 의 `alert` 로 따로 줍니다(springboard 조회, 실기 약 80ms). 떠 있는 동안 `type`·`key` 는 409 입니다: 그대로 입력하면 XCUITest 가 알림창의 버튼을 스스로 누릅니다.
- 잠긴 iPhone 에서는 러너가 뜨지 않고 xcodebuild 는 풀릴 때까지 끝나지 않습니다. 호스트가 `xcrun devicectl device info lockState` 로 먼저 보고 바로 "iPhone 이 잠겨 있음" 으로 실패합니다(`devicectlLocked`). 풀면 30초 안의 기기 목록 읽기가 다시 띄웁니다. 자동 잠금을 '안 함' 으로 두면 잠기지 않습니다.
- 볼륨 버튼은 실기기에서만, 전원 버튼과 방향키는 지원하지 않습니다.
