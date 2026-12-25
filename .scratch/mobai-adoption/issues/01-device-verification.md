# 01: 실기기 확인

**What to build:** 도입한 엔진 동작을 Android·iPhone 에서 확인한다. 도입 때 연결된 기기가 없어 페이크 백엔드로만 확인했다.

**Blocked by:** None

**Status:** iPhone 완료(iOS 17.6.1 엔진 동작, iOS 18.7.13 Studio 종단 27/27), Android 완료(SM-F956N Android 17, Studio 종단 27/27), 직접 USB 포함

- [ ] check/uncheck: 설정 앱 스위치, 상태가 늦게 바뀌는 경우
- [ ] 느린 스와이프에 관성이 없는지, `scroll_to`·`scrollIntoView` 가 지나치지 않는지
- [ ] `app.openUrl` Android 딥링크, iOS 지원 여부(안 되면 devicectl payload-url 또는 XCUIApplication.open)
- [ ] 배치 입력 중 키보드가 다음 칸을 가릴 때
- [ ] 로딩이 0.5초 넘게 그대로 보이는 화면(스피너)에서 `scrollIntoView` 가 앞쪽을 지나치는지
- [ ] iPhone 에서 Studio 테스트 실행의 앱 노트: 트리에 앱 id 가 없어 지금은 실리지 않는다(세션과 노드 실행은 실림)

## Comments

- 2026-12-25 iPhone XS Max iOS 17.6.1(설정 앱, 러너 0.2.0 다시 빌드):
  - check/uncheck('동작 줄이기'): 바뀜, 같은 상태면 탭 0회, 원래대로 되돌림.
  - 느린 스와이프: 손가락 1612px 에 내용 1552px, 1초 뒤 추가 이동 0(관성 없음). 보통 스크롤은 2150px 에 4668px(화면 약 1.7개) — issues/02.
  - 찾은 결함과 고침: 내비게이션 바 밑의 행을 보인다고 봄(`clearSpan`), 화면 밖 노드의 좌표를 그대로 탭(먼저 화면 안으로), 배치의 덮개 검사가 iOS 키보드의 투명한 묶음을 덮개로 셈(`layersAt`).
  - `app.openUrl`: 러너 `POST /url`(`XCUIDevice.system.open`, iOS 16.4+). https → Safari 와 그 화면 트리, 맡은 앱이 없으면 unsupported-action.
  - 배치 입력 두 칸: 한 번의 호출로 둘 다 들어감.
  - 실시간 화면을 켜고 끌 때마다 USB 가 0.1~0.4초 끊겼다 새 usbmux 기기 번호로 붙고, 떠 있던 xcodebuild 러너가 몇 초 뒤 죽는다. ios-backend 가 번호가 바뀌면 러너를 새로 띄우고, 그 순간 끊긴 호출은 화면 읽기·앱 실행·종료만 한 번 다시 한다(탭·입력은 하지 않음).
  - Studio 종단(`verify-studio --device --platform ios`) 25/27. 실패 1: 확인 스크립트가 control-plane 에 `--console-dir` 을 주지 않음(고침, 다시 돌리지 못함). 실패 2: 결정적 테스트의 탭이 iOS 자동 업데이트 창에 가림(`.scratch/ios-backend/issues/07-system-alert.md`). 폰이 업데이트로 빠져 다시 돌리지 못했다.
  - 폰이 iOS 18.7.13 으로 올라간 뒤 종단을 두 번 시도했으나 시작하지 못함(0/1): 처음은 Xcode 기기 준비 중("Device is busy"), 다음은 화면 잠금. 증거 파일은 17.6.1 의 25/27 결과로 되돌려 둠. iOS 18 에서는 아직 아무것도 확인하지 못했다.
- [x] 잠긴 iPhone 에서 러너를 띄우면 120초 뒤 "socket hang up" 으로 끝난다. xcodebuild 는 바로 "Unlock … to Continue" 를 찍으니 그 줄을 사유로 올리고 일찍 끝낸다
- 2026-12-25 iOS 18.7.13, 잠금 해제 뒤 Studio 종단 27/27(세션·내보내기·데몬 Cycle·녹화 재생 모델 0회). 그 앞 실행은 25/26 에서 중단: USB 가 다시 붙은 직후 xcodebuild 가 "기기를 찾지 못함" 으로 끝남 → 다시 붙은 지 30초 안이면 조금 뒤 다시 띄운다(최대 3번, 단위 테스트로 확인. 통과한 실행에서는 이 경로가 나오지 않았다).
- 2026-12-25 Android Galaxy Z Fold6(SM-F956N, Android 17), 펼친 상태, adb 서버 경유(MobAI 앱이 adb 서버를 계속 다시 띄워 직접 연결 불가):
  - 찾은 결함과 고침(헬퍼 0.2.1): 펼친 화면에서 설정 앱이 창 둘로 나란히 뜨는데 활성 창만 읽어 오른쪽 창이 트리에서 빠졌다. 같은 앱의 겹치지 않는 창을 함께 읽는다(`TreeDumper.sideBySide`). 트리 폭 742 → 1856, 오른쪽 스위치가 보임.
  - 확인한 것: 헬퍼 갱신(0.2.0 → 0.2.1), 다른 앱의 접근성 서비스 유지, 설정 다시 시작, 글자로 탭.
  - 찾은 결함과 고침(헬퍼 0.2.2): Samsung Freecess 가 백그라운드 헬퍼를 몇 초 만에 얼려, 언 포트에 연결하던 adbd 가 2분 넘게 멈추고 기기의 모든 adb 가 막혔다(logcat `FZ : io.sinclair.helper` 뒤 `failed to connect to socket 'tcp:38300'`). 온보딩이 `cmd deviceidle whitelist +io.sinclair.helper` 로 뺀다(logcat `skipping freeze`), 대기열 8 → 128.
  - 찾은 결함과 고침: 맡은 앱이 없는 URL 에 이 기기의 `am` 은 종료 코드 1 이라 기기 고장으로 분류됐다. 출력을 먼저 본다. 단위 테스트로 확인, 실기 재확인 전.
  - 느린 스와이프: 손가락 1296px 에 내용 1511px, 1초 뒤 추가 이동 0. 보통 스크롤은 1728px 에 1508px, 추가 0. `openUrl` https → Chrome 이 앞 화면.
  - 창이 나란히 있을 때 `scrollIntoView` 기본은 큰 창(오른쪽)만 민다. 왼쪽은 `container` 로 지정한다(실기 확인 전).
  - check/uncheck('편안하게 화면 보기', 원래대로 되돌림), 2.5초 뒤 채워지는 목록에서 `scrollIntoView`, 맡은 앱 없는 URL → unsupported-action: 통과.
  - 찾은 결함과 고침: 둘째 칸의 글자가 첫 칸에 붙음(Chrome 은 탭 뒤 포커스가 늦게 옮겨 온다) → `focusField` 가 포커스가 떠날 때까지 기다리고, 남아 있으면 보내지 않고 실패. 두 칸 배치 3/3 통과. 둘째 칸이 키보드에 가리면 실행하지 않고 모델에 알림(설계대로).
  - 찾은 결함과 고침: 목록 위에 떠 있는 검색 막대에서 스와이프를 시작해 목록이 움직이지 않음 → `openSpan`.
  - 찾은 결함과 고침: 에이전트 스크롤이 관성으로 한 화면 넘게 지나쳐 목표 행이 끝내 안 보임(20턴 실패) → 느린 스크롤(4턴 성공, issues/02).
  - 찾은 결함과 고침: Studio 결정적 내보내기가 이름 없는 행을 TODO 로, 스크롤을 주석으로 남김 → 행 안의 고유한 글자, `scrollIntoView()`.
  - Studio 종단 27/27. 데몬은 임시 훅으로 adb 서버를 거쳤다(MobAI 가 USB 를 잡고 있음). 직접 USB 연결은 이 기기에서 확인하지 못했다.
  - 포커스·떠 있는 요소·에이전트 스크롤 변경 뒤 iPhone(iOS 18.7.13) 재확인: Studio 종단 27/27, 배치 두 칸, 바 밑 행. "Xcode 가 아직 기기를 못 찾음 → 다시 띄움" 경로도 이 실행에서 나와 회복했다.
  - iOS 18 설정 앱은 화면 밖 행을 트리에 넣지 않는다(iOS 17.6 은 넣었다). 화면 밖 대상은 바로 탭하지 말고 `scrollIntoView()` 로 찾는다.
  - 직접 USB(adb 서버 없음, 임시 훅 없음): Studio 종단 27/27, 40초 쉰 뒤 화면 읽기 0.2초(헬퍼가 얼지 않음). 증거 `evidence/verify-studio-android-fold6.json`.
  - 찾은 결함과 고침: 이 폰은 새 프로세스의 첫 연결이 열자마자 끊긴다(0xE00002ED, 매번). 데몬이 약 6초 offline 으로 보고했다 → 끊김이면 바로 다시 열고, 그 사이 USB 목록에서 사라지면 약 2초까지 기다린다(`android-backend.ts` `probe`).
  - 실시간 화면(verify-live, 직접 모드) 5/5. 확인 스크립트가 펼친 화면의 위아래 여백에서 드래그하던 것을 고침.
  - 남은 관찰: 폰의 USB 디버깅 인터페이스가 하루에 두 번 사라졌다. 원인 미확인.
- 2026-12-25 잠긴 iPhone(iOS 18.7.13) 실기: 띄우기 전에 `devicectl device info lockState` 로 보고 0.24초 만에 "iPhone 이 잠겨 있음" 으로 실패. 그 확인을 끄면 xcodebuild 의 "Unlock … to Continue" 줄로 15.7초 만에 같은 사유. Fleet 은 "화면 잠김" 으로 후보에서 뺀다(단위 테스트).
  - [x] 풀면 기기 목록 읽기가 러너를 다시 띄운다: 실기에서 풀림 감지 뒤 9초 만에 ready.
