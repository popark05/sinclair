# 04: control-plane: 탐색 Run

**What to build:** `POST /cycles/:id/runs { kind: 'explore', explore: { goal, budget } }`, Verdict·매트릭스·재시도 한도 제외(대체 Run 은 유지), Ingest 투영, `GET /runs/:id` 의 findings·explore.

**Blocked by:** 01

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현(테스트 먼저):
  - protocol `ExploreRunSpec`·`parseExploreRunSpec`(계약 13).
  - 등록 `POST /cycles/:id/runs { kind: 'explore', explore }` — 잘못된 kind·목표·예산은 400, tests 에 explore 를 붙이면 400. 레코드는 JSON 이라 SQLite 마이그레이션 없음.
  - Run 뷰(`projectRun`): run.started.kind explore 면 `kind`·`findings`(findingId 로 중복 제거, 시각 순)·`explore`.
  - Cycle 집계(`computeCycle`): 탐색 Run 을 상태·매트릭스·Verdict·재시도 수에서 뺀다 — 같은 타깃의 탐색이 먼저 끝나도 테스트 칸을 skipped 로 채우지 않는다. `runs` 행에 `kind`, `explores[]` 요약.
  - 클레임 `kinds`(기본 tests): 탐색 Run 은 explore 를 밝힌 에이전트만. 응답 run 에 kind·explore.
  - sweep: 버려진 탐색 Run 의 대체는 kind·explore 를 잇고 테스트 재시도 수를 쓰지 않는다.
  - runner-agent `explore` 명령이 Run 을 탐색 종류(목표·예산)로 등록.
  - 테스트: control-plane 16(메모리 + SQLite 1), protocol 13, runner-agent 1 추가. pnpm check 1461.
- 실기기 확인은 하지 않았다(HTTP·등록 계층, 실제 CLI 경로는 fake 엔진 테스트가 실제 control-plane 으로 덮는다).
- 05 를 위한 메모: 데몬은 클레임에 `kinds: ['tests', 'explore']` 를 싣고, 클레임한 run 의 `kind === 'explore'` 면 `run.explore` 의 목표·예산으로 runExploreRun 을 돌린다. 지금 데몬은 kinds 를 안 보내므로 탐색 Run 을 받지 않는다(안전).
