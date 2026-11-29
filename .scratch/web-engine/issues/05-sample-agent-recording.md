# 05: 웹 샘플 앱·에이전트·녹화·탐색

**What to build:** samples/web-shop(정적 HTML, 결함 몇 개), 결정적·자연어 테스트, 실제 모델 act → 녹화 → 재생(모델 0), 탐색 Run 발견.

**Acceptance:** 두 번째 실행 act 재생 모델 0회, 탐색 발견 1개 이상.

**Blocked by:** 04

**Status:** done (2026-11-29)

**결과:** `samples/web-shop`(정적 HTML 한 파일, `/defects/`·`/fixed/` 두 판, 결함 W1~W5 — `answer-key.md`), 정답 테스트 7개 채점(`scripts/answer-key.ts`, 결함판·수정판 모두 PASS; `apps/runner-agent/test/web-shop.browser.test.ts` 가 같은 채점). 실제 모델(Sonnet 5.5): 수정판 자연어 act 첫 실행 live 모델 6회 → 두 번째 replayed 모델 0회(`evidence/agent-live.json`), 결함판 탐색 Run 발견 3개(W1 오타, W2 합계 두 번 — 모두 실제 결함, `evidence/explore-live.json`). 엔진 트리 보강: `data-testid` 있는 div·span 은 접지 않고(글자만 있으면 text, 컨트롤이 있으면 group), Chromium 접근성 트리가 통째로 뺀 인라인 span 은 글자의 DOM 부모로 testId 를 잇는다.

스펙: specs/0004-web-engine.md
