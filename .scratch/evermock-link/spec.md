# EverMock 연결: 앱이 보낸 요청으로 판정하기

목적: 테스트가 화면이 아니라 앱이 실제로 보낸 요청(명령 값)과 서버 응답 코드로 판정한다. Kia 북미 QA판처럼 푸시·상태가 늦거나 어긋나는 검증계에서 필요하다.

## 결정(2026-12-27)

- **Sinclair 가 Android USB 를 맡고, EverMock 은 프록시와 기록만 맡는다**(ADR 0002). 기기의 통신은 Sinclair 의 USB 연결 위 터널(`adb reverse`)로 EverMock 에 닿는다. PC 만 회사망에 있으면 되고 폰은 VPN(F5)을 끈다.
- 사용자가 켜고 끄는 설정은 두지 않는다. EverMock 의 로컬 제어 API 로 세션을 시작하면 EverMock 이 USB 를 놓고, 끝나거나 30초 동안 연장이 없으면 되찾는다.
- 토큰·쿠키·PIN·API 키는 EverMock 이 내보내기 전에 지운다. 형식을 모르는 본문은 내용을 뺀다.
- **Sinclair 는 USB 를 열거하기 전에 먼저 세션을 요청한다.** macOS 에서는 두 프로세스가 같은 ADB 인터페이스를 함께 열 수 있어, 겹치면 서로의 데이터를 빼앗는다(깨진 ADB 헤더). 실기에서 그 순간 EverMock 이 node-usb 안에서 죽었다(SIGTRAP).

## 실기 확인(SM-F936N, 회사망 밖)

| 확인 | 결과 |
|---|---|
| 터널로 19.2MB/s 를 보내는 동안 화면 읽기 | 트리 23ms·스크린샷 661ms, 통신이 없을 때와 같음 |
| EverMock 실행 중 세션 시작 → Sinclair 가 폰을 넘겨받음 | 요청 뒤 약 1초 |
| 폰 → 터널 → EverMock 요청이 기록에 나옴, `apiKey` 가려짐 | 확인 |
| EverMock 목록 갱신(5초) 두 번이 지나도 Sinclair 연결 유지 | 확인 |

## 이슈

1. ✅ `AndroidBackend.openTunnel`(device-layer)
2. ✅ EverMock 제어 API·USB 양보·비밀값 가림 — EverMock 브랜치 `feat/sinclair-control`
3. **Sinclair 가 먼저 USB 를 쥔 뒤 EverMock 을 켜는 경우**: EverMock 은 켜자마자 기기를 열거하므로 같은 충돌이 난다. Sinclair 가 USB 를 쥐었다는 것을 파일로 알리고 EverMock 이 첫 열거 전에 본다.
4. Sinclair 의 USB 를 여는 모든 곳(`run`·데몬·Studio 직접 연결)이 세션을 먼저 요청하고 연장한다.
5. 기기의 VPN(HTTP Toolkit companion) 켜기·끄기: 끝나면 되돌린다. 다른 VPN 이 켜져 있으면 바꾸지 않고 `blocked`.
6. 러너 `network` fixture 와 `expect(network).toHaveSent(...)`.
7. 회사망에서 Kia 북미 QA판 비상등으로 종단 확인.
