# 05: 데몬: kind explore Run 실행

**What to build:** 클레임한 Run 이 탐색이면 테스트 대신 탐색. 기기 하나에 탐색 하나(기기 lease 그대로).

**Blocked by:** 03, 04

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현(테스트 먼저):
  - runner-agent `executeExplore`(등록된 탐색 Run 하나 실행)를 `exploreOnce`(등록 + 실행)에서 분리 — CLI·데몬·워커가 같이 쓴다.
  - 데몬: 클레임에 `kinds: ['tests', 'explore']`(`DAEMON_RUN_KINDS`). 받은 Run 이 `kind: explore` 면 `run.explore` 를 다시 닫힌 검증한 뒤 테스트 파일 없이 목표·예산으로 탐색. 같은 프로세스 모드는 `executeExplore` 직접, 워커 모드는 `start` 메시지의 `explore` 로 워커가 탐색. 기기 준비가 실패하면 같은 프로세스에서 infra-failed 로 닫는다(테스트 Run 과 같은 길). 클레임 로그는 탐색이면 tests 대신 '탐색'.
  - 예산으로 끝난 탐색의 평가는 "턴 예산 N 을 다 씀" 처럼(전에는 act 의 "목표를 이루지 못함" 이 그대로 나왔다).
  - 테스트: 데몬 2(탐색 Run 처리, 테스트 Run 과 탐색 Run 을 한 Cycle 에서), agent 문구 고정. pnpm check 1464.
- 실기기(SM-N981N, 실제 모델): 데몬(`--engine mobile`, 워커 모드)이 조건 타깃 Cycle 의 탐색 Run 을 클레임 → 워커에서 탐색 → issue 1, budget-turns, 모델 12회 → Cycle 은 draft, `explores` 에 집계. 정리 뒤 남은 프로세스 0.
- 관찰: 같은 파일 전체를 돌릴 때 기존 테스트 "대체 Run 은 앞 Run 에서 결과가 확정된 케이스를 건너뛴다" 가 한 번 순서(둘째·셋째)로 실패했다. 변경 전후 모두 단독으로는 통과(4/4·3/3) — 기존 불안정 테스트로 보인다(고치지 않음).

- 2026-11-29: 위 불안정 테스트 원인과 고침 — 같은 밀리초에 시작한 시도는 control-plane 투영이 무작위 attemptId 로 순서를 갈랐다(빠른 FakeEngine). 러너·탐색 실행의 이벤트 시각을 run 안에서 늘 증가하게(`clock.ts` monotonicClock). 데몬 테스트 3개 동시 × 2회 모두 통과.
