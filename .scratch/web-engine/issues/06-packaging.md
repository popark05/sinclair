# 06: 설치본

**What to build:** pnpm dist 번들에 engine-web·playwright-core, 브라우저 해석이 리포 밖 설치본에서도(설치된 Chrome), verify-install 에 웹 Run.

**Acceptance:** 리포 밖 설치본 CLI 로 웹 Run 이 Cycle verified.

**Blocked by:** 04

**Status:** done (2026-11-29)

**결과:** 번들은 engine-web 을 지연 import 하고 playwright-core 를 external 로(04), 배포본이 `node_modules/playwright-core` 를 동봉(브라우저는 동봉하지 않음 — 설치된 Chrome). 설치본 README 에 웹 절. `verify-install/scripts/run-web.sh`: 리포 밖에 푼 설치본 런처로 샘플 웹 상점 수정판 정답 테스트 7개를 run·daemon --engine web → 둘 다 verified(Chrome 158, 슬롯 2개), 같은 설치본의 fake run·fake 데몬·doctor 도 통과. 증거 `.scratch/web-engine/06-install-web-latest.json`.

스펙: specs/0004-web-engine.md
