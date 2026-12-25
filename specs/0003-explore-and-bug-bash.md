# 0003. 탐색(explore)과 버그 배시(bug bash)

- 상태: 초안
- intent: intent/0002-explore-and-bug-bash.md
- 참고: `reference/e2e` 의 `e2e explore`·bug bash 스킬(`docs/explore.mdx`, `docs/bug-bash.mdx`) — 설계만 참고, 코드 복사 없음

목표 하나만 받아 앱을 조작하며 이상한 점을 기록하는 **탐색**과, 탐색 여럿을 기기마다 동시에 돌리고 **실패하는 재현 테스트가 있어야만 버그로 확정**하는 **버그 배시**를 더한다. 회귀 검증(Cycle·Verdict)과 섞이지 않는다.

## 결정 (2026-11-28, 사용자)

| 열린 질문 | 결정 | 까닭 |
| --- | --- | --- |
| 탐색은 새 동사인가 | **`agent.act` 루프의 변형**(`runExplore`). 같은 툴 루프·안전망·Incident·Ledger·비밀값·PII 가림을 쓰고, 발견 기록 툴과 끝 조건만 다르다. 처음엔 CLI·데몬 전용(테스트 파일 안 사용은 나중) | e2e 도 act 와 같은 모델·툴·규칙. 실기기에서 다듬은 루프 품질을 그대로 얻는다 |
| control-plane 모델링 | **Run 의 한 종류** `kind: 'explore'` | 클레임·기기 lease·heartbeat·Ingest·아티팩트 업로드·대체 Run 을 그대로 쓴다. Verdict·매트릭스에서는 뺀다 |
| 버그 배시 실행 주체 | **코딩 에이전트 스킬 먼저**(`.claude/skills/bug-bash`). 서버(Console 에서 시작)는 나중 | 재현 테스트 작성·판단은 코딩 에이전트의 일. 서버에 실행 환경을 처음부터 두지 않는다 |
| 모바일의 "라우트 목록" | **사람이 앱 id 와 영역 목록을 준다** → 스킬이 charter 를 쓴다. 화면 지도 자동 생성은 다음 단계 | 단순하고 예측 가능. 지도 품질에 결과가 좌우되지 않는다 |
| 러너 태그 | 기존 규칙 그대로: **테스트 제목의 `@태그`**(control-plane `tagsOf`). 재현 테스트 제목에 `@bugbash`. Cycle `suite.excludeTags` 를 더해 러너가 그 태그의 테스트를 건너뛴다(attempt 를 만들지 않음 — `skipTests` 와 같은 길) | 새 태그 문법을 만들지 않는다. Cycle 의 기본 실행에서 재현 테스트가 빠진다 |
| 심각도·Issue | 발견 = `kind: issue \| warning` + `severity: critical \| high \| medium \| low`. 발견 자체에는 Issue 서명을 만들지 않는다 — **확정된 버그는 재현 테스트의 실패로 기존 Issue(서명 묶음 + 사람 분류)에 들어간다** | 같은 결함을 여러 탐색이 찾아도 재현 테스트 실패 서명으로 한 Issue 에 묶인다. 새 서명 규칙이 필요 없다 |
| EverMock 오류 경로 | 이번 범위 밖. charter 관점 "오류 경로" 는 앱이 스스로 내는 오류(잘못된 입력·빈 상태·권한 거부)만 | 탐색 중 mock 전환은 기기·프록시 상태를 바꿔 다른 탐색과 간섭한다 |

## 계약

### protocol (계약 테스트 먼저)

```ts
// 발견 하나. 요약·기대·근거에는 비밀값·PII 가 들어가지 않는다(가림 규칙 그대로)
export interface Finding {
  findingId: string;                 // runId 안에서 유일
  kind: 'issue' | 'warning';         // issue = 결함으로 보임, warning = 개선·의심
  severity: 'critical' | 'high' | 'medium' | 'low';
  summary: string;                   // 한 줄(≤200자)
  expected: string;                  // 기대 동작(≤300자)
  steps: string[];                   // 재현 단계 = 그때까지 실행한 액션 요약(녹화 캐시의 actionSummary 와 같은 형식), ≤30
  screen?: string;                   // 그 순간의 화면 식별(앱 패키지·제목)
  appCrash?: string;                 // 이 발견까지의 사이에 앱이 죽음·응답 없음(한 줄, 전체는 device-log 아티팩트)
  artifacts?: AttemptArtifact[];     // 그 순간의 스크린샷·화면 트리(기존 아티팩트 업로드 경로)
}

// 새 이벤트 두 개(RunEvent 합집합에 추가, parseRunEvent 닫힌 검증)
interface FindingRecorded extends Base { type: 'finding.recorded'; finding: Finding }
interface ExploreFinished extends Base {
  type: 'explore.finished';
  endedBy: 'covered' | 'budget-turns' | 'budget-time' | 'budget-cost' | 'blocked' | 'cancelled';
  assessment: string;                // 끝 평가(≤1000자): 무엇을 덮었고 무엇을 못 봤는지
  usage?: StepUsage;                 // 모델별 사용량
}
```

`run.started` 에 `kind?: 'tests' | 'explore'`(없으면 tests). 탐색 Run 의 이벤트 순서는 `run.started(kind explore)` → `finding.recorded`* → `explore.finished` → `run.finished`. attempt 이벤트는 없다.

### agent

```ts
export interface ExploreOptions extends Omit<ActOptions, 'replayedPrefix' | 'anchorsFrom'> {
  budget: { maxTurns: number; timeoutMs: number; maxTokens?: number }; // 비용 예산은 토큰으로(리포에 단가 표가 없다) — 넘으면 endedBy budget-cost
  onFinding?: (f: Omit<Finding, 'artifacts'>) => Promise<AttemptArtifact[] | void> | AttemptArtifact[] | void; // 러너가 그 순간의 스크린샷·트리를 남기고 아티팩트를 돌려준다
}
export interface ExploreResult { findings: Finding[]; endedBy: ExploreFinished['endedBy']; assessment: string; turns: number; modelCalls: number; usage?: StepUsage }
export function runExplore(engine: Engine, goal: string, opts: ExploreOptions): Promise<ExploreResult>;
```

- 실행기 요청에 `mode: 'explore'` — Claude 실행기는 탐색용 system(act 공통 규칙 + 탐색 규칙, done 줄 없음)을 쓴다.
- 닫힌 툴 = act 의 툴에서 `done` 을 빼고 `report_finding { kind, severity, summary, expected }`, `restart_app`(앱 종료 후 다시 실행 — 재시작 뒤 상태 관점), `end_exploration { assessment }`(terminal) 를 더한다. `blocked` 는 탐색을 끝내지 않고(그 영역을 건너뜀) 평가에 남긴다. 단일 action spec 에서 툴 스키마를 만들고 계약 테스트가 지킨다.
- 실패한 스텝(error·rejected·안전망)은 탐색을 끝내지 않는다. 반복 고리 Incident 는 알림 뒤에도 계속되면 `endedBy: blocked`.
- `steps` 는 루프가 실행한 액션의 요약(녹화 캐시 `actionSummary`)에서 만든다 — 모델이 쓴 재현 단계를 믿지 않는다.
- 탐색은 녹화 캐시에 쓰지 않는다.
- 자동 점검(모델 없음, `ui-audit.ts`): 관찰한 화면마다 이름 없는 컨트롤을 찾아 `warning`·`low` 발견으로 남긴다. 탐색 하나에 다섯까지, 같은 컨트롤은 한 번, 이미 보고된 것(목표에 붙어 온 knownFindings)은 뺀다. 다른 컨트롤 안의 것·스크롤 영역의 첫/마지막 항목(가장자리에 걸쳐 글자가 아직 없다)·시스템 알림창은 보지 않는다. knownFindings 는 issue 를 먼저 싣는다.

### runner / runner-agent

- `runExploreRun(engine, { goal, budget, app })`: `app.restart(앱)` 으로 시작해 `runExplore` → 발견마다 스크린샷·트리 아티팩트 → 이벤트.
- 앱 크래시는 모델이 보고하지 않아도 `critical` 발견이 된다. 앱이 앞에서 사라졌거나 오류 창이 떴을 때·`restart_app` 전·결함 보고·끝에서 새 크래시를 읽고, 결함 보고 때 있으면 따로 남기지 않고 그 발견의 `appCrash` 로 붙인다. 같은 크래시는 한 번만.
- CLI `sinclair-agent explore --control-plane --cycle --target --goal "..." [--app|--ios-app] [--max-turns 40] [--max-minutes 15] [--max-tokens]`. 종료 코드: 0 = issue 없음, 1 = issue 있음, 2 = blocked/기기 불가.
- 데몬: 클레임한 Run 이 `kind: 'explore'` 면 테스트 대신 탐색을 돈다(기기 하나에 탐색 하나 — 기기 lease 그대로).
- 러너 `excludeTags`: 제목의 `@태그` 가 겹치는 테스트는 attempt 없이 건너뛴다(리포트 `excludedByTag`). Cycle `suite.excludeTags` → 클레임 응답 → 데몬이 전달, `run --exclude-tags`. 태그 규칙은 protocol `testTags`·`hasAnyTag` 한 곳(필수 태그와 같다).

### control-plane / Console

- `POST /cycles/:id/runs { targetId, kind: 'explore', explore: { goal, budget } }`. 탐색 Run 은 Verdict·매트릭스·재시도 한도에 들지 않는다(대체 Run 은 그대로 — 버려지면 같은 목표로 다시).
- `GET /runs/:id` 에 `kind`, `findings`(같은 findingId 는 하나), `explore`(endedBy·assessment·usage).
- 목표·예산은 protocol `parseExploreRunSpec` 로 닫힌 검증(목표 1000자, 턴 1~200, 시간 1초~2시간, 토큰 선택).
- 클레임 본문 `kinds?: ('tests' | 'explore')[]`(기본 `['tests']`): 탐색 Run 은 `explore` 를 밝힌 에이전트만 받는다 — 탐색을 모르는 옛 에이전트가 탐색 Run 을 테스트 Run 으로 돌리지 않게. 응답의 `run` 에 `kind`·`explore`.
- Cycle 뷰: `runs` 행에 `kind`, 별도 `explores[]`(runId·targetId·goal·state·deviceId·endedBy·issues·warnings, 대체된 Run 제외). 탐색 Run 만 있는 Cycle 은 `draft` 라 Run 을 계속 등록할 수 있다(버그 배시용 Cycle).
- 버려진 탐색 Run 의 대체는 같은 kind·explore 를 잇고, 테스트 재시도 수(`retriesUsed`)를 쓰지 않는다(따로 세고 같은 `retryLimit` 상한).
- Console: Cycle 화면에 "탐색" 칸(목표·기기·발견 수(issue/warning)·평가), 발견 상세(단계·기대·스크린샷).

### 버그 배시 스킬 (`.claude/skills/bug-bash`)

입력: 앱 id(플랫폼별), 영역 목록, (선택) 브랜치 diff.
1. 영역마다 charter 5~10개(한 문장 목표 + 관점 하나: 첫 사용자 / 숫자·문구 / 엣지 입력 / 재시작 뒤 상태 / 오류 경로).
2. Cycle 하나에 charter 마다 탐색 Run 을 등록 → Fleet 의 쓸 수 있는 기기 수만큼 동시에 돈다.
3. 발견을 모아 알려진 원인(탐색기 한계·기기/네트워크·의도된 설계·시드 데이터)을 이유와 함께 버린다.
4. 남은 발견마다 재현 테스트 `@bugbash`: `app.restart` + `agent.act` 단계 + 마지막 `agent.assert`(기대 동작).
5. 재현 테스트를 돌려 **그 결함으로 실패한 것만** 버그로 확정(다른 이유의 실패는 버림 — 오탐 금지).
6. 보고: 확정 버그(재현 테스트·단계·근거) → 로컬에서 확인할 수 없는 위험 → 버린 발견(이유별) → 경고.

재현 테스트의 수명: `@bugbash` 는 기본 Cycle(`excludeTags: ['bugbash']`)에서 빠진다. 고친 빌드에서 통과하면 태그를 떼 회귀 테스트가 되고, 처음 통과한 실행부터 녹화 캐시가 재생한다.

## 안전

- 기본 금지: 결제·탈퇴·삭제처럼 되돌릴 수 없는 동작. charter 목표 문장에 "결제 전에 멈춘다" 같은 금지를 스킬이 늘 붙인다. 운영 계정·운영 서버는 쓰지 않는다(스킬이 확인을 요구).
- 비밀값·PII: 발견의 요약·기대·단계와 Console 기록에 남지 않는다(가림 그대로, 비밀값 흐름으로 확인). 스크린샷은 가림 규칙을 따른다. 단계 요약에서 스크롤 대상은 역할만 쓴다(이름 없는 목록의 첫 자식 글자 — 계정 이름 — 가 새던 것). 탭·입력 대상의 라벨 자체가 사람 이름이면 가림은 패턴·`SINCLAIR_AGENT_PII_TERMS` 에 기댄다 — 스킬은 테스트 계정을 쓰고 그 이름을 PII_TERMS 에 넣게 한다.
- 비용: 탐색마다 예산. 끝날 때 모델별 사용량.

## 티켓 (순서)

1. protocol: `Finding`·`finding.recorded`·`explore.finished`·`run.started.kind` + 계약 테스트
2. agent: `runExplore`(툴 `report_finding`·`end_exploration`, 예산, 실패 스텝 계속, steps 는 액션 요약) — FakeEngine 대본으로
3. runner-agent: `explore` CLI(+ 아티팩트) → control-plane Ingest 까지
4. control-plane: 탐색 Run 등록·Verdict 제외·`GET /runs/:id` 의 findings
5. 데몬: `kind: explore` Run 실행
6. 러너 `excludeTags` + Cycle `suite.excludeTags`
7. Console: 탐색 칸·발견 상세
8. 결함 심은 샘플 앱(Android, 5개 이상: 문구 오류·잘못된 합계·재시작 뒤 상태 유실·오류 화면 없음·음수 수량) — 성공 기준 측정용
9. 버그 배시 스킬 + 실기기 종단(Android 2 + iPhone 1, 성공 기준)

## 성공 기준

intent 0002 그대로: 샘플 앱에서 심은 결함의 과반을 재현 테스트 실패로 확정, 확정 버그 중 오탐 없음, 재현 테스트는 기본 Cycle 에서 빠지고 고친 뒤 녹화 재생으로 돈다, 탐색은 예산을 넘지 않고 실패 스텝이 있어도 평가까지 끝난다, 근거·Console 에 비밀값 없음.

## 아직 정하지 않은 것

- 탐색을 테스트 파일 안에서도 쓸지(`agent.explore`) — 1~7 뒤에 쓰임새를 보고.
- 화면 지도 자동 생성(영역 목록 없이) — 다음 단계.
- iOS 샘플 앱 — Android 샘플로 먼저 기준을 재고, iPhone 은 공개 앱(설정)으로 탐색만 확인할지 정한다.
- 앞 탐색의 발견을 다음 charter 에 알릴지(같은 결함을 여러 탐색이 반복 보고 — 실측 9개 중 7개). 지금은 거르기 단계에서 사람이 합친다.

## 실측 (2026-11-29, Android 1대)

정답을 모르는 에이전트가 스킬만으로: 심은 결함 5/6 확정, 오탐 0, 심지 않은 실제 결함 1 확정. 놓친 재시작 결함 때문에 탐색 전용 툴 `restart_app` 을 더했다(재시작 관점 charter 로 찾음 확인). 다기기(Android 2 + iPhone 1) 측정은 남음. 증거 `.scratch/explore/evidence/bugbash-2026-11-29.json`.

2차(같은 날, Android 1 + iPhone 1 한 Cycle): 심은 결함 6/6 확정, 오탐 0, 두 기기 동시 탐색, iPhone 은 설정 앱 읽기 전용 탐색만(발견 0, 첫 러너 기동 실패 뒤 재시작으로 동작). 에이전트가 앞 실행의 누락(재시작)을 스킬 이력으로 알고 있어 D3 은 편향 가능. 증거 `bugbash-2026-11-29-two-devices.json`, 후속 `.scratch/explore/issues/10-bugbash-followups.md`.
