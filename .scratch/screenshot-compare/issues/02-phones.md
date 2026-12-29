# 02: 휴대폰(Android·iPhone)

**What to build:** protocol `device.screen.system`·`ObserveOptions.system`(계약 테스트 먼저), Android·iOS 백엔드의 막대 자리, 러너가 막대를 덮고 키보드·방향·까만 그림을 거르기, 기준 이름의 플랫폼.

**Acceptance:** 기기마다 같은 화면이 20번 이어서 통과하고, 버튼 색만 바꾼 샘플 화면은 실패(실기 Android·iPhone).

**Blocked by:** 01

**Status:** 구현됨, 실기 확인 전 (2026-12-29)

스펙: specs/0006-screenshot-compare.md

## 실기 확인

`apps/runner-agent/test/screenshot.device.test.ts` 의 머리글에 명령과 전제가 있다. 샘플 웹 상점을 휴대폰 브라우저로 열어 화면 전체 20번(시계가 바뀐다), 다시 열어 20번, 버튼 색을 바꿔 한 번. iPhone 확인은 Android USB 를 열지 않는다. Android 확인은 꽂힌 Android 폰을 모두 열고 헬퍼를 설치하므로, 그 폰을 쓰는 다른 작업이 없을 때만 돌린다.

## Comments

- 2026-12-29: 구현. 페이크 화면에서 시계를 바꿔 가며 20번 통과, 버튼 색을 바꾸면 20번 실패. 실기·에뮬레이터에서는 한 번도 돌리지 않았다.
- `dumpsys` 줄의 모양은 AOSP 소스의 `InsetsSource.dump()` 와 공개된 창 목록을 보고 맞췄다. Samsung 실기의 출력으로 다시 확인해야 한다.
- iPhone 의 안전 영역 표에서 iPhone 16·17·Air 는 공개 자료로 확인했고, 그보다 옛 기종의 값은 알려진 값을 적은 것이라 실기로 확인하지 않았다.
- `sinclair-agent run --engine mobile` 은 iPhone 만 고른 실행에서도 Android 백엔드를 함께 연다(`engines.ts` `openAndroidNode`). 다른 작업이 쓰는 Android 폰이 꽂혀 있으면 USB 를 다투고 헬퍼를 설치할 수 있어, 실기 확인은 이 명령을 쓰지 않고 고른 플랫폼의 백엔드만 직접 연다.
