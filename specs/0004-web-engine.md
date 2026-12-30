# 0004. 웹 엔진 (engine-web, Chromium)

- 상태: 구현됨(2026-11-29, 티켓 01~07). 휴대폰 흉내는 2026-12-30 에 더했고 실제 Chrome 에서 확인했다(티켓 08)
- 관련: intent/0003-web-platform.md, specs/0002-engine-contract.md(엔진 계약 — 바꾸지 않는다), 티켓 `.scratch/web-engine/issues/`

## 결정 (2026-11-29, 사용자)

| 항목 | 결정 |
| --- | --- |
| 브라우저 | Chromium 데스크톱 먼저. Firefox·WebKit 은 뒤. 휴대폰 흉내는 2026-12-30 에 더함(모바일 웹도 대상) |
| 실행 위치 | 기존 runner-agent 노드. Fleet 에 브라우저 슬롯을 기기처럼 보고 |
| Studio | 다음 묶음 |

## 결정 (설계)

| 항목 | 결정 | 까닭 |
| --- | --- | --- |
| 패키지 | `packages/engine-web`(protocol 에만 기댐, 의존 방향 `protocol ← engine-web ← runner·apps` — engine-mobile 과 같은 자리). 의존성 `playwright-core`(브라우저 동봉 없음) | 러너는 엔진 계약만 안다 |
| 브라우저 해석 | `SINCLAIR_WEB_BROWSER`(실행 파일) → 설치된 Google Chrome(`channel: 'chrome'`) → Playwright 캐시의 Chromium. 없으면 `device-unavailable` 과 안내 | 사내망에서 내려받기에 기대지 않는다(스파이크: 이 맥의 Chrome 158 로 기동 1.4초) |
| 화면 트리 | CDP `Accessibility.getFullAXTree`(역할·이름·값·상태 — 레이블 연결은 브라우저가 계산) + `DOMSnapshot.captureSnapshot`(위치·속성)을 backendNodeId 로 합쳐 `SemanticNode`. `data-testid` → testId, 이름 있는 노드(버튼·제목·링크)는 자기 아래 글자를 `text` 로도(Android Button·TextView 의 text 와 같은 뜻 — `getByText` 가 플랫폼 사이에서 같게 찾는다, 티켓 04), `placeholder`, `type=password` → secure, 보이지 않는(크기 0·화면 밖은 남김) 노드·generic·장식은 접고 글자(StaticText)는 부모 `text` 로. 스파이크: 21ms | 모바일과 같은 트리 모양이라 locate 규칙·에이전트 관찰·녹화 기술자·Inspector 가 그대로 |
| 역할 | ARIA 역할을 그대로 쓰되 protocol 이 쓰는 이름으로 맞춘다(`textbox`·`searchbox`·`combobox`·`button`·`link`·`checkbox`·`radio`·`switch`·`heading`·`image`(img)·`list`·`listitem`·`tab`·`slider`·`dialog`). 표는 engine-web 한 곳 | 계약의 역할 전제(type 은 textbox 등)와 같다 |
| ref | dump 마다 DFS 순번 `@w0…`, 엔진이 ref → 기술자를 기억해 perform 때 지금 트리에서 다시 찾는다(계약대로) | engine-mobile 과 같은 규칙 |
| 조작 | 다시 찾은 노드의 backendNodeId 로 스크롤해 보이게 한 뒤 좌표로(`page.mouse`, 키보드). `type` 은 포커스 후 `keyboard.insertText`, `clear` 는 전체 선택 + 지우기, `select` 는 select 요소 값, `scroll` 은 그 노드의 wheel | 사람이 하는 입력과 같은 경로(이벤트가 실제로 발생) |
| 안정화 | 액션 뒤 화면이 바뀌기를 `settleChangeMs`(1초)까지, 바뀌면 잠잠해질 때까지(트리 비교 — engine-mobile 의 규칙 재사용) + 탐색·로딩 중(`page.waitForLoadState('domcontentloaded')`) | 알려진 실수(탭 직후 옛 화면)를 웹에도 |
| 세션 | `open(url)` 은 그 URL 로 이동, `back` 은 브라우저 뒤로, `restart(url?)` 는 페이지를 닫고 새 탭으로 처음 URL(쿠키·저장소 유지 — 모바일 '앱 다시 띄우기' 와 같은 뜻), `reset()` 은 새 브라우저 컨텍스트(데이터 지움) | `app.restart` 의 뜻을 플랫폼 사이에서 맞춘다 |
| 앱 식별 | 웹의 '앱' 은 **origin**(`https://shop.example.com`). `observe().location` 은 지금 URL, 녹화 키의 앱은 origin(러너의 appPackageOf 와 같은 자리에 웹용 규칙) | 녹화가 같은 사이트에서만 재생 |
| 대화상자 | JS `alert/confirm/prompt` 는 기본으로 받아들이고(accept) 이벤트로 남긴다 — 에이전트·테스트가 막히지 않게. 정책은 엔진 옵션 | 모바일 권한 창 Incident 와 같은 생각 |
| 스크린샷 | `page.screenshot`(뷰포트), `observe({pixels})` 는 트리와 같은 순간이 아님(`atomic: false`) | 녹화 앵커 검사는 트리로 |
| 플랫폼·타깃 | protocol `DEVICE_PLATFORMS` 에 `web`. 타깃 `{ id, platform: 'web', model?: 'chromium' }`. 기기 id `<agentId>:web-chromium-<n>`(기기 lease 가 id 로 독점을 가르므로 Fleet 전체에서 유일 — 노드 이름을 앞에, 티켓 04), `run --engine web` 은 `web-chromium-1`, model `Chromium`, osVersion 브라우저 버전 | 기존 Fleet·lease·조건 타깃을 그대로 |
| 노드 | `sinclair-agent run|daemon --engine web --app <시작 URL>`, `--web-slots N`(web 기본 2, 그 밖 0 — 동시 브라우저 수). mobile 데몬에 `--web-slots N --web-app <URL>` 을 주면 모바일 기기와 브라우저 슬롯을 함께 보고하고 lease 받은 기기에 맞는 엔진으로 돈다(웹 슬롯은 데몬이 준비할 것이 없어 워커가 브라우저를 직접 띄운다) | 한 노드가 기기와 브라우저를 함께 |
| 에이전트 | 관찰 렌더·안전망·Ledger 는 SemanticNode 라 그대로. Android 전용 Incident(권한·런처)는 웹 트리에서 걸리지 않는다. `submit` 은 Enter, `back` 은 브라우저 뒤로 | 별도 에이전트 없음 |
| 탐색 | 그대로(`--engine web` 의 explore·데몬 탐색 Run) | |
| 휴대폰 흉내 | 엔진 옵션 `mobile`·`viewport`·`scale`·`userAgent`, 노드는 `--web-view desktop\|mobile\|<가로>x<세로>\|mobile:<가로>x<세로>`(데스크톱 기본 1280×800, 휴대폰 390×844). `mobile` 은 Chromium 의 휴대폰 배치(viewport 메타를 따름)·터치·휴대폰 사용자 에이전트를 함께 켠다. 누르기·길게 누르기·끌기는 CDP 터치 이벤트로 보낸다. 좌표와 그림은 언제나 CSS px 이고 `scale` 은 페이지가 보는 `devicePixelRatio` 만 바꾼다 | 모바일 웹은 배치와 이벤트가 다르다(hover 없음, 접힌 메뉴). 같은 계약 스위트를 두 모습으로 돌린다. Chromium 이라 실제 iPhone 의 Safari 와는 다르다: 그쪽은 iOS 엔진으로 Safari 앱을 연다 |

## 범위 밖

Firefox·WebKit, 실제 휴대폰 브라우저의 흉내(글꼴·주소창·Safari 의 동작), Studio, 로그인 상태 저장(storageState), 네트워크 모킹(EverMock 보류와 함께), 파일 업로드·다운로드, 여러 탭·iframe 안 조작(첫 묶음은 최상위 문서 — iframe 노드는 트리에 보이되 조작은 뒤), 원격 브라우저 그리드.

## 티켓

`.scratch/web-engine/issues/` — 01 protocol `web` + engine-web 골격·브라우저 해석·observe/locate(계약 스위트의 관찰 부분) → 02 perform·안정화·keyboard·performAt(계약 스위트 전부) → 03 세션·앱 식별(origin)·대화상자·러너 녹화 키 → 04 runner-agent `--engine web`·Fleet 브라우저 슬롯·데몬 혼합 Cycle·Console 표시 → 05 웹 샘플 앱 + 실제 모델 act·녹화 재생·탐색 → 06 설치본(번들·브라우저 해석·verify-install) → 07 `verify-web` 스킬 → 08 휴대폰 흉내.
