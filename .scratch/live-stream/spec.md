# 실시간 화면: Studio 기기 패널을 동영상으로(Android H.264, 웹 CDP screencast)

지금 Studio 기기 패널은 0.5초마다 스냅샷(그림 + 화면 트리, 실기 1~2초)을 받아 화면이 끊기고 조작감이 느리다. 그림은 실시간 스트림으로, 트리는 따로 느리게 받는다.

## 결정 (2026-11-29, 사용자)

| 항목 | 결정 |
| --- | --- |
| 플랫폼 | **Android + 웹** 먼저. iPhone 은 지금처럼 스냅샷(macOS 화면 캡처 경로가 필요해 다음 묶음) |
| Android 방식 | **자체 서버**: 우리가 만든 기기 쪽 프로그램(app_process, 하드웨어 H.264). 시간 제한·권한 창 없음, 지연 수십 ms. reference 의 FSL 코드는 설계만 참고 |
| 트리 | **느리게 따로**: 스트림이 돌면 트리는 조작 뒤와 2초마다만. Inspector 하이라이트는 마지막 트리 기준 |

## 결정 (설계)

| 항목 | 결정 | 까닭 |
| --- | --- | --- |
| 기기 쪽 서버 | 헬퍼 APK 안의 `io.sinclair.helper.StreamServer`(main). `pm path` 로 APK 경로를 알아 `CLASSPATH=<apk> app_process / io.sinclair.helper.StreamServer <소켓> <최대 변> <비트레이트>` 로 shell 권한에서 띄운다. 물리 화면을 미러링하는 가상 디스플레이(Android 14+ `DisplayManager` 숨은 미러 API, 그 아래 `SurfaceControl.createDisplay` — 둘 다 리플렉션) → MediaCodec `video/avc`(surface 입력, 화면이 멈추면 마지막 프레임을 10번 더 내고 조용하다 — 07) → `LocalServerSocket`(abstract) 한 연결 | 따로 빌드·설치할 것이 없다(헬퍼 APK 가 이미 설치·갱신된다). 접근성 서비스와 무관 |
| 프레임 형식 | 소켓·HTTP 공통 바이너리: `[종류 u8][플래그 u8][길이 u32 BE][본문]`. 종류 1 = 설정(JSON: codec·영상 폭·높이·기기 폭·높이), 2 = H.264(Annex B, 플래그 1 = 키프레임), 3 = JPEG(웹). 화면이 돌면(회전) 설정을 다시 보내고 키프레임부터 | 한 형식으로 Android·웹·daemon·own 을 같은 렌더러 코드가 받는다 |
| 호스트 | device-layer `AndroidBackend.stream(deviceId, opts)` → 프레임 AsyncIterable + close(서버 프로세스·소켓 정리). 디바이스 RPC HTTP 서버에 `GET /stream/:deviceId`(토큰) — 데몬이 기기를 가진 경우에도 Studio 가 받는다 | USB 는 한 프로세스만(ADR 0005) |
| Studio 중계 | 작업 프로세스가 로컬 HTTP(127.0.0.1, 한 번 쓰는 토큰)로 스트림을 연다: Android 는 디바이스 RPC 스트림을 그대로, 웹 기기는 CDP `Page.startScreencast`(JPEG)를 같은 형식으로. 렌더러는 IPC 로 주소를 받아 fetch 스트림을 읽는다 | 작업 프로세스 ↔ 메인 IPC 는 JSON 이라 동영상을 싣지 않는다 |
| 렌더러 | `LiveScreen`: H.264 는 WebCodecs `VideoDecoder`(Annex B) → canvas, JPEG 는 `createImageBitmap` → canvas. 좌표는 설정의 기기 크기로(영상이 줄어 있어도 탭은 기기 픽셀). 스트림이 끊기거나 못 열면 스냅샷으로 돌아가고, Android 는 스스로 다시 잇는다(07) | 기존 패널 조작·하이라이트를 그대로 |
| 기기 줄 양보 | 세션·테스트 실행 중에도 스트림은 돈다(그림만, 기기 RPC 줄을 쓰지 않는다 — 별도 adb 스트림). 트리 폴링만 지금 규칙대로 멈춘다 | 실행을 보며 디버깅 |

## 범위 밖

녹화(파일 저장), 오디오, 여러 패널 동시 스트림, Console 라이브 뷰.

## 티켓

`issues/` — 01 기기 쪽 StreamServer + device-layer `stream()`(실기) → 02 디바이스 RPC HTTP `/stream` → 03 Studio 작업 프로세스 중계 + 웹 screencast → 04 렌더러 LiveScreen·패널 연결·트리 느리게 → 05 verify-studio(웹 라이브, 실기 Android) → 06 iPhone(macOS 화면 캡처 JPEG, Swift 도구 `ios-screen`, 카메라 권한·ad-hoc 서명) → 07 멈춘 화면에서 끊기지 않기·끊기면 다시 잇기 → 08 데몬만 다시 켜도 이어지기·CLI 설치본의 iPhone 도구.
