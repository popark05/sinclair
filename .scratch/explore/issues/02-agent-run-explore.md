# 02: agent: runExplore

**What to build:** act 루프 변형. 툴 = act 툴 − done + `report_finding`·`end_exploration`(terminal), 예산(턴·시간·비용), 실패 스텝·blocked 는 계속, 반복 고리가 이어지면 endedBy blocked, steps 는 실행한 액션 요약(actionSummary). 녹화 캐시에 쓰지 않음. FakeEngine 대본 테스트.

**Blocked by:** 01

**Status:** ready-for-agent

스펙: specs/0003-explore-and-bug-bash.md
