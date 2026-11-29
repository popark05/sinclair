# 02: runner-agent --trace·Cycle suite.trace·업로드

**What to build:** `--trace off|on-failure|on`(run·daemon, 기본 on-failure), control-plane `suite.trace`(Cycle 이 우선), 트레이스 폴더 스풀 옆 `traces/`, 업로드가 trace 키를 폴더 경로로 풀어 올리고 지운다.

**Acceptance:** 인프로세스 control-plane: 실패 테스트의 트레이스 파일이 GET /artifacts 로 나오고 로컬은 지워짐, 통과만 있으면 업로드 없음, suite.trace off 면 없음.

**Blocked by:** 01

**Status:** done (2026-11-29)

**결과:** `--trace off|on-failure|on`(run·daemon, 기본 on-failure, `SINCLAIR_AGENT_TRACE`), control-plane `suite.trace`(protocol `TRACE_MODES`, 데몬이 노드 설정보다 우선), 트레이스 폴더 스풀 옆 `traces/`, 업로드가 kind trace 키를 시도 폴더 경로로 풀어 올리고 지우며 빈 폴더(통과로 버린 시도 포함)를 치운다.
