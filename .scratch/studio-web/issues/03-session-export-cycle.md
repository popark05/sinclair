# 03: 세션·내보내기·녹화 키·Cycle 로 실행(웹)

**What to build:** 세션 "앱 처음부터 시작" 이 웹에서 `session.restart(URL)`, 내보내기 `app.restart('<URL>')`, save-recording 이 웹이면 엔진 `web`·앱 origin(러너 appOf 와 같은 값), run-cycle 이 웹 기기면 타깃 `{ id: 'Chromium', platform: 'web' }`(deviceId 없음). 테스트 탭 실행은 웹 기기 엔진으로.

**Acceptance:** save-recording 키가 러너가 같은 테스트를 웹 엔진으로 돌릴 때의 키와 같음(테스트로 비교), run-cycle 웹 타깃, 웹 세션 restart URL.

**Blocked by:** 01

**Status:** done (2026-11-29)

**결과:** 에이전트 `runAct` 의 `startApp` = `appOf(시작 관찰)`(웹은 origin — 러너 녹화 키와 같은 규칙; Incident 복구용 appPackage 는 따로), 재생의 시작 앱 검사도 `appOf`. save-recording: 앱이 웹 origin 이면 엔진 `web` 키. run-cycle: 웹 기기 타깃은 `{ id, platform: 'web' }`(deviceId 없음), 작업 프로세스가 웹 기기 포함 목록에서 플랫폼을 안다. 세션 restartApp 은 앱 id 또는 http(s) URL(`isStartApp`). 왕복 테스트: 웹 세션 녹화 저장 → 내보낸 자연어 테스트(`app.restart(URL)`)가 이름 web 엔진에서 act 모델 0회로 재생. 테스트 인프라: 실제 Chrome 테스트를 `*.browser.test.ts` 로 나눠 나머지 뒤에 돈다(vitest projects groupOrder) — 함께 돌면 프로세스 타이밍 테스트가 돌아가며 기한을 넘었다.

스펙: .scratch/studio-web/spec.md
