# 09: 버그 배시 스킬 + 실기기 종단

**What to build:** `.claude/skills/bug-bash`: charter → 탐색 Run 동시 → 알려진 원인 거르기 → `@bugbash` 재현 테스트 → 그 결함으로 실패한 것만 확정 → 보고. Android 2 + iPhone 1 로 성공 기준 측정.

**Blocked by:** 05, 06, 07, 08

**Status:** done (2026-11-29) — 다기기 측정(Android 2 + iPhone 1)만 남음

스펙: specs/0003-explore-and-bug-bash.md

## 결과

- 스킬 `.claude/skills/bug-bash`: SKILL.md(입력·준비·charter → 탐색 → 모으기 → 거르기 → 재현 테스트 → 확정 → 보고, 재현 테스트 수명, 안전) + `scripts/bugbash.ts`(`start`·`wait`·`findings`·`confirm`).
- 측정(Android 1대 — 사람 결정으로 1대 먼저): 정답표·샘플 소스·커밋 기록을 못 보게 한 새 에이전트가 스킬만으로 수행. charter 9개, 약 17분. 심은 결함 **5/6 확정**(D1·D2·D4·D5·D6), **오탐 0**. 심지 않은 실제 결함 1건(주문 완료에서 뒤로 가면 결제한 장바구니가 남음)도 확정 — 수정판에서도 재현돼 샘플 앱의 진짜 결함. 놓친 D3(재시작 뒤 상태)는 탐색 툴에 재시작이 없어서였다.
- 고친 뒤: 수정판에서 심은 결함 재현 테스트 통과, 두 번째 실행에서 act 재생(모델 0~3회). `run --exclude-tags bugbash` 로 기본 Cycle 에서 빠짐 확인.
- 반영(에이전트 피드백·실측):
  - 탐색 전용 툴 `restart_app`(앱 종료 후 다시 실행, act 에는 없음, 재현 단계에 `restart_app`) + 탐색 프롬프트 안내 — 테스트 먼저. 실기기에서 재시작 관점 charter 1개가 D3 를 찾았고, 재현 테스트가 결함판 reproduced·수정판 통과.
  - `confirm`: 돌리기 전 문법 검사(`stripTypeScriptTypes`), 에이전트 종료 코드·끝나지 않은 Run·파일보다 적은 테스트면 "불완전한 실행" 으로 종료 코드 1(전에는 반쪽 결과를 성공처럼 보고).
  - SKILL: sqlite + `--console-dir`(Console 링크·기록 유지), 탐색 시작 상태, 재시작 관점 = `restart_app`, 흐름 벗어나기 관점, **재현 테스트는 고친 빌드에서도 통과할 수 있게**(고치면 막히는 행동은 판정으로 — 빈 장바구니 테스트가 수정판에서 inconclusive 였다), 변형 나눠 쓰기, 확정 Cycle Verdict(blocked) 무시, 제목 작은따옴표 금지, `--no-warnings`.
- 증거: `.scratch/explore/evidence/bugbash-2026-11-29.json`, 에이전트 보고서 `bugbash-shop-1-report.md`(시리얼 끝 4자리).
- 남은 것:
  - 성공 기준의 Android 2 + iPhone 1 측정(기기 연결 뒤 같은 스킬로).
  - 같은 결함을 여러 탐색이 반복 보고('결재하기' 를 9개 중 7개가) — 앞 발견을 다음 charter 에 알리는 방법.
  - 녹화: `app.restart` 뒤 판정하는 재현 테스트에서 "'사과 담기'를 누른다"(탭 1번) act 가 "녹화할 액션이 없음" 으로 녹화되지 않음 — 원인 미조사.
