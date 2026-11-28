# 03: runner-agent: sinclair-agent explore

**What to build:** CLI(`--goal --app/--ios-app --max-turns --max-minutes --max-cost-usd`), `app.restart` 로 시작, 발견마다 스크린샷·트리 아티팩트, 이벤트를 control-plane 까지. 종료 코드 0/1/2.

**Blocked by:** 02

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현(테스트 먼저):
  - runner `runExploreRun`: run.started(kind explore) → 앱 다시 띄움(`app: string | true` — true 면 엔진이 기기 플랫폼에 맞게 고른 세션 앱) → runExplore. 발견마다 그 순간의 화면 트리(개인정보 가림)·스크린샷을 남기고 곧바로 finding.recorded, 끝나면 explore.finished → run.finished(cancelled 면 cancelled). 기기·설정 오류는 던지지 않고 infra-failed.
  - runner-agent `explore` 명령(`parseExploreArgs`·`EXPLORE_HELP`, `--goal` 필수, `--max-turns` 1~200 기본 40·`--max-minutes` 1~120 기본 15·`--max-tokens`, 테스트 전용 옵션 없음), `exploreOnce`: Run 등록·스풀 Reporter·아티팩트 업로드는 run 과 같은 길. 종료 코드 0 issue 없음·1 issue 있음·2 기기 불가·막힘·3 설정·5 취소.
  - control-plane: 아티팩트 PUT 이 finding.recorded 에 신고된 키도 받는다(신고 안 된 키는 409 그대로). runner-agent `uploadArtifacts` 도 발견의 키를 올린다.
  - 테스트: control-plane 1, runner 4, runner-agent 8. pnpm check 1433.
- 실기기(SM-N981N, 실제 모델, CLI bin → control-plane): 소리 및 진동 탐색 covered·발견 없음·모델 9회 exit 0. 디스플레이 탐색 issue 1 exit 1, 발견의 스크린샷·화면 트리가 control-plane 에서 200(image/png·application/json).
- 남은 것:
  - Run 은 아직 일반 Run 으로 등록된다(`kind` 는 이벤트에만) — Verdict·매트릭스 제외와 Run 뷰의 findings 는 티켓 04.
  - 재현 단계에 계정 이름이 들어가는 문제(02 에서 발견)는 그대로다 — Console(07) 전에 고친다.
  - "밝기 슬라이더 값 155189248" 발견이 다시 나왔다(두 번 모두 같은 값). 앱 결함이 아니라 접근성 헬퍼가 슬라이더 원시 값을 내보내는 디바이스 레이어 문제로 보인다 — 따로 확인할 것.
