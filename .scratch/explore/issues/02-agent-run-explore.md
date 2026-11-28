# 02: agent: runExplore

**What to build:** act 루프 변형. 툴 = act 툴 − done + `report_finding`·`end_exploration`(terminal), 예산(턴·시간·비용), 실패 스텝·blocked 는 계속, 반복 고리가 이어지면 endedBy blocked, steps 는 실행한 액션 요약(actionSummary). 녹화 캐시에 쓰지 않음. FakeEngine 대본 테스트.

**Blocked by:** 01

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현(테스트 먼저): `runLoop`(runAct 본체)에 탐색 상태를 더해 act 와 루프를 공유. 탐색 툴 표 `EXPLORE_ACTIONS` = act − done + `report_finding`(kind·severity enum, summary·expected) · `end_exploration`(terminal); `toolSchemas`·`checkToolCall` 이 표를 받는다(기본 act). 발견: 가림 적용·상한에서 자름·비면 거부, steps = 루프가 실행한 액션 요약(`actionSummary`, 마지막 30), screen = 앱 패키지, `onFinding` 이 돌려준 아티팩트를 붙임. blocked 는 건너뜀으로 기록하고 계속(평가 뒤에 '건너뛴 영역'). 끝: covered(end_exploration)·budget-turns·budget-time·budget-cost(토큰 `maxTokens` — 단가 표가 없어 비용 대신)·blocked(반복 고리 등)·cancelled. 녹화 안 함. 요청 `mode: 'explore'` → Claude 실행기 탐색용 system. 대본 테스트 15 + 실행기 1, agent 357 통과.
- 실기기 확인(SM-N981N 설정 앱, 실제 모델, 15턴): scroll·tap 뒤 report_finding 1건 → end_exploration, covered, 모델 8회·입력 약 1.1만 토큰. 툴 사용은 의도대로.
- 발견한 것(티켓 03·07·09 전에 다룰 것):
  1. **재현 단계에 사람 이름**: 이름 없는 목록의 라벨을 첫 자식 글자로 만드는 규칙(`cacheLabelOf`) 때문에 `scroll list "박평오" down` 처럼 계정 이름이 들어갔다. PII 패턴은 이름을 못 잡는다(`SINCLAIR_AGENT_PII_TERMS` 를 주지 않으면). 발견은 Console 까지 가므로 단계 요약에서 스크롤 대상 같은 컨테이너는 역할만 쓰는 등 줄여야 한다.
  2. **탐색기 한계로 보이는 발견**: 디스플레이 밝기 슬라이더 값이 "155189248" 로 보인다는 issue — 앱 결함이 아니라 접근성 헬퍼가 슬라이더 원시 값을 그대로 내보낸 것으로 보인다(확인 안 함). 버그 배시가 걸러야 할 유형이자, 디바이스 레이어의 슬라이더 값 표현 문제일 수 있다(에이전트의 일반 판단에도 영향).
- 2026-11-28 후속(1번 고침, 테스트 먼저): 스크롤 단계는 대상의 역할·방향만 남긴다(`scroll list down`). 실기기에서 본 `scroll list "박평오" down` 을 그대로 재현한 테스트가 지킨다. 녹화 캐시의 재탐색 기술자는 그대로(재생에 필요).
  남은 위험: 탭·입력 대상의 라벨 자체가 사람 이름인 경우(연락처 행 등)는 그대로 단계에 남는다 — 개인정보 가림은 패턴과 `SINCLAIR_AGENT_PII_TERMS` 에 기댄다. 버그 배시 스킬(09)은 운영 계정을 쓰지 않고 테스트 계정 이름을 PII_TERMS 에 넣도록 안내한다.
