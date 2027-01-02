# iPhone 실시간 화면

**What to build:** iPhone 도 기기 패널 실시간 화면. 기기 쪽 코드 없이 macOS 의 화면 캡처 장치(QuickTime 과 같은 길 — CoreMediaIO `AllowScreenCaptureDevices` 뒤 AVFoundation `.external`/`.muxed`)를 Swift 도구 `packages/device-layer/ios-screen`(`sinclair-ios-screen <UDID> [maxSize] [fps]`)가 읽어 표준 출력에 protocol stream-frames(설정 jpeg + JPEG)로 낸다. device-layer `spawnIosScreen` 이 띄우고 iOS 백엔드 `stream()` 이 쓴다. 캡처 원본 픽셀 = iOS 트리·탭 좌표라 설정의 기기 크기가 그대로 맞다.

**Acceptance:** 실기 iPhone 에서 Studio(리포·리포 밖 설치본) 기기 패널이 실시간 화면을 그린다. 첫 프레임 전 실패는 그 사유로(503 + 사유, 패널은 스냅샷으로).

**Status:** done (2026-11-29)

**결정·발견:**
- 카메라 권한(TCC)은 '책임 앱' 에 묻는다 — 작업 프로세스·도구는 Studio 의 권한을 쓴다. 터미널·에이전트 데몬이 띄운 프로세스는 창을 못 띄운다 → verify-live `--platform ios` 는 LaunchServices(`open -n -a`)로 띄우고 DevTools 포트로 붙는다.
- **서명이 전혀 없는 앱은 macOS 가 묻지도 않고 거부한다(시스템 설정 목록에도 없다).** 배포판 Electron·`identity: null` 설치본이 그랬다 → 개발용 Electron 은 `scripts/sign-dev-electron.mjs`(Studio `dev`·verify-live 가 부름), 설치본은 electron-builder `afterPack` 에서 ad-hoc 서명(`adhocSignApp`), Info.plist `NSCameraUsageDescription`. 도구도 build.sh 가 ad-hoc 서명.
- 권한 창을 기다리는 동안 도구는 표지 줄(`PERMISSION_WAIT_MARK`)을 내고, 호스트는 그동안 15초 끊김 판정 대신 5분까지 기다린다.
- 오류 문구에서 기기 이름(소유자 이름)을 빼고 UDID 는 끝 4자리만.
- 설치본: `Resources/ios-screen/sinclair-ios-screen`(아키텍처별 swiftc, macOS 14+), 작업 프로세스는 `SINCLAIR_IOS_SCREEN`, Studio 안 CLI 데몬은 `SINCLAIR_RESOURCES_DIR/ios-screen`.
- 곁가지 고침: 실시간 화면 01 이후 `helper-apk.ts` 가 device-layer 전체를 끌어와 `pnpm dist`·`dist:studio` 가 plain Node 에서 import 실패 → 상수 모듈 `helper-version.ts`(테스트 `dist-scripts-load`).

**결과:** 실기 iPhone XS Max(iOS 17) — 리포 Studio verify-live `--platform ios` 3/3(13 fps, 첫 프레임 4.8초), 리포 밖 설치본(x64) 3/3(13.5 fps, 4.4초). 증거 `evidence/verify-live-ios-latest.json`·`verify-live-ios-installed-latest.json`. 개인 iPhone 이라 조작 지연은 재지 않음.

**미룸:** CLI zip 설치본(Studio 없는 머신)의 ios-screen 동봉(08 에서 함), iPhone 조작 반영 지연 측정(테스트용 iPhone 으로), H.264 전환(지금 JPEG 13 fps 로 충분).

스펙: .scratch/live-stream/spec.md
