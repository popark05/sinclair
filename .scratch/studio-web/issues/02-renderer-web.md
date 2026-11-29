# 02: 화면 — 주소 칸·웹 기기 라벨·툴바 URL

**What to build:** DevicePanel 이 웹 기기면 주소 칸(지금 URL, Enter·이동 = navigate)과 뒤로·새로고침(홈 대신), 빈 상태 문구. 툴바 기기 라벨은 시리얼 마스킹 없이 `Chromium <버전>`, 앱 칸 placeholder `https://…`(웹 기기일 때), '현재 앱' = 지금 URL. preload·IPC 검증에 navigate.

**Acceptance:** 컴포넌트 테스트: 웹 기기에서 주소 칸 Enter → navigate 호출, 버튼 이름, 라벨. IPC 검증이 http(s) URL 만 받음.

**Blocked by:** 01

**Status:** done (2026-11-29)

**결과:** DevicePanel 웹 기기: 주소 칸(지금 URL 을 따라가다 고치면 멈춤, Enter·이동, 스킴 없으면 https://), 홈 대신 '처음 페이지', 빈 상태 문구. 스냅샷에 `location`. 툴바: 웹 기기 라벨 `Chromium <버전>`, 앱 칸은 '시작 URL'(https://…), 현재 앱 = 지금 페이지 URL. `WEB_DEVICE_ID` 는 shared. 테스트: device-panel 3, toolbar 1.

스펙: .scratch/studio-web/spec.md
