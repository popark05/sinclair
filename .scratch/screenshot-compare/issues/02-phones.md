# 02: 휴대폰(Android·iPhone)

**What to build:** protocol `device.screen.system`·`ObserveOptions.system`(계약 테스트 먼저), Android·iOS 백엔드의 막대 자리, 러너가 막대를 덮고 키보드·방향·까만 그림을 거르기, 기준 이름의 플랫폼.

**Acceptance:** 기기마다 같은 화면이 20번 이어서 통과하고, 버튼 색만 바꾼 샘플 화면은 실패(실기 Android·iPhone).

**Blocked by:** 01

**Status:** 구현됨. iPhone 11 첫 확인 실패 → 고침, 다시 확인 전. Android 실기 확인 전 (2026-12-29)

스펙: specs/0006-screenshot-compare.md

## 실기 확인

`apps/runner-agent/test/screenshot.device.test.ts` 의 머리글에 명령과 전제가 있다. 샘플 웹 상점을 휴대폰 브라우저로 열어 화면 전체 20번(시계가 바뀐다), 다시 열어 20번, 버튼 색을 바꿔 한 번. iPhone 확인은 Android USB 를 열지 않는다. Android 확인은 꽂힌 Android 폰을 모두 열고 헬퍼를 설치하므로, 그 폰을 쓰는 다른 작업이 없을 때만 돌린다.

## Comments

- 2026-12-29: 구현. 페이크 화면에서 시계를 바꿔 가며 20번 통과, 버튼 색을 바꾸면 20번 실패. 실기·에뮬레이터에서는 한 번도 돌리지 않았다.
- `dumpsys` 줄의 모양은 AOSP 소스의 `InsetsSource.dump()` 와 공개된 창 목록을 보고 맞췄다. Samsung 실기의 출력으로 다시 확인해야 한다.
- iPhone 의 안전 영역 표에서 iPhone 16·17·Air 는 공개 자료로 확인했고, 그보다 옛 기종의 값은 알려진 값을 적은 것이라 실기로 확인하지 않았다.
- `sinclair-agent run --engine mobile` 은 iPhone 만 고른 실행에서도 Android 백엔드를 함께 연다(`engines.ts` `openAndroidNode`). 다른 작업이 쓰는 Android 폰이 꽂혀 있으면 USB 를 다투고 헬퍼를 설치할 수 있어, 실기 확인은 이 명령을 쓰지 않고 고른 플랫폼의 백엔드만 직접 연다.
- 2026-12-29: iPhone 11(iOS 27) 첫 확인(92e189d)은 실패. 열어 둔 화면은 41번 모두 픽셀까지 같았지만(시계 덮기는 됨) 페이지를 다시 열면 75~109픽셀이 달랐다. `webview` 가 화면 전체로 잡혀 그 위에 뜬 Safari 도구 막대(흐렸다 진해지는 뒤로 버튼, 주소창의 진행 표시)가 섞인 것이다. 또 버튼 바탕만 #e9e9ea → #f5d0d0 으로 바뀐 것은 허용치 0.2 로 하나도 세지 않았다(센 것은 글자색뿐).
- 고침: 확인용 테스트는 도구 막대 줄을 `maskRegions` 로 덮고, 기본 허용치를 0.05 로 낮췄다(웹도 같은 기본값을 쓴다). 바탕색만 바꾸도록 글자·테두리 색을 고정하고, 달라진 픽셀이 버튼 넓이만큼인지도 본다.
- 허용치 0.05 를 실제 Chrome 158 에서 확인: 그대로면 20번 이어서 통과, 바탕색만 바꾸면 20번 모두 실패(5,385픽셀). 나머지 브라우저 테스트도 모두 통과. 임시로 켠 브랜치 실행 설정은 뺐다.
