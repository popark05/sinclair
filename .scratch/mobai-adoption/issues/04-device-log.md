# 04: 실패에 기기 로그·크래시 붙이기

**What to build:** 실패 시도에 앱 로그와 크래시를 아티팩트로 남긴다.

**Blocked by:** None

**Status:** done

- [x] 계약: `device.logs`(앱·`sinceMs`), 엔진 `diagnostics`, `attempt.finished.appCrash`
- [x] Android logcat(앱 uid, 시도 시간 구간), 크래시 버퍼, 응답 없음
- [x] iOS 크래시 기록(`devicectl`) — 앱 로그는 읽을 길이 없다
- [x] 비밀값·개인정보 가림과 크기 상한
- [x] Console 케이스 상세: 크래시 한 줄과 로그 링크
- [x] 실기 iPhone(iOS 18.7): 죽은 자리·스택, CLI → control-plane 업로드까지
- [x] 실기 Android(Z Fold6, Android 17), 앱 로그는 CLI → control-plane 업로드까지: `adb kill-server; SINCLAIR_TEST_USB=1 npx vitest run packages/device-layer/test/android-app-logs.device.test.ts`

## 실기에서 안 것 (iPhone XS Max, iOS 18.7)

- 크래시 기록은 앱이 죽고 약 4초 뒤에 생긴다. 목록 읽기 0.4~2초, 파일 받기 0.4초.
- Swift `fatalError` 의 글은 기록에 없다. 그래서 요약에 앱 코드의 첫 자리(`자리 …`)를 넣는다.
- Android 17 은 이벤트 `am_crash` 에 PID 를 사용자 번호보다 먼저 쓴다(태그 정의와 반대). 한쪽만 보면 같은 크래시를 두 번 센다.
- Android 읽기는 약 0.5초.

## 남긴 것

- 탐색(explore)의 발견에는 붙이지 않는다.
- Issue 묶음은 그대로 errorCode + 실패 스텝이다. 같은 크래시가 다른 스텝에서 나면 따로 묶인다.
- iOS 구간은 Mac 과 iPhone 의 시계가 맞다고 본다.
