# 07: verify-web 스킬

**What to build:** 실제 control-plane·데몬·Chromium 으로 웹 샘플 Cycle·Console·녹화 재생을 끝까지 돌리는 검증 스킬.

**Acceptance:** 스킬이 PASS 증거를 남긴다.

**Blocked by:** 05, 06

**Status:** done (2026-11-29)

**결과:** `.claude/skills/verify-web`(scripts/verify.mjs) PASS 8/8 — 데몬 워커 모드 수정판 Cycle verified(정답 7 + 자연어 1), 다시 돌린 Cycle 의 자연어 act replayed 모델 0회, 결함판 W1~W5 만 실패, Console 매트릭스·케이스 상세·플릿. 처음 실행이 `run` 의 Run 을 데몬이 가로채는 버그를 드러내 고침(ownedBy, 실패 테스트 먼저). 증거 `.scratch/web-engine/evidence/verify-web-latest.json`.

스펙: specs/0004-web-engine.md
