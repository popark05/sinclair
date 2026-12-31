# 0002. 엔진 계약 (Engine SPI)

- 상태: 승인
- 관련: specs/0001-architecture.md 엔진·러너 절, `packages/protocol/src/engine.ts`, 계약 스위트 `@sinclair/protocol/testing`

러너와 플랫폼 구현(engine-mobile, 향후 web) 사이의 계약. 타입은 `engine.ts`, 동작은 계약 스위트가 고정한다. 어떤 엔진이든 스위트를 통과해야 러너가 쓴다.

## 세 동사

- `observe()`: 현재 화면의 `SemanticNode` 트리. secure 노드의 `text/value` 는 뺀다(`redactTree`). `location` 은 선택. `observe({ pixels: true })` 는 스크린샷을 함께 주며 `atomic` 이 true 일 때만 트리와 같은 순간이다. 녹화 캐시의 앵커 검사(ADR 0003)는 이 호출을 쓴다. `still` 을 함께 주면 견줄 그림이라 움직임(웹의 애니메이션·입력 커서)을 멈추고 찍는다 — 멈출 방법이 없는 엔진은 무시한다(specs/0006). `system` 을 함께 주면 휴대폰 엔진은 상태 표시줄·내비게이션 막대의 자리와 키보드(`SystemUi`)를 싣고, 자리를 모르면 `unsupported-action` 을 던진다. 그런 것이 그림에 없는 엔진(웹)은 무시한다.
- `locate(query)`: 즉시 1회 조회. 재시도·strict 판정은 러너 몫. 결과는 `children` 없는 노드 목록이며 secure 내용은 뺀다.
- `act(what, options?)`(선택): 조작하고 화면이 잠잠해지면 그 화면까지 한 번에(specs/0011). `perform` 뒤 `observe` 와 같은 일을 기기 안에서 한다. 못 하면 아무것도 하지 않고 `undefined`, 전제를 어기면 `perform` 처럼 던진다. 화면이 바뀌어 누르지 않았으면 `outcome: 'moved'`. capability 로 세지 않는다. 지금은 `graph-explore` 만 쓴다.
- `perform(ref, action, arg?)`: 직전 observe/locate 의 ref 에 액션. 엔진은 ref 가 가리키던 노드를 기술자(role/testId/name/text/placeholder)로 현재 화면에서 다시 찾는다(dump 마다 ref 번호가 바뀔 수 있으므로). 같은 기술자가 여럿이면 모바일 엔진은 마지막으로 본 자리(rect)에 가장 가까운 노드를 쓴다. 못 찾으면 `not-found`. 모바일 엔진은 좌표 액션 전에 트리를 최소 두 번 더 읽어(rect 안정화 확인) 실기기에서 호출당 수백 ms 가 든다. 같은 엔진은 한 번에 한 호출자만 쓴다(locate 와 perform 사이에 다른 호출자의 locate 가 끼면 ref 가 다른 노드를 가리킬 수 있다).

## locate 매칭 규칙 (`locateInTree`, 단일 소스)

| 필드 | 규칙 |
| --- | --- |
| `role` | 정확 일치 |
| `name`, `text` | 문자열: 대소문자 무시 부분 일치. `exact: true` 면 대소문자 구분 정확 일치. 정규식: 정규식(g/y 플래그는 무시) |
| `name` (조작 역할) | button·checkbox·switch·radio·tab·link·menuitem 은 접근성 이름이 없으면 `text` 로 맞춘다(secure 제외) |
| `testId` | 정확 일치. Android resource-id 는 전체(`com.app:id/x`)와 짧은 이름(`x`) 모두 허용 |
| `placeholder` | 정확 일치 |
| `within` | 그 ref 의 자손(자기 자신 제외)으로 제한. 자손에서 **하나도** 못 찾을 때만 scope 의 rect 안에 완전히 놓인(경계 포함, 0 크기도 포함) 노드로 트리 전체를 다시 찾는다(bounds 체이닝 fallback). scope 자신과 그 조상은 제외하지만, rect 가 우연히 scope 안에 들어오는 다른 레이어의 노드는 맞을 수 있다. scope 가 없으면 빈 결과 |
| `nth` | within(fallback 포함) 적용 뒤 결과에서 0부터 세는 문서(DFS) 순서. 범위 밖이면 빈 결과 |

기본이 부분 일치인 이유: 모바일 접근성 이름은 "로그인 버튼" 처럼 꾸밈말이 붙는 경우가 많다. strict 모드에서 `ambiguous` 가 나면 `exact` 나 `testId` 로 좁힌다.

## perform 전제

| 액션 | 전제 | 어기면 |
| --- | --- | --- |
| `tap`, `double_tap`, `long_press` | 노드가 보이고 `disabled` 가 아님 | `not-actionable` |
| `type` | 편집 가능 역할(textbox, searchbox, combobox) | `not-actionable` |
| `check`, `uncheck` | checkbox, switch, radio. **토글이 아니라 목표 상태**: 이미 그 상태면 아무것도 하지 않고, 눌러도 바뀌지 않으면 실패. radio 는 `uncheck` 할 수 없다 | `not-actionable` |
| `scroll` | `arg` 는 `down\|up\|left\|right`(뒤에 `:slow` 를 붙이면 관성 없이 조금) | `not-actionable` |
| `scroll_to` | 대상이 스크롤 영역 안에 완전히 보일 때까지 민다(횟수 상한). 위쪽에 조금 잘린 것은 보이는 것으로 친다(더 당기면 새로고침이 될 수 있다) | `not-actionable` |
| `select` | combobox | `not-actionable` |
| 모든 액션 | `engine.actions` 에 있음 | `unsupported-action` |

## 오류 코드

`not-found`, `ambiguous`, `not-actionable`, `secure-read`, `unsupported-action`, `timeout`, `engine-closed`, `device-unavailable`, `device-error`(그 밖의 디바이스 레이어 실패). 엔진이 내는 것과 러너가 내는 것의 구분은 `engine.ts` 의 주석에 있다.

## capability

### 시스템 알림창

앱 위에 뜬 시스템 알림창(iOS 권한·소프트웨어 업데이트·저전력)은 루트의 첫 자식 `dialog`(testId `system-alert`, `systemAlertOf`)로 온다. 떠 있는 동안 앱은 입력을 받지 못하므로, 엔진은 창 밖의 노드에 대한 액션과 뒤로·키 입력을 `not-actionable`("시스템 알림창이 가림: …")로 거부한다. 창 안의 버튼은 누를 수 있다. 어느 층도 스스로 누르지 않는다: 버튼이 기기를 바꿀 수 있다("지금 설치"). 러너는 `not-found`·`ambiguous`·판정 실패의 메시지에 떠 있는 창을 덧붙이고, 가려진 앱 노드도 `locate`·`expect` 에는 그대로 보인다.

`session.openUrl?(url)` 은 session 안의 선택 메서드다(딥링크·주소). 스킴 없는 주소는 거부한다.

`session.home?()` 은 폰의 홈 화면 첫 페이지로 간다(선택). 앱은 종료하지 않는다. 홈 화면이 없는 엔진(웹)은 구현하지 않으며, 러너의 `app.home()` 은 그때 `unsupported-action` 이다. 홈 화면 앱(런처)은 `restart`·`open` 의 대상이 아니다. 그래도 그 앱 id 를 주면 디바이스 레이어가 홈으로 간다(전에 저장된 테스트가 돌게).

### 앱 사전 상태

`session.reset(target?, { permissions? })` 는 데이터를 지우고, 권한을 맞추고, 앱을 한 번 띄운다. `session.setPermissions?(permissions, target?)` 는 데이터를 두고 앱을 종료한 채 권한만 맞춘 뒤 다시 띄운다. 상태는 `allow`(이미 허용) · `deny`(물어도 창 없이 거부) · `ask`(물으면 창이 뜸). 못 하는 요청은 `unsupported-action` 이고, 요청한 권한 중 하나라도 못 맞추면 어느 권한도 바꾸지 않는다. 데이터를 지우므로 에이전트 툴로는 주지 않는다(테스트 코드만).

| | 데이터 지우기 | allow · deny | ask |
| --- | --- | --- | --- |
| Android | 됨 | 앱이 선언한 권한만 | 됨 |
| iOS 실기 | 안 됨(지우고 다시 설치해야 함) | 안 됨(공개 API 없음) | 됨(알림·전화 제외, 러너 0.4.0) |
| 웹 | 새 브라우저 컨텍스트 | 안 됨 | 안 됨 |

### 실패 진단

`diagnostics?({ sinceMs })` 는 실패를 설명할 앱 로그·크래시를 준다(선택). 대상은 엔진이 마지막으로 연 앱이고, 연 앱이 없으면 undefined. 러너는 **실패한** 시도에서만 restart 전에 부르고(막힘·건너뜀 제외, 상한 20초), 전문을 가려서 `device-log` 아티팩트로, 마지막 크래시 한 줄을 `attempt.finished.appCrash` 와 테스트 오류에 남긴다. 읽지 못해도 결과는 바뀌지 않는다(경고만). 구간은 시각이 아니라 길이(`sinceMs`)라 Android 는 기기 시계를 기준으로 센다.

| | 앱 로그 | 크래시 | 응답 없음 |
| --- | --- | --- | --- |
| Android | logcat 을 앱 uid 로 거름(최근 256KB) | 크래시 버퍼(자바·네이티브) | `am_anr` |
| iOS | 없음(호스트에서 읽을 길이 없다) | `devicectl` 의 크래시 기록. 앱이 앞 화면에 없으면 최대 6초 기다림 | 없음 |

구현한 선택 메서드로 결정(`capabilitiesOf`): `performAt` → pointer, `keyboard` → keyboard, `session` → session. 광고한 capability 는 호출이 되어야 한다.

## 러너 locator 의 정책 (`packages/runner` `screen`)

- strict: 액션·읽기는 정확히 하나에 맞아야 한다. 0개면 기한(기본 10초)까지 재조회한 뒤 `not-found`, 둘 이상이면 **대기 없이 즉시** `ambiguous`(중복은 기다려도 해소되지 않는 질의 문제로 본다. 전환 중 겹침이 문제가 되면 그때 정책을 바꾼다).
- 비활성(`disabled`) 노드는 기한까지 활성화를 기다린 뒤 `not-actionable`.
- `getByLabel(label)` 은 접근성 이름(`name`, Android contentDescription / iOS accessibilityLabel) 질의다. `labelFor` 관계는 아직 다루지 않는다.
- secure 노드는 `text/value` 읽기만 `secure-read` 로 거부하고 `type` 은 허용한다. 입력값이 러너 트레이스에 남지 않는 것은 트레이스가 생기는 티켓(05)에서 검증한다.
- `within(parent)` 는 부모를 먼저 strict 로 풀되 자식과 같은 기한을 쓴다(중첩 깊이만큼 기한이 늘지 않는다).
- 판정(`expect`, 기본 5초)도 같은 정책이다: 존재 판정(toBeVisible = 정확히 하나, toBeHidden = 없음)은 둘 이상 맞으면 `.not` 이어도 `ambiguous`, 내용·상태 판정은 노드가 하나일 때만 평가하며 노드가 없으면 `.not` 이어도 통과가 아니라 기한까지 기다린다(공허한 참 금지). `within` 의 부모가 없으면 자식은 "없음" 으로 본다.

- `getByRole(role, { name, near: { label, up, offset? } })` 는 같은 모양이 여럿일 때 같은 행의 글자로 좁힌다(`isNear`). `up` 단계 위의 묶음 안에 그 글자가 정확히 있어야 한다. 루트·스크롤 영역은 행이 아니다. 행 묶음이 없는 화면(웹의 `div` 행은 트리에 남지 않는다)은 `offset` — 그 글자가 대상보다 몇 칸 앞인가(음수면 뒤) — 으로 자리까지 본다. 단계·자리를 함께 두는 까닭: 글자만 보면 그 행의 버튼이 사라졌을 때 하나 남은 다른 행의 버튼을 누른다.
- 녹화도 같은 규칙이다: 같은 기술자가 여럿이면 `target.near` 를 남기고(`findNear`: 목표에 나온 글자 먼저, 바뀌는 값·가림에 걸리는 글자 제외, 앞뒤 어느 글자가 짝인지 분명하지 않으면 녹화하지 않음) 재생은 하나만 보여도 near 를 확인한다. 옛 control-plane 은 `near` 가 든 녹화를 거부한다.
- `scrollIntoView({ direction, maxScrolls, container })` 는 트리에 아직 없는 대상을 스크롤하며 찾는다(기본 아래로 10번). 화면이 더 움직이지 않으면 끝으로 보고 멈추고, 둘 이상 보이면 `ambiguous`.
- 테스트 시도 하나의 전체 기한은 기본 10분(`testTimeoutMs`, 0 이면 끔). 넘기면 `test-timeout` 이고, 늦게 깨어난 테스트 코드의 엔진 호출은 다음 테스트의 화면에 닿지 않는다(`attempt-engine.ts`).
- 처음 밀기 전에는 화면이 0.5초 그대로일 때까지 기다리고(로딩 중에 밀어 앞쪽을 지나치지 않게), 위로 찾다 끝에 닿으면 더 당기지 않는다(당겨서 새로고침).
- 에이전트 툴 `scroll_to(label, up|down)` 도 같은 정책으로 민다(`packages/agent/src/scroll-find.ts`). 다른 점: 글자로만 찾고(정확히 같은 것 먼저, 그다음 부분 일치, 입력 칸에 담긴 글자는 제외), 여럿이면 첫 번째에서 멈춰 모델이 고르며, 한 번에 15번까지, 넓은 목록에 없으면 나란한 옆 목록(`scrollPanesOf`)도 본다. 녹화에는 찾을 글자와 방향이 남고(`target` 없음) 재생이 같은 찾기를 한다. 이 액션이 든 녹화를 옛 control-plane 은 거부한다(저장 실패 경고, 테스트 결과는 그대로) — control-plane 을 먼저 배포한다.
- 파일 하나가 로드되지 않으면(60초 안에 끝나지 않는 최상위 await 포함) 그 파일만 `load-error` 로 실패하고 나머지는 돈다.

## 계약 스위트

`engineContractSuite(name, { makeEngine, scenario, navTimeoutMs? })`. `scenario` 는 엔진의 시작 화면에 대한 기대를 `LocatorQuery` 로 적은 것(전환 노드와 전환 뒤 질의, 입력 필드와 그 필드가 받는 글자, 비활성·secure·편집 불가 노드)이라 FakeEngine 은 로그인 화면으로, engine-mobile 은 실기기 앱 화면(Samsung 전화 앱: `digits` 입력 필드, 검색 버튼 → `search_src_text`)으로 만족시킨다. 비활성·secure 노드가 없는 시나리오는 그 검사를 `it.skip` 으로 드러낸다. 스위트는 사용자 경로(observe → locate → perform → 재관찰)만 쓴다.

## 스위트 자체의 검증 (실패 가능성)

스위트가 아무것도 못 잡는 동어반복이 아님을 확인하는 절차. FakeEngine 을 아래처럼 일부러 망가뜨리면 해당 케이스가 실패해야 한다(2026-11-07 확인).

| 손상 (`packages/protocol/src/testing/fake-engine.ts`) | 실패해야 하는 케이스 |
| --- | --- |
| `locate` 가 결과에 `value: 'leak'` 를 덧붙임 | "secure 노드는 … text/value 를 주지 않는다", "type 뒤 재조회하면 value 에 글자가 들어 있다" |
| `type` 의 편집 가능 역할 검사를 제거 | "편집할 수 없는 노드에 type 하면 not-actionable" |
| `actions` 에서 뺀 액션을 그대로 수행 | "actions 에 없는 액션은 unsupported-action" |

```bash
npx vitest run packages/protocol/test/fake-engine.contract.test.ts
```
