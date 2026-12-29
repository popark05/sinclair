# Studio 작업 프로세스 중계 + 웹 screencast

**What to build:** 작업 프로세스 로컬 스트림 서버(토큰), Android 는 디바이스 RPC /stream 중계, 웹 기기는 CDP screencast JPEG 를 같은 형식으로. IPC stream-open.

**Acceptance:** 웹 기기 실제 Chromium 으로 JPEG 프레임, 가짜 디바이스 RPC 스트림 중계 테스트.

**Status:** done (2026-11-29)

**결과:** engine-web `screencast`(CDP JPEG, 탭이 바뀌어도 이어짐), Studio 웹 기기 `openStream`(설정 jpeg + JPEG, 늦으면 옛 프레임 버림), `DeviceConnection.openStream`(데몬 모드 = 데몬 /stream HTTP, 직접 모드 = 자기 디스패처), 작업 프로세스 `live-server`(127.0.0.1·토큰·/live/:deviceId), IPC `stream-open`·`liveUrl`, 렌더러 CSP connect-src 127.0.0.1. 테스트 live-stream 2(데몬·직접), 웹 기기 스트림(실제 Chrome).

스펙: .scratch/live-stream/spec.md

**뒤에 고침(2026-12-29):** 웹 기기 스트림 테스트가 GitHub Actions(Linux, Chrome 158)에서 30초 제한에 걸렸다. 앱이 아니라 테스트 탓이었다: 한 화면에 다 들어가는 로그인 화면을 밀어 그림이 그대로였고, 바뀐 그림이 없으면 프레임도 오지 않는다. 화면별로 10번씩 재니 로그인 화면은 매번 1장, 긴 화면은 매번 3장이었다. 테스트를 긴 화면으로 바꿨다.
