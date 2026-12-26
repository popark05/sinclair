# 01: 턴 시간 분해

**What to build:** act 의 턴마다 관찰·모델·안전망·실행에 쓴 시간과 화면 읽기 횟수를 트레이스에 남긴다. 어느 쪽이 느린지 모르는 채 고치지 않기 위해서다.

**Blocked by:** None

**Status:** 완료(2026-12-26)

- [x] protocol 계약 테스트 먼저: 트레이스 턴의 선택 필드(단계별 ms, 읽기 횟수). 없는 옛 트레이스도 그대로 읽힘
- [x] `packages/agent/src/loop.ts` 에서 단계별로 잰다. 읽기 횟수는 엔진이 센다(`mobile-engine.ts`, `web-engine.ts`)
- [x] 고정 시계·FakeEngine 테스트. 동작은 바뀌지 않는다(기존 agent·runner 테스트 통과)
- [x] 실기 Android·iPhone 에서 같은 act 를 5번씩, 단계별 중앙값 표를 `evidence/` 에. 모델 비중이 70% 이상이면 09 를 03 보다 먼저 한다

## Comments

- 2026-12-25: 계측 구현. 트레이스 턴의 선택 필드 `timing`(`observeMs`·`modelMs`·`guardMs`·`performMs`·`reads`), 엔진 계약의 선택 메서드 `screenReads()`(모바일·웹). 루프는 `ActResult.timings` 에 따로 담는다: 턴 기록(`history`)은 모델에 가므로 섞지 않는다. 타입체크 통과, 테스트 1895 통과·57 건너뜀(실기기·실호출 등).
- 트레이스 검증은 닫힌 검사라, 옛 Console·Studio 는 `timing` 이 든 새 트레이스를 열지 못한다. **control-plane(Console)과 Studio 를 runner-agent 보다 먼저 올린다.**
- 답을 기다리다 시간 한도로 끝난 마지막 요청은 턴 기록이 없어 시간도 남지 않는다.
- 실기 측정은 못 했다: 연결된 Android 없음, iPhone 은 `unavailable`.
- 2026-12-25 iPhone 측정(iPhone XS Max, iOS 18.7, Sonnet 5.5 medium, 녹화 끔): 설정 > 일반 > 정보 열기 5/5 통과, act 중앙값 12.9초. 비중은 모델 34%, 실행 48%, 안전망 9%, 관찰 9%. 성공한 탭(10번) 중앙값: 모델 1.3초, 실행 3.1초, 안전망 0.6초, 관찰 0.4초, 읽기 6~7회. 모델이 70% 미만이라 03 을 09 보다 먼저 한다. 화면이 단순한 과제 하나의 값이다. 증거 `evidence/01-timing-ios-latest.json`, 스크립트 `bench/run.sh`.
- 첫 두 번은 러너가 "Timed out while enabling automation mode" 로 못 떴다. 사용자가 폰을 확인한 뒤에는 떴다(무엇을 바꿨는지는 확인하지 못함).
- Android 는 아직: USB 에 ADB 인터페이스가 없다(USB 디버깅이 꺼진 상태).
- 2026-12-26 Android 측정(Galaxy Z Fold4 SM-F936N, Android 16, 같은 모델 설정, 녹화 끔): 설정 > 휴대전화 정보 > 소프트웨어 정보 열기 5/5 통과, act 중앙값 19.6초. 비중은 실행 55%, 모델 44%, 안전망 1%, 관찰 1% 미만. iPhone 과 과제가 달라 두 기기의 총시간은 비교하지 않는다. 증거 `evidence/01-timing-android-latest.json`.
  - `scroll_to` 한 번이 9.2~9.4초(4번 밀기, 읽기 32~33회)로 act 의 약 절반 → 티켓 11.
  - 성공한 탭은 중앙값 실행 0.7초, 관찰 0.02초. 화면 읽기가 싸서 03 의 이득은 Android 에서 거의 없다(iPhone 은 탭마다 약 0.4~0.6초로 추정).
  - 5번 중 4번은 화면 전환 뒤 고른 탭을 안전망이 거부했다(대상 버튼이 실행 직전 화면에서 사라짐). 모델 호출이 하나씩 더 들었다. 늦게 바뀌는 화면으로 보이며, 04 의 관찰 재사용이 이것을 늘리지 않는지 봐야 한다.
