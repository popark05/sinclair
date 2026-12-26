---
name: bug-bash
description: "Sinclair 탐색 에이전트로 앱 하나를 버그 배시한다: 영역별 charter → 기기마다 동시에 탐색 Run → 발견 모으기·알려진 원인 거르기 → 발견마다 @bugbash 재현 테스트 → 그 결함으로 실패한 것만 버그로 확정 → 보고. '이 앱/이 영역 버그 배시 해 줘', '탐색으로 버그 찾아 줘', 릴리스 전 탐색 QA 요청에 쓴다. 회귀 테스트 실행(sinclair-agent run)이나 단일 테스트 디버깅에는 쓰지 않는다."
---

# bug-bash

탐색은 의심만 만든다. **버그는 재현 테스트가 그 결함 때문에 실패했을 때만 확정한다** — 오탐보다 놓침이 낫다. 설계 근거는 `specs/0003-explore-and-bug-bash.md`.

## 입력 (사람에게 받는다)

- 앱 id(플랫폼별, 예: Android 패키지). 빌드 이름(보고·Cycle 에 쓴다).
- 영역 목록(예: "장바구니 금액", "쿠폰"). 없으면 앱을 한 번 둘러보고 제안한 뒤 확인받는다.
- (선택) 브랜치 diff — 바뀐 영역을 charter 에 먼저.
- 테스트 계정. **운영 계정·운영 서버면 시작하지 않는다**(사람에게 확인). 계정 이름 등은 `SINCLAIR_AGENT_PII_TERMS` 에 넣어 기록에서 가린다.

## 준비

```bash
export NODE_EXTRA_CA_CERTS=$HOME/.certs/all-system-certs.pem   # 사내망
set -a; . ~/.config/sinclair/env; set +a                        # ANTHROPIC_API_KEY 등(값을 출력하지 않는다)
W=.e2e/bug-bash/<이름>; mkdir -p $W/repro                        # 작업 폴더(git-ignore)
pnpm --filter @sinclair/console build                          # Console 링크용(한 번)
pnpm control-plane --port 4780 --store sqlite --db $W/cp.db --console-dir apps/console/dist &   # 이미 있으면 그것을 쓴다(--cp)
pnpm agent daemon --control-plane http://127.0.0.1:4780 --tests $W/repro --engine mobile --app <앱 id> --agent bugbash-node &
curl -s http://127.0.0.1:4780/fleet                             # 기기가 idle(쓸 수 있음)인지
```

- 시스템 `adb` 를 띄웠다면 `adb kill-server`(USB 를 붙잡는다). 폰은 '화면 켜짐 상태 유지'.
- iPhone 은 데몬을 띄우기 전에 잠금을 푼다. XCUITest 러너가 뜨지 못하면("enabling automation mode" 시간 초과) 그 기기는 다시 시도되지 않고 Run 이 queued 로 남는다 — 잠금을 풀고 데몬을 다시 띄운다. 개인 iPhone 은 읽기 전용 charter 만(값·스위치를 바꾸지 않는다고 목표에 쓴다).
- **다른 앱 위에 뜨는 버블·막대(음성 입력, 화면 녹화, 채팅 머리)를 끈다.** 탭을 가로채 오탐을 만들고 그 앱을 실제로 조작한다(마이크가 켜진 적이 있다). 눈에 안 보여도 창이 남을 수 있으니 그 앱의 '다른 앱 위에 표시' 권한까지 끈다. 끄는 것은 사람이 한다.
- 탐색은 데몬이 기기마다 하나씩 동시에 돈다. 기기 수 = 동시 탐색 수.
- 기록은 `$W/cp.db` 에 남아 서버를 다시 띄워도 Console(`http://127.0.0.1:4780/console/cycles/<id>`)에서 다시 볼 수 있다.

## 절차

스크립트: `node --experimental-transform-types --no-warnings .claude/skills/bug-bash/scripts/bugbash.ts <명령>`(아래 `bugbash`). 출력은 JSON 이 아닌 로그다 — Cycle id 는 `start` 가 찍은 것을 쓴다.

1. **charter** — `$W/charters.json`. 영역마다 5~10개, 각각 한 문장 목표 + 관점 하나:
   charter 마다 `platform`(android|ios)·`budget` 을 따로 줄 수 있다 — 한 Cycle 에 두 플랫폼을 넣으면 기기마다 동시에 돈다(앱은 데몬의 `--app`·`--ios-app`).
   첫 사용자 / 숫자·문구 / 엣지 입력(0·음수·아주 큰 값·빈 값·특수문자) / 재시작 뒤 상태 / 오류 경로 / 흐름을 벗어나기(뒤로·중간에 나가기).
   - 탐색은 앱을 다시 띄운 처음 화면에서 시작하지만 앱 데이터(담은 것·설정)는 앞 탐색이 남긴 그대로다. 상태가 중요하면 목표 첫머리에 시작 상태를 쓴다("담긴 것이 있으면 비우고 시작해").
   - 재시작 뒤 상태는 탐색 툴 `restart_app`(앱 종료 후 다시 실행)으로 본다 — 목표에 "상태를 만든 뒤 앱을 다시 띄워 남는지" 처럼 쓴다.
   - 목표는 *어디서 무엇을 해 볼지*만 쓴다 — 의심하는 결함을 미리 단정하지 않는다. 금지 문장(`forbid`)은 스크립트가 모든 목표 끝에 붙인다(기본: 되돌릴 수 없는 동작 직전에서 멈춤). 시드 데이터(쿠폰 코드·테스트 상품)는 알려 줘도 된다.
   ```json
   { "budget": { "maxTurns": 25, "timeoutMs": 480000 }, "charters": [{ "area": "장바구니", "lens": "엣지 입력", "goal": "장바구니에서 수량을 최소·최대로 바꿔 보며 금액이 맞는지 본다." }] }
   ```
2. **탐색** — 같은 Cycle 에서 먼저 끝난 탐색의 발견은 뒤에 클레임되는 탐색의 목표에 "이미 보고된 발견" 으로 붙는다(다시 기록하지 않음) — charter 는 서로 다른 영역·관점으로 나눈다. `bugbash start --cp <url> --charters $W/charters.json --build <빌드>` → `bugbash wait --cp <url> --cycle <id>`. Console `/console/cycles/<id>` 의 "탐색" 칸에서도 보인다.
3. **모으기** — `bugbash findings --cp <url> --cycle <id> --out $W`. `$W/findings.md` 와 스크린샷을 읽는다. 탐색마다 **실행한 액션**이 남는다 — 읽기 전용 charter(개인 기기 설정 등)는 값·스위치를 건드린 액션이 없는지 여기서 확인해 보고서에 적는다.
   - 여러 발견·평가가 "눌러도 반응이 없다" 면 스크린샷부터 본다: 다른 앱의 창이나 앱의 바가 버튼을 덮었을 수 있다. 그러면 그 측정은 버리고 원인을 치운 뒤 다시 한다.
   - 평가가 액션 기록과 맞는지 본다. 재시작 뒤 `장바구니 (0)` 을 누른 기록이 있는데 평가는 "그대로 남았다" 였던 적이 있다 — 기록이 말하는 결함은 후보로 올린다.
4. **거르기** — 다음은 이유를 적고 버린다: 탐색기 한계(요소를 못 찾음·툴 실패·반복 고리 자체), 기기·네트워크, 의도된 설계(앱이 화면에서 그렇게 안내함), 시드 데이터, 화면 전환 중 순간 상태. 같은 결함의 여러 발견은 하나로 합친다(한 원인 = 한 후보). 기준이 애매하면 남긴다 — 확정은 5에서 한다.
5. **재현 테스트** — 남은 후보마다 `$W/repro/<짧은-이름>.sinclair.ts` 하나:
   ```ts
   import { test } from '@sinclair/runner';
   test('<발견 요약> @bugbash', async ({ app, agent }) => {
     await app.restart('<앱 id>');
     await agent.act('<시작 상태를 순서와 끝이 분명하게 만든다 — 예: 장바구니로 가서 전체 삭제를 누르고, 계속 쇼핑으로 목록에 오면 끝>');
     await agent.act('<발견의 단계를 사람 말로, 의미 있는 동작 묶음마다 한 act>');
     await agent.assert('<기대 동작이 화면에서 참이다 — 발견의 기대를 그대로, 관찰 가능한 문장으로>');
   });
   ```
   - 마지막 판정 하나가 그 결함만 가리키게 쓴다(다른 것을 함께 묻지 않는다). act 에는 기대를 쓰지 않는다(행동만).
   - **고친 빌드에서도 통과할 수 있게 쓴다.** 고치면 막히는 행동(꺼져야 할 버튼 누르기, 막혀야 할 입력)은 act 에 넣지 않고 판정으로 묻는다: "결제 버튼을 누른다" 가 아니라 `agent.assert('결제 버튼이 비활성이다')`. act 가 막히면 고친 빌드에서 `inconclusive` 가 되어 고쳐졌는지 알 수 없다.
   - 재시작이 필요한 결함은 중간에 `app.restart` 를 다시 부른다.
   - 고친 빌드에서 **아무 변화가 없을** 누르기(1 에서 멈추는 `−` 를 거듭 누르기)를 한 act 에 반복하지 않는다 — act 가 진척 없음으로 막혀 inconclusive 가 된다. 한 act 에 한 번 누르고 판정한다.
   - 조건부 act("담긴 게 있으면 비운다")는 끝을 몰라 반복 고리에 빠지기 쉽다 — 늘 같은 순서로 하는 문장으로 쓴다(비어 있어도 전체 삭제를 누르면 된다).
   - `type` 은 덧붙인다 — 칸을 바꿔 쓰는 단계는 act 문장에 "칸을 비우고" 를 쓴다(에이전트 툴 `clear`).
   - 같은 원인인지 미리 알 수 없으면 변형을 나눠 쓰고(예: 쿠폰 있을 때·없을 때), 6의 판정 사유가 같으면 하나만 남긴다.
   - 제목에 작은따옴표를 쓰지 않는다(문자열이 끊긴다). `confirm` 은 돌리기 전에 문법을 검사해 멈춘다.
6. **확정** — 데몬을 끄고(재현 실행이 기기를 직접 잡는다) `bugbash confirm --cp <url> --tests $W/repro --build <빌드> --out $W/confirm.json`.
   - `reproduced`(행동은 다 됐고 판정에서 실패) **이고** 실패 사유가 그 결함을 말할 때만 **확정**. 사유가 다른 것을 말하면 버린다.
   - `inconclusive`(행동 단계에서 실패·blocked) → 테스트를 한 번 고쳐 다시 돌리고, 그래도면 버린다. `not-reproduced`(통과) → 버린다.
   - 확정 안 된 재현 테스트는 지운다. 확정된 것만 `@bugbash` 로 남긴다(팀 테스트 폴더로 옮기는 것은 사람이).
   - 확정 Cycle 의 Verdict 는 재현 테스트가 실패하므로 늘 `blocked` 다 — 보지 않는다. 테스트별 `outcome` 만 본다.
   - 막힌(blocked) 테스트는 `inconclusive` 이고, 러너가 그 Run 을 `infra-failed` 로 닫는 것은 정상이다(나머지 결과는 유효).
   - `confirm` 이 "불완전한 실행" 으로 끝나면(종료 코드 1, 돌지 않은 테스트·끝나지 않은 Run) 그 결과로 확정하지 않는다. 출력 끝의 에이전트 로그로 원인을 고친 뒤 다시.
7. **보고** — `$W/report.md`, 이 순서로:
   1. 확정 버그: 요약 · 기대 · 재현 테스트 파일 · 단계 · 근거(스크린샷 경로, 판정 사유) · Console 링크(`/console/cycles/<탐색 Cycle>/explores/<runId>`)
   2. 확인할 수 없는 위험(기기·계정·금지 동작 때문에 못 본 영역)
   3. 버린 발견(이유별 개수와 예)
   4. 경고(warning 발견 중 의미 있는 것)
   5. 비용: 탐색 수·끝 사유·토큰(findings.json 의 usage)

## 재현 테스트의 수명

- 기본 Cycle 은 `suite.excludeTags: ["bugbash"]`(또는 `run --exclude-tags bugbash`)로 재현 테스트를 뺀다 — 고치기 전에는 늘 실패하니까.
- 고친 빌드에서 `bugbash confirm` 을 다시 돌려 `not-reproduced`(통과)면 고쳐진 것. 그 실행이 녹화를 남기므로 다음 실행부터 act 는 모델 없이 재생된다(`actCache` 가 `replayed`). 그때 `@bugbash` 를 떼면 회귀 테스트가 된다.

## 안전

- 되돌릴 수 없는 동작 금지는 charter 마다 붙는다. 운영 계정·운영 서버 금지(사람이 확인).
- 보고·커밋에 기기 시리얼은 끝 4자리만, API 키는 출력하지 않는다. 스크린샷은 `$W`(git-ignore)에만.
- 정답을 아는 상태로 charter·재현 테스트를 쓰지 않는다: 측정용 샘플(`samples/android-bugbash`)이면 `answer-key.md`·`tests/` 를 읽지 않는다.

## 검증 이력

- 2026-11-29: 결함 심은 샘플 상점(`samples/android-bugbash`, 결함 6) — 정답표를 못 보게 한 새 에이전트가 이 스킬만으로 수행(Android 1대, 영역 3 × charter 3, 약 17분, 입력 토큰 약 20만). 심은 결함 5/6 확정, 오탐 0(심지 않은 실제 결함 1건을 함께 확정 — 수정판에서도 재현). 놓친 1개는 재시작 뒤 상태 — 탐색 툴에 재시작이 없었다 → `restart_app` 추가. 수정판에서 재현 테스트 통과·두 번째 실행에서 act 재생. 반영한 마찰: 반쪽 confirm 결과를 성공처럼 보고(→ 문법 검사·불완전 실행 감지), 고친 빌드에서 막히는 act(→ 판정으로 묻기), Console 링크 불가(→ sqlite + --console-dir), 탐색 시작 상태, 변형 나눠 쓰기, 확정 Cycle 의 blocked Verdict. 남은 것은 아래 (2).
- 2026-11-29 (2): Android(…XLZW) + iPhone(…002E) 한 Cycle — 새 에이전트(정답 모름, 단 앞 실행이 재시작 결함을 놓친 사실은 이 이력으로 앎)가 스킬만으로 Android charter 9개 + iPhone 설정 읽기 전용 2개, 약 31분. 심은 결함 **6/6 확정, 오탐 0**(재현 안 된 의심 2건은 버림). iPhone 은 첫 러너 기동이 실패(잠금 추정, 재시도 없음) → 데몬 재시작 뒤 탐색 covered·budget-turns, 발견 0. 두 기기 탐색이 약 24초 동시에 돎. 수정판: 재현 테스트 5/6 통과·두 번째 실행 재생, 음수 수량 테스트는 효과 없는 탭 반복으로 inconclusive → 규칙 추가. 반영: charter 별 platform·budget, 클레임 전 Run 의 findings, 막힌 테스트가 있는 confirm 을 불완전으로 보지 않음, 조건부 시작 act 금지, iPhone 준비. 후속 `.scratch/explore/issues/10-bugbash-followups.md`.
- 2026-12-25: Android(…4L9W, Android 17 폴더블) 한 대, (2) 의 Android charter 9개 그대로. 심은 결함 **6/6 확정, 오탐 0**, 탐색 입력 약 21만 토큰·확정 약 3.6만. 새 에이전트가 아니라 저장소를 고친 에이전트가 정답표를 보지 않고 수행했다. 앞의 두 번은 버렸다: targetSdk 36 앱의 제목 표시줄이 첫 줄을 덮음(샘플을 34 로), 음성 입력 앱의 버블이 탭을 가로챔. 재시작 결함은 탐색이 발견으로 남기지 않아 액션 기록에서 올렸다. 수정판 확인은 못 했다(확정 직후 USB 디버깅이 꺼짐). 후속은 티켓 10 의 9~13.
