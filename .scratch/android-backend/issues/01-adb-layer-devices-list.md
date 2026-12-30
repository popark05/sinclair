# 01: USB로 연결된 Android 기기가 devices.list에 나온다

**What to build:** 사용자가 Android 기기를 USB로 꽂으면 디바이스 레이어의 `devices.list`에 그 기기가 `device` / `unauthorized` / `offline` 상태와 모델·OS 버전과 함께 나오고, `device.info`로 하나를 조회할 수 있다. adb 바이너리나 adb 서버 없이 직접 USB 연결로 동작한다.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] EverMock의 direct ADB 레이어(dadb 포트)와 `test/main/adb`의 페이크(fake-android, fake-usb, fake-adb-server)가 `packages/device-layer`로 이식되고 NOTICE(Apache-2.0)가 함께 옮겨진다
- [x] `usb` 의존성과 타깃별 node-usb 바이너리 fetch 스크립트가 워크스페이스에 들어오고 `pnpm install` 후 `pnpm check`가 통과한다
- [x] `AndroidBackend`가 `DeviceBackend`의 `listDevices`/`info`를 구현하고, 페이크 하네스 테스트로 세 상태를 검증한다
- [x] 프리팩터: 디스패처의 기기 탐색이 호출마다 `listDevices`를 돌지 않도록 백엔드가 기기 조회를 캐시한다(USB 열거는 느리다)
- [x] 실기기 테스트(`ADB_TEST_USB=1` 류 opt-in)로 Samsung 등 실제 기기가 `devices.list`에 나온다
- [x] `verify-device-layer`의 `serve.ts`에 실백엔드 모드가 추가되고 `features/rpc-methods.md`가 실기기 기준으로 갱신된다

## Comments

- 2026-11-07: 이식·백엔드·캐시·serve.ts 실기기 모드 완료(커밋 e7e633b, bcc26c1 이후). 실기기 항목은 기기가 연결되지 않아 미검증. 실행: `adb kill-server && SINCLAIR_TEST_USB=1 npx vitest run packages/device-layer/test/android-backend.device.test.ts`.
- 2026-11-07 09:47: 실기기(USB)에서 `SINCLAIR_TEST_USB=1` 테스트 통과(1 passed, 486ms). 티켓 완료.
- 2026-12-30: 다시 켠 Studio 가 이미 허용한 폰에서 'USB 디버깅을 허용해 주세요' 에 멈추는 일(5번 중 2번, 실기 SM-F936N). 앞 작업 프로세스가 화면 데이터를 받다 끝나면 본문 조각이 남고, 새 연결이 그것을 헤더로 읽어 엉뚱한 길이를 기다렸다. 그동안의 상태는 '아직 모름' 인데 처음 값이 `unauthorized` 라 허용하라고 했다. 연결 상태에 `connecting` 을 더하고, 닫기·버리기·핸드셰이크를 고쳤다. 가짜 기기로 확인했다.
- 2026-12-30: 고친 것을 실기에서 28번 다시 켜니 허용 안내는 나오지 않았고 18번 연결됐다. 정상 종료한 뒤에 자주 막혔다(13번 중 5번만 연결). 끄는 Studio 의 하던 일(헬퍼 대신 shell 로 보내는 입력, 실시간 화면 정리)이 닫힌 연결을 다시 열고, 그 첫 메시지를 반만 보낸 채 프로세스가 끝났다. 폰은 나머지를 기다리며 새 Studio 의 인사를 삼켰다. 끝낸 연결은 다시 열지 않고(`Dadb.dispose`), 보내던 메시지는 끝까지 보내고 닫는다. 강제 종료처럼 막을 수 없을 때는 2초 동안 답이 없으면 다시 말을 걸고, 폰이 USB 를 다시 붙이면 0.05초 간격으로 보다가 붙는다. adb server 가 먼저 잡으면 그렇다고 말하고 약 1분 동안 다시 본다. 실기에서 아직 돌리지 않았다: 정상 종료(실시간 화면이 움직이는 중, 아닐 때), 앱만 강제 종료, 작업 프로세스까지 강제 종료를 각각 여러 번.
