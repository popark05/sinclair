# 04: control-plane: 탐색 Run

**What to build:** `POST /cycles/:id/runs { kind: 'explore', explore: { goal, budget } }`, Verdict·매트릭스·재시도 한도 제외(대체 Run 은 유지), Ingest 투영, `GET /runs/:id` 의 findings·explore.

**Blocked by:** 01

**Status:** ready-for-agent

스펙: specs/0003-explore-and-bug-bash.md
