# 01: 작업 프로세스 웹 기기

**What to build:** `apps/studio/src/worker/web-device.ts` — 브라우저가 있으면 기기 목록에 웹 기기(`web`), 처음 쓸 때 긴 수명 웹 엔진을 띄워 스냅샷(observe pixels)·탭(performAt)·드래그(wheel)·글자·키·뒤로·홈(restart)·주소 이동(새 IPC `navigate`)·현재 URL(foreground-app). `engineFor('web')` 는 같은 엔진. engine-web 에 `wheel(x, y, dx, dy)`.

**Acceptance:** 실제 Chromium 으로(브라우저 없으면 건너뜀) 웹 기기 목록·스냅샷 PNG 크기 = 뷰포트·트리 rect 좌표의 탭이 그 버튼을 누름·주소 이동·뒤로·휠 스크롤·engineFor 가 같은 탭. 브라우저 없으면 목록에 없음.

**Blocked by:** 없음

**Status:** ready-for-agent

스펙: .scratch/studio-web/spec.md
