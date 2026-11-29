# 03: 세션·내보내기·녹화 키·Cycle 로 실행(웹)

**What to build:** 세션 "앱 처음부터 시작" 이 웹에서 `session.restart(URL)`, 내보내기 `app.restart('<URL>')`, save-recording 이 웹이면 엔진 `web`·앱 origin(러너 appOf 와 같은 값), run-cycle 이 웹 기기면 타깃 `{ id: 'Chromium', platform: 'web' }`(deviceId 없음). 테스트 탭 실행은 웹 기기 엔진으로.

**Acceptance:** save-recording 키가 러너가 같은 테스트를 웹 엔진으로 돌릴 때의 키와 같음(테스트로 비교), run-cycle 웹 타깃, 웹 세션 restart URL.

**Blocked by:** 01

**Status:** ready-for-agent

스펙: .scratch/studio-web/spec.md
