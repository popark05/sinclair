---
name: verify-web
description: "Sinclair 웹 엔진(spec 0004)이 실제 control-plane·데몬(--engine web, 브라우저 슬롯·워커)·Chromium 으로 샘플 웹 상점 Cycle 을 끝까지 돌리는지 증명한다: 수정판 Cycle verified → 같은 Cycle 다시 돌려 자연어 act 녹화 재생(모델 0회) → 결함판 Cycle 이 심은 결함으로만 실패 → Console(웹 열 매트릭스·결함 케이스 상세·플릿의 브라우저 슬롯). engine-web·runner-agent 의 웹 경로·samples/web-shop·Console 의 웹 표시를 바꿨을 때, 또는 '웹 테스트가 실제로 도는지 보여 달라'는 요청에 쓴다."
---

# verify-web

단위·통합 테스트(`packages/engine-web/test` 계약 스위트, `apps/runner-agent/test/web*.browser.test.ts`)는 `pnpm test` 가 한다. 이 스킬은 **실제 bin 셋(control-plane·데몬·run) + 실제 Chrome + 실제 모델** 로 사용자 경로를 끝까지 본다.

## Launch

전제: Google Chrome(macOS 기본 경로, 아니면 `CHROME`), Node 22.18+, 모델 키(`~/.config/sinclair/env` — 출력하지 않는다).

```bash
set -a; . ~/.config/sinclair/env; set +a
node .claude/skills/verify-web/scripts/verify.mjs              # Console 빌드 포함 약 2분
node .claude/skills/verify-web/scripts/verify.mjs --no-build   # Console 이미 빌드됨
node .claude/skills/verify-web/scripts/verify.mjs --no-model   # 키 없이: 자연어 테스트·재생 확인을 건너뛴다(나머지 판정은 같다)
```

준비 완료 기준: 상점 서버·control-plane 이 `READY` 를 찍고, 데몬이 `fleet 보고: 기기 2대`(브라우저 슬롯 2개)를 찍는다.

## Drive

1. 데몬 `daemon --engine web --app <상점>/fixed/ --cache read-write`(워커 모드). Cycle 1(조건 타깃 `{id: chromium, platform: web}`, 정답 테스트 7개 + 자연어 1개) → verified, lease 기기 `verify-web:web-chromium-1`, 자연어 act `live`.
2. Cycle 2(같은 스위트) → verified, 자연어 act `replayed`·모델 0회.
3. 결함판: `run --engine web --app <상점>/defects/ --cache off`(정답 테스트만) → exit 1, W1~W5 failed·대조 2개 passed. 데몬이 떠 있는 채로 — `run` 의 Run 을 데몬이 가로채지 않는지도 함께 본다(ownedBy).
4. Console(헤드리스 Chrome `--dump-dom`·`--screenshot`): Cycle 2 매트릭스(chromium 열, 실패 없음), 결함판 매트릭스, W1 케이스 상세(실제 값 `결재하기`), 플릿(브라우저 1·2, Chromium, Web <버전>).
5. 데몬 SIGTERM → `데몬 종료`.

## Evidence

- `.scratch/web-engine/evidence/verify-web-latest.json`(리포에 남음): 판정 8개, 브라우저 버전, 모델, 자연어 act 의 cache·모델 호출 수. 화면 글자는 샘플 상점의 것뿐이라 개인정보 없음.
- `.e2e/verify-web/*.png`(git-ignore): Console 스크린샷. 사람이 한 번 본다.

## Cleanup

스크립트가 데몬·control-plane·상점 서버를 SIGTERM 으로 끄고 임시 디렉터리(스위트 복사본·스풀·Chrome 프로필)를 지운다.

## Helpers

| 경로 | 역할 |
| --- | --- |
| `scripts/verify.mjs` | 서버·데몬·Cycle·결함판·Console·증거 한 번에 |
| `samples/web-shop/` | 샘플 상점(두 판)·정답 테스트·자연어 테스트·`answer-key.ts`·`agent-live.ts`(탐색 포함) |
| `.claude/skills/verify-install/scripts/run-web.sh` | 리포 밖 설치본으로 같은 웹 Run |

## 검증 이력

- 2026-11-29: 최초(web-engine 07). PASS 8/8, Chrome 158, Sonnet 5.5: 자연어 act live 모델 6회 → replayed 모델 0회. 처음 실행에서 결함판 W2~W5 가 passed-flaky 로 나왔다 — `run` 이 등록한 Run 을 엔진 준비(브라우저 기동) 사이에 같은 타깃의 데몬이 클레임해 수정판으로 돌았다. Run 등록에 `agentId`(ownedBy)를 실어 데몬이 가져가지 않게 고침. Run 행의 브라우저 슬롯 표기(…um-1)를 '브라우저 N' 으로.
