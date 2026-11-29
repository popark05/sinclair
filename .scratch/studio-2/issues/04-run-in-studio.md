# 04: Studio 에서 실행 — 스텝 스트리밍·기기 줄

**What to build:** 테스트 탭의 [▶ 파일 실행]·[▶ 이 테스트](커서가 있는 test). 작업 프로세스가 지금 기기 세션의 엔진으로 runTests(에이전트 실행기·비밀값 칸·녹화 캐시·트레이스 on), 이벤트를 화면으로 흘려 실행 패널에 스텝·결과, [⏹] 중지. 실행 중에는 스냅샷 폴링을 멈춘다. 세션이 돌고 있으면 실행을 막는다(반대도).

**Acceptance:** fake 엔진으로 스텝 스트리밍·중지·폴링 멈춤 테스트, 실기 한 번.

**Blocked by:** 01, 02, 03

**Status:** done (2026-11-29)

스펙: .scratch/studio-2/spec.md

## 결과

- 러너: `RunOptions.only`, `collectTests(files)`, HTTP 녹화 캐시 저장소를 runner-agent 에서 러너로 옮김(`createHttpCacheStore`, 두 앱이 같이 씀).
- 작업 프로세스: 러너 다리(`runner-bridge.ts`) — 사용자 테스트의 `@sinclair/runner` 를 이 프로세스의 러너 인스턴스로(전역 + data: resolve 훅, 개발·단일 번들 공통). 실행 관리자(`test-runs.ts`): 테스트 폴더 안 파일만, 지금 기기 엔진, 모델(없으면 act 만 blocked), 녹화 캐시(control-plane 설정 시), 트레이스 on, 러너 이벤트 푸시, 끝(결과·트레이스 폴더), 중지 = 다음 스텝 앞 DebugStop. 세션과 실행은 서로 막는다.
- IPC: `test-list`·`test-run-start`·`test-run-stop`(렌더러는 파일·이름·기기만 — testsDir·controlPlane·traceDir=userData/traces 는 메인), 이벤트 `test-run`.
- 화면: 테스트 탭에 [파일 실행]·[테스트 하나 고르기 → 이 테스트 실행]·[중지], 실행 패널(상태 한 줄, 테스트 머리·✓/✗ 스텝·시간, 결과·오류), 저장 안 된 내용은 먼저 저장. 실행 중 화면 폴링 멈춤.
- 실기(SM-N981N, 샘플 상점 결함판, Playwright 로 Studio 조작): 테스트 탭에서 D1 하나를 15초에 실행 — 스텝 6개 실시간, "결재하기" 실패 사유, 트레이스 13파일(스텝마다 실기 스크린샷 70~90KB·트리 + trace.json). 02 의 실기 확인을 겸함. 화면 배치(편집기가 밀림·버튼 잘림) 고침.
- 테스트: runner only-collect 2, runner-bridge 1(별도 Node), test-runs 5, studio-ipc +2, test-run-panel 3.
