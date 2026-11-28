# 12: 실기기 증명 — gap·gone·바뀌는 글자(08~11)

**Status:** done (부분: gap 녹화 판정은 실기기 미재현)

실기기 SM-N981N(Android 13, 직접 USB, 헬퍼 ready), 실제 모델 claude-sonnet-5-5, control-plane SQLite + 데몬(`--engine mobile`). 증거 `evidence/12-device-latest.json`, 재현 스크립트 `device-proof/`(up.sh → round.sh → down.sh, 테스트 파일은 `device-proof/tests/`). 정책 `exact/6` 으로 실행.

- [x] r1 YouTube 검색 녹화(라이브): 모델 5회, 통과. 항목 = tap 검색 · type · submit, 입력값은 목표에 적힌 검색어라 gap 이 아님, `end.gone`(홈 화면의 `YouTube`·`알림`·`검색`) 기록.
- [x] r2·r3·r5 재생: act `replayed` 모델 0회(재생 3/3), assert 만 모델 1회. 새 정책(gone·바뀌는 글자)이 실기기 재생을 깨지 않는다.
- [x] r4 gap 항목 재생 → 이어받기 → 재녹화: YouTube 항목을 '검색어 입력 앞(tap 검색 1개)에서 끊긴 gap 항목'으로 **직접 저장(합성)** 한 뒤 실행 → `재생 1/1 뒤 이어받음(이번 실행의 값이 필요함(minted-token))` → 에이전트가 type·submit → 통과, 항목이 gap 없는 3액션으로 다시 녹화됨.
- [x] gap 을 실기기에서 **녹화** 하는 것은 아래 "Android gap 실기기 재현" 절에서 재현했다(YouTube 검색 기록). 이 줄 아래는 처음 시도한 설정 앱 시나리오의 기록: 3종(날짜·모델 번호·첫 메뉴 이름)을 시도했으나 에이전트가 삼성 설정 메뉴(계정 화면 등)를 오가다 턴을 소진/막힘(`blocked`·턴 한도 20). 이번 변경과 무관한 에이전트 길 찾기 문제. 판정은 단위·통합 테스트로만 덮여 있다.

## 실기기에서 찾은 결함

- 재녹화된 `end.gone` 에 알림 배지 개수 `알림, 9+` 가 들어갔다(`isVolatileLabel` 이 한 자리+`+` 를 못 거름) → 실패 테스트 먼저(`알림, 9+`·`알림, 3`·`채팅 (2)`·`메시지 5+`; 정적 라벨 `Wi-Fi 6 설정`·`알림 설정` 은 통과) → 고침, 정책 `exact/7`.

## 관찰(고치지 않음)

- 재녹화 anchor 에 자동재생 미리보기 컨트롤(`재생 오디오를 음소거하거나…`)·`자막` 이 들어간다: 과반 규칙이 흡수해 재생은 통과했다. 영상 하위 노드 제외는 07 의 남은 개선 후보와 같다.
- 데몬 종료 시 런처 셸에 보낸 SIGTERM 이 자식 node 로 전달되지 않아 프로세스가 남았다(수동 kill). `down.sh` 가 런처 pid 만 건드린다 — 스크립트 문제인지 데몬 런처의 신호 전달 문제인지 가려 보지 않았다.
- 보안 잠금 기기는 데몬이 풀지 않는다(의도): 증명 전에 사람이 풀어야 한다.

## iPhone (2026-11-28)

iPhone XS Max(iPhone11,6, iOS 17.6.1, USB), XCUITest 러너(서명 만료로 `build.sh` 다시 빌드 → 12/05 까지), 실제 모델 claude-sonnet-5-5, 정책 `exact/7`. 증거 `evidence/12-device-ios-latest.json`, 테스트 `device-proof/tests-ios/`.

- [x] r2 설정 > 일반 > 정보 열기 녹화(라이브): 모델 3회, 통과, 항목 = tap 일반 · tap 정보.
- [x] r3·r5 재생: act `replayed` 모델 0회(재생 2/2, 약 11.5초), assert 만 모델 1회.
- [x] r4 gap 항목(첫 탭 뒤에서 끊긴 합성 항목) 재생 → `재생 1/1 뒤 이어받음(이번 실행의 값이 필요함(minted-token))` → 에이전트가 tap 정보 → 통과 → 전체 2액션으로 재녹화. iOS 에서도 Android 와 같은 경로.
- [ ] gap 을 iPhone 에서 **녹화** 하는 것은 미재현. 시나리오 둘(검색창에 "배터리" 입력, 정보 화면 모델 이름을 검색창에 옮겨 적기)은 실패했다: 이 iPhone 설정 첫 화면에는 검색창이 보이지 않아(당겨야 나타남) 에이전트가 입력을 반복하다 act 시간 한도 120초/반복 고리로 끝났다 — 시나리오 문제. 실패 화면 트리는 129·486노드로 정상(러너 문제 아님).
- 실기기에서 찾아 고친 결함: `gone` 에 설정 화면의 배지 숫자 `2`·`1` 이 들어감(숫자만 있는 라벨을 못 거름) → 실패 테스트 먼저 → 고침, 정책 `exact/8`.
- 사전 준비에서 알게 된 것: (1) 무료 팀 프로파일이 7일이라 만료(11/22)되어 `build.sh --team H63LM2BRWQ --device <hardware UDID> --bundle-prefix dev.sinclair.tbrwq` 로 다시 빌드해야 했다. (2) 데몬은 USB(usbmux)만 본다 — devicectl 에 `available` 이어도 연결이 `localNetwork`(Wi-Fi) 면 fleet 에 안 올라온다. (3) 아이폰에 YouTube 가 없어 기본 설정 앱으로 시나리오를 잡았다.
- 데몬 SIGTERM 뒤 `xcodebuild test-without-building`(러너)이 남아 수동으로 종료했다. 데몬이 iOS 러너 자식을 닫지 않는 것으로 보인다 — 고치지 않았고, 원인은 확인하지 않았다.

## Android gap 실기기 재현 (2026-11-28, 정책 `exact/8`)

YouTube 검색 기록 맨 위 항목(목표에는 값이 없고 화면에만 보임)을 검색창에 옮겨 적는 시나리오. 증거 `evidence/12-device-gap-latest.json`, 테스트 `device-proof/tests-gap/`, 턴별 진단 `device-proof/diag-handoff.ts`(`apps/runner-agent/` 안에 복사해 `node --experimental-transform-types` 로 실행).

- [x] r1·r3 **gap 녹화**: 에이전트가 기록에서 읽은 값을 입력 → 항목 = `tap 검색` 1개 + `gap: whole-node`, 끝 anchor·gone 비어 있음, **입력값은 저장소에 없다**. 08 의 판정이 실기기에서 처음으로 자연스럽게 동작했다.
- [x] r2b·r4 **재생**: `tap 검색` 1개만 하고 `재생 1/1 뒤 이어받음(이번 실행의 값이 필요함(whole-node))`. 기록 맨 위를 `다큐멘터리`로 바꾼 뒤에도 옛 값 `florence guerin 영화`는 입력되지 않았고, 에이전트가 새 값을 올바르게 읽어 입력했다(진단 턴 0).
- [ ] 이어받은 act 가 **끝까지 가지 못했다**: 입력이 반영된 것을 보고도 `done` 대신 `@e9`(입력 뒤에는 '지우기' 버튼)를 눌러 지우고 다시 입력하는 것을 반복 → 반복 고리 Incident 로 실패 → 재생에 쓴 항목은 설계대로 삭제. 진단에서 **접두부 안내가 없어도 같은 반복**이라 캐시·gap·이어받기 안내의 문제가 아니라 이 화면에서의 에이전트(모델) 행동 문제다. 원인은 모델이 `done` 을 부르지 않는 이유를 보지 못해 가려내지 못했다(턴별 근거 텍스트가 없다).
- 부수 발견: 이름만 있는 Cycle 타깃(`android`)은 어떤 기기든 받는다 — iPhone 이 후보일 때 iPhone 이 임대되어 "설치되지 않은 앱" 으로 막혔다. 기기 플랫폼을 가리려면 `{id, platform}` 조건 타깃을 쓴다(제품 동작이며 이번에 고치지 않았다).
