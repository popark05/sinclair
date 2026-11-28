# 녹화 캐시 (recording cache)

에이전트 `agent.act` 스텝이 실제로 한 액션을 의미 기술자(descriptor)로 기록해 두고, 다음 실행부터는 모델 없이 그대로 재생한다. 재생이 어긋나면 그 지점부터 에이전트가 이어받는다. 비용·시간을 줄이고, 같은 테스트를 결정적으로 만든다.

참고: `reference/e2e` 의 replay cache(설계만, 코드 복사 금지). 2026-11-14 조사 요약은 이 파일 끝 "참고에서 가져온 것".

## 결정 (2026-11-14, 사용자)

- **저장 위치**: control-plane 공유 저장(노드 하나가 녹화하면 플릿 전체가 재생). 저장소는 `CacheStore` 인터페이스로 교체 가능하게 두고, 먼저 로컬(메모리·파일) 구현 → control-plane 저장(SQLite)·HTTP 저장소 순서.
- **기본 모드**: 읽고 쓰기(`read-write`). `--cache off|read-only|read-write|strict`.
- **재탐색**: 정확히 하나 일치. 녹화한 정체 필드(역할·라벨(이름, 없으면 글자, 그것도 없으면 첫 자손 글자 — 실기기 YouTube 의 이름 없는 기록 줄)·testId·placeholder)가 모두 같은 노드가 현재 화면에 정확히 하나일 때만. 0개면 잠시 기다려 다시(상한), 둘 이상이면 곧바로 어긋남 → 이어받기. 가중치 점수(안전망의 `relocate`)는 쓰지 않는다.

## 범위

- 캐시하는 것: `agent.act` 만. `agent.assert`·`waitFor`·`extract` 는 늘 실제로 돈다 — 판정이 녹화를 확인하는 수단이라 판정을 재생하면 녹화가 스스로를 확인하게 된다.
- 녹화 때 그 화면에서 기술자가 정확히 하나로 정해지지 않는 대상이 있으면 그 act 는 녹화하지 않는다(재생할 수 없다).
- 기록하는 액션: 에이전트가 **성공적으로 실행한** 툴 호출(`tap`·`type`·`submit`·`scroll`·`back`). 거부·오류·안전망이 막은 호출, `done` 은 남기지 않는다. 자동 Incident 복구(권한 허용 등)는 기록하지 않는다 — 재생 때도 Incident 감지·복구가 그대로 돈다.
- `type` 의 글자는 그대로 기록하되, 비밀값은 자리표시(`{{secret:NAME}}`)로만 남기고 재생 때 그 실행의 비밀값으로 채운다. 화면에서 읽은 값·날짜를 입력한 액션은 gap(아래 '이번 실행의 값')이다.

## 키

`sha256(canonical JSON)` 의 16진수 — 저장소 키이자 파일 이름.

`{ schema: 'rc-1', policy: 'exact/2', testId, platform, appId, instruction(정규화: CRLF→LF, NFC, trim), callIndex }`

- `callIndex`: 같은 테스트 안에서 같은 instruction 의 act 가 몇 번째인가(테스트 안 위치가 아니다 — 앞에 선택적 스텝이 끼어도 번호가 밀리지 않게).
- `appId`: 테스트가 연 앱(엔진이 아는 foreground 패키지, 모르면 빈 값).
- 모델·엔진 버전은 넣지 않는다(릴리스마다 캐시 전체가 식지 않게). 정책·스키마가 바뀌면 `schema`/`policy` 를 올려 전부 새로 녹화.
- 타깃(기기)은 넣지 않는다: 같은 앱이면 기기가 달라도 같은 녹화를 쓰고, 어긋나면 이어받는다.

## 항목 (CacheEntry)

```
{ schema, createdAt, recordedBy: { agentId?, deviceModel?, model? },
  start: { app?: string },                                  // 전제: 재생 시작 화면의 foreground 앱
  actions: Array<{ tool: 'tap'|'type'|'submit'|'scroll'|'back', target?: Target, text?: string, direction?: 'up'|'down', summary: string }>,
  end: { anchors: Target[], gone?: Target[] } }             // 결과 화면에 새로 나타난 이름 있는 노드(최대 8), 사라진 노드 gone(최대 8, 09)
Target = { role, label?, testId?, placeholder? }
```

상한: 액션 50개, 글자 4096자, 항목 64KiB.

## 기록 시점 (검증 뒤에만)

- act 가 성공(done)하면 항목을 **스테이징**한다. 테스트(Attempt)가 끝날 때, 그 act **뒤에 검증 스텝이 통과했으면** 커밋한다.
- 검증 스텝: locator `expect(...)` 통과, `agent.assert` 참, `agent.waitFor` 충족. (`extract`·다른 act·테스트 통과 자체는 아니다.)
- 테스트가 실패하면 그 뒤의 정리 스텝은 확인으로 치지 않는다. 확인되지 않은 스테이징은 버리고, 그 테스트에서 재생에 쓴 항목이 실패와 함께였다면 지운다(eviction). 모델에 닿지 못한 실패(`agent-config`·네트워크)·취소는 아무것도 지우지 않는다.
- 재생이 그대로 통과한 항목은 다시 쓰지 않는다(createdAt 유지).

## 재생

1. 키로 조회. 없으면 live(에이전트), `cache: 'live'`.
2. 전제: `start.app` 이 현재 foreground 앱과 다르면 live.
3. 액션마다: 관찰 → 대상 정확히 하나 찾기(0개면 100·300·600·1000ms 다시, 상한 3초) → 엔진 실행(엔진이 액션 뒤 화면 전환을 기다린다). `type` 은 자리표시를 이번 실행의 비밀값으로.
4. 끝: end anchor 의 **과반**이 현재 화면에 있어야 한다(상한 5초 폴링 — 끝 화면에 섞이는 자동재생 영상 버튼·광고 같은 우연한 UI 때문에 전부가 아니다). 그리고 재생 전 화면과 달라졌어야 한다. 통과하면 화면이 1.5초 잠잠해질 때까지 기다린다(상한 8초 — 재생은 모델 생각 시간이 없어 늦게 채워지는 검색 결과를 판정이 비어 있는 채로 보지 않게).
5. 모두 통과 → `cache: 'replayed'`, 모델 호출 0.

## 사라진 노드 (gone, 09)

삭제·닫기·지우기 스텝은 새로 나타나는 노드가 없어 `end.anchors` 가 비고, 화면 서명이 조금 달라지기만 해도 재생이 성공했다. 녹화는 시작 화면에 있었다가 끝 화면에서 사라진 이름 있는 노드(기술자 기준, 끝에 같은 기술자가 하나라도 남으면 제외, 입력칸은 이름이 정체, 숫자 두 자리 이상·가림·secure 제외, 최대 8)를 `end.gone` 으로 남긴다. 재생은 **재생 시작 화면에 있던** gone 대상의 과반이 사라졌는지 본다(이미 없던 것은 증거가 아니다). 정책 `exact/5`.

## 바뀌는 글자 (10)

끝 anchor·gone 에서 `isVolatileLabel` 글자를 뺀다: 숫자 두 자리 이상, 단위가 붙은 한 자리 숫자(`5분 전`·`3건`·`5월`·`9시`), 숫자 없는 상대 표현(`방금`·`어제`·`오늘`·`이번 주`), 영어 대응(`ago`·`just now`·`3 results`·`5pm`), 배지 개수(`알림, 9+`·`채팅 (2)`·숫자만 있는 `2`). 정책 `exact/8`.

## 녹화 안 한 이유 (11)

성공한 act 가 녹화되지 않으면 이유를 `TestResult.cache.notRecorded[{stepIndex, reason}]` 와 act 스텝 줄(` [녹화 안 함: …]`)에 남긴다: `ambiguous-target`(대상이 그 화면에서 하나로 안 정해짐)·`leak`(대상 글자가 가림에 걸림)·`first-gap`(첫 입력부터 이번 실행의 값)·`too-many-actions`·`no-action`. gap 으로 앞부분만 저장한 수는 `cache.gapped`. 키는 있을 때만 붙는다(기존 `{saved, unconfirmed, evicted}` 모양 유지). 이벤트 스키마는 그대로다.

## 이번 실행의 값 (gap, 08)

`type` 의 글자가 목표에 적힌 값이거나 모델이 지은 값이면 재생한다. 아래면 이번 실행의 값이라 그 액션부터 gap 이다 — 항목은 그 앞 액션까지(`actions`), `end.anchors` 는 비고, `gap: { reason }` 이 붙는다. 첫 액션이 gap 이면 저장하지 않는다.

- `whole-node`: 이 act 에서 본 화면의 어떤 노드의 이름·글자 전체와 같다(입력칸은 이름만, secure 노드 제외).
- `minted-token`: 공백 없는 한 덩어리에 숫자가 있고(TK-4972, 482913) 어떤 노드에 한 단어로 보였다.
- `date`: 날짜·시각 모양(`2026-11-28`, `11/28/2026`, `9:30`, `2026년`, `11월 28일`).
- `pixels`: 모델이 스크린샷을 받았고 값이 목표에 없다.
- 여러 칸에 이어 친 값(사이에 탭만 끼면 한 줄)은 이어 붙여 `whole-node`·`minted-token` 을 다시 본다 — 한 자리씩 나눠 친 코드는 첫 조각부터 gap.
- 비밀값 자리표시(`{{secret:…}}`)는 gap 이 아니다.

재생은 gap 항목의 앞 액션을 하고 끝 확인 없이 `diverged`(이유 `이번 실행의 값이 필요함(reason)`)로 이어받는다. strict 에서도 gap 자리는 어긋남(`cache-stale`)이 아니라 live 로 이어받는다. 정책 `exact/4`(옛 녹화는 옛 값을 담고 있을 수 있어 모두 새로 만든다).
한계: SemanticNode 에 입력칸 목적(일회용 코드 칸 같은)이 없어 칸 종류로는 가르지 않는다. 화면에 한 번도 안 보인 값(SMS 로 받은 코드)은 목표에 적지 않았다면 모델이 지어낸 값과 구별되지 않는다 — 이런 값은 `secret()`/`enter_secret` 으로 준다.

## 이어받기

- 어긋남(대상 없음·애매함·액션 오류·끝 anchor 불일치)이 **액션을 하나 이상 실행한 뒤** 나면, 그 화면에서 `runAct` 를 돌리되 목표 옆에 "이미 한 액션(요약)·멈춘 곳·이유, 다시 하지 말고 현재 화면에서 이어서" 를 알린다. `cache: 'handed-off'`. 에이전트가 끝까지 해내면 녹화를 처음부터(재생분 + 이어받은 분) 다시 스테이징. 끝 anchor 는 재생 시작 화면 기준으로 계산한다(`anchorsFrom`).
- 첫 액션 전에 어긋나면 이어받기가 아니라 live(`cache: 'live'`, 사유 기록).

## 모드

| 모드 | 재생 | 기록·지우기 |
| --- | --- | --- |
| `off` | ✗ | ✗ |
| `read-only` | ✓ | ✗ |
| `read-write` (기본) | ✓ | ✓ |
| `strict` | ✓, 어긋나면 이어받지 않고 실패(errorCode `cache-stale`), 녹화 없으면 실패(`cache-miss`) | ✗ |

- 재시도 Attempt(attemptNo > 1)는 재생하지 않는다(기록만).

## 보고

- `step.recorded.cache`: `replayed | handed-off | recorded | live`(protocol 에 이미 있음). `recorded` 는 live 로 돈 뒤 커밋된 스텝 — 커밋은 Attempt 끝에 정해지므로 스텝 이벤트는 `live` 로 먼저 나가고, 커밋 결과는 Attempt 의 캐시 요약으로 남긴다(티켓 01 에서 확정).
- act 스텝 instruction 에 재생 표시: `act "…" → 재생 3/3` / `→ 재생 2/3 뒤 이어받음(사유) → …`.
- Console: Cycle 의 녹화 캐시 적중(재생·이어받음·live 스텝 수, 아낀 모델 호출 추정).

## 참고에서 가져온 것 (reference/e2e, 설계만)

act 만 캐시, 검증 뒤 Attempt 끝 커밋·실패 시 eviction, callIndex 를 instruction 반복 번호로, 모델·엔진 버전을 키에서 뺌, 정확히-하나 재탐색과 0개일 때 백오프, end anchor 로 기계적 사후 확인 + 재생이 변화를 만들었는지, 중간 이어받기에 재생한 접두부를 글로 전달, 재시도는 재생 안 함, strict 는 어긋나면 실패, 바뀌지 않은 항목은 다시 쓰지 않음, 저장소 인터페이스 `read/write/delete`.
