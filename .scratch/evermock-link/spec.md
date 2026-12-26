# EverMock 연결: 앱이 보낸 요청으로 판정하기

목적: 테스트가 화면이 아니라 앱이 실제로 보낸 요청(명령 값)과 서버 응답 코드로 판정한다. Kia 북미 QA판처럼 푸시·상태가 늦거나 어긋나는 검증계에서 필요하다.

## 결정(2026-12-27)

- **Sinclair 가 Android USB 를 맡고, EverMock 은 프록시와 기록만 맡는다**(ADR 0002). 기기의 통신은 Sinclair 의 USB 연결 위 터널(`adb reverse`)로 EverMock 에 닿는다. PC 만 회사망에 있으면 되고 폰은 VPN(F5)을 끈다.
- 사용자가 켜고 끄는 설정은 두지 않는다. USB 와 캡처는 따로다. USB 는 아래 표시 파일로 주고받고, 캡처는 EverMock 로컬 제어 API 의 세션 동안만 모은다(30초 연장이 없으면 버리고 끝낸다).
- 토큰·쿠키·PIN·API 키는 EverMock 이 내보내기 전에 지운다. 형식을 모르는 본문은 내용을 뺀다.
- **양쪽 모두 '내 표시를 남긴다 → 상대 표시를 본다 → USB 를 연다' 순서를 지킨다**(`usb-hold.ts`, EverMock `usb-holders.ts`·`usb-lease.ts`). 동시에 시작해도 적어도 한쪽은 상대를 본다. macOS 에서는 두 프로세스가 같은 ADB 인터페이스를 함께 열 수 있어, 겹치면 서로의 데이터를 빼앗고(깨진 ADB 헤더) EverMock 이 node-usb 안에서 죽었다(SIGTRAP).
- EverMock 이 놓지 않으면 Sinclair 는 USB 를 열지 않고 이유를 알린다. 이 기능이 없는 옛 EverMock 은 알아볼 수 없으니 함께 켜지 않는다.

## 실기 확인(SM-F936N, 회사망 밖)

| 확인 | 결과 |
|---|---|
| 터널로 19.2MB/s 를 보내는 동안 화면 읽기 | 트리 23ms·스크린샷 661ms, 통신이 없을 때와 같음 |
| EverMock 실행 중 세션 시작 → Sinclair 가 폰을 넘겨받음 | 요청 뒤 약 1초 |
| 폰 → 터널 → EverMock 요청이 기록에 나옴, `apiKey` 가려짐 | 확인 |
| EverMock 목록 갱신(5초) 두 번이 지나도 Sinclair 연결 유지 | 확인 |
| Sinclair 가 쓰는 중에 EverMock 을 켬 | 화면 읽기 34번 모두 성공, 폰을 연 것은 Sinclair 뿐 |
| EverMock 이 켜진 상태에서 Sinclair 시작 | 화면 읽기 19번 모두 성공 |
| Sinclair 가 끝나면 EverMock 이 되찾음 | 두 경우 모두 확인(ioreg) |

## 이슈

1. ✅ `AndroidBackend.openTunnel`(device-layer)
2. ✅ EverMock 제어 API·USB 양보·비밀값 가림 — EverMock 브랜치 `feat/sinclair-control`
3. ✅ 어느 쪽을 먼저 켜도 겹치지 않게(표시 파일).
4. ✅ Sinclair 의 USB 를 여는 모든 곳(`run`·데몬·Studio 직접 연결)에 적용 — `createAndroidBackend` 안에 두어 따로 부를 것이 없다. EverMock 을 끌 때 죽던 것(USB 를 닫기 전에 프로세스가 끝남, SIGABRT)도 고침.
5. 기기의 VPN(HTTP Toolkit companion) 켜기·끄기: 끝나면 되돌린다. 다른 VPN 이 켜져 있으면 바꾸지 않고 `blocked`.
6. 러너 `network` fixture 와 `expect(network).toHaveSent(...)`.
7. 회사망에서 Kia 북미 QA판 비상등으로 종단 확인.
