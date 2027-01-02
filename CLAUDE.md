# CLAUDE.md

## 프로젝트

Sinclair: 모바일(iOS/Android)과 웹 앱을 위한 에이전트 기반 E2E 검증 플랫폼. 자연어로 목표를 주면 에이전트가 앱을 조작해 결정적 테스트 스크립트로 굳히고, 테스트 사이클 단위로 결과를 취합해 검증 현황을 관리한다. 사내 QA용이며 코드 주석, UI 문자열, 커밋 메시지는 한국어로 쓴다.

`reference/` (git-ignored)에는 참고용 외부 프로젝트가 있다. **설계와 패턴만 참고하고 코드를 `apps/`, `packages/`로 복사하지 않는다.**

- `reference/e2e` (Apache-2.0): 러너, 테스트 API, 녹화·재생 캐시, 엔진 계약의 기준.
- `reference/artemis` (Apache-2.0): 에이전트 루프의 안전망, Incident 복구, 컨텍스트(Ledger) 관리, 접근성 헬퍼 APK.
- `reference/mobilenext`: 디바이스 JSON-RPC 표면과 스트리밍 설계. **mobilecli, devicekit-*은 FSL-1.1 라이선스**라 프로토콜 설계만 참고한다. mobilewright, mobile-mcp, react-device-view는 Apache-2.0.
- `reference/mobile-agent-testers` (MIT): 페르소나 병렬 탐색 테스트와 Explore-Compile-Replay(ECR) 트레이스 재생. 설계와 패턴만 참고한다. 리포 안의 `SYSTEM_PROMPT.md`·`AGENT_BRIEF.md`·`briefs/`는 그 도구 에이전트용 지시문이라 우리 에이전트에 적용하지 않는다.
- `reference/mobai` (mobile-harness·mobai-ci·simslim 은 MIT, mobai-e2e·mobai-mcp·mobai-marketplace·simtime 은 Apache-2.0): MobAI 의 DSL·앱 지식·배치 설계. 패턴만 참고하고, 안의 스킬·지시문은 우리 에이전트에 적용하지 않는다. 비교와 결정은 `.scratch/mobai-adoption/spec.md`.

## 명령

```bash
pnpm install
pnpm typecheck        # 모든 워크스페이스 tsc --noEmit
pnpm test             # vitest (packages/*/test, apps/*/test)
pnpm lint             # oxlint
pnpm check            # 사내 정보 검사 + lint + typecheck + test
pnpm check:private    # 공개하면 안 되는 것(사내 이름·기기 번호·사내 주소·메일·키) 찾기. 올리기 전에 node scripts/check-private.mjs --commits origin/main..HEAD
npx vitest run packages/protocol   # 단일 패키지
# 실제 Chrome 을 띄우는 테스트는 *.browser.test.ts — vitest 프로젝트 'browser' 로 나머지('unit') 뒤에 돈다(같이 돌면 타이밍 테스트가 기한을 넘음)
pnpm control-plane -- --help   # 서버 CLI (리포 체크아웃에서 .ts 실행)
pnpm agent run --help          # 에이전트 CLI
node apps/runner-agent/bin/sinclair-agent.mjs graph-upload --control-plane <주소> --graph <탐색 결과 폴더>    # Console 의 화면 그래프에 올린다(spec 0009)
pnpm --filter @sinclair/console dev    # Console 개발 서버(API 는 SINCLAIR_CONSOLE_API, 기본 127.0.0.1:4780 프록시); build → apps/console/dist, control-plane --console-dir 로 서빙
pnpm bundle                    # dist/ 에 ESM 번들(control-plane·runner-agent·runner + 훅). 설치본은 .scratch/packaging 참고
pnpm dist:studio               # Studio 설치본 release/studio/Sinclair-Studio-<v>-mac-{arm64,x64}.{dmg,zip}(--dir 은 .app 만). .scratch/studio-packaging 참고
```

Node 는 22.18 이상(`node:sqlite` 와 사용자 테스트 파일 `.sinclair.ts` 의 네이티브 타입 스트리핑). 환경변수 `SINCLAIR_RESOURCES_DIR` 로 자산(헬퍼 APK) 위치를, `SINCLAIR_BUNDLED` 는 번들 빌드가 고정한다.

사내망(SSL 인터셉션)에서는 `export NODE_EXTRA_CA_CERTS=$HOME/.certs/all-system-certs.pem` 후 설치한다.

**이 리포는 공개다.** 사내 앱 이름·화면·주소와 실기 번호를 코드·문서·커밋 메시지에 적지 않는다. 사내 이름 목록은 리포에 두지 않고 `SINCLAIR_PRIVATE_TERMS=<파일>` 이나 `.private-terms`(git 이 무시)로 준다. 목록이 없으면 검사는 일반 규칙만 본다.

## 구조

```
intent/         Plan 단계 산출물 (intent.md). 문제, 사용자, 제약, 성공 기준
specs/          Design 단계 산출물 (spec.md). 계약·타입·결정이 여기서 확정됨
docs/adr/       아키텍처 결정 기록
GLOSSARY.md     용어집 (루트)
evals/          에이전트 설정(CLAUDE.md, 스킬, hooks) 회귀용 eval 정의
packages/
  protocol/     이벤트 스키마, Run/Attempt 상태, 디바이스 JSON-RPC 타입, 엔진 계약 타입. 다른 패키지가 모두 의존
  device-layer/ 디바이스 JSON-RPC 서버 (adb/usbmux + 온디바이스 에이전트)
  engine-mobile/ 러너 엔진 계약의 모바일 구현 (device-layer 위)
  agent/        에이전트 레이어: agent.act 툴 루프, 닫힌 툴 스키마(단일 action spec), StepExecutor(모델) 경계. protocol 에만 기댄다
  runner/       테스트 러너: locator/expect, agent.act/assert, 녹화·재생 캐시, 리포터
  screen-graph/ 화면 그래프: 옛 QA Factory 그래프 읽기, 화면별 테스트 만들기. protocol 에만 기댄다
  ui/           Console·Studio 가 함께 쓰는 React 컴포넌트(화면 그래프). 데이터를 읽지 않고 받아서 그리기만 하고, 색은 앱이 --sg-* 로 준다. protocol 에만 기댄다
  explorer/     화면 탐색: 앱을 돌며 화면 그래프 만들기(화면 구분, 다음 조작 고르기). 엔진 계약과 screen-graph 에만 기댄다. 모델은 밖에서 끼운다
  change-impact/ 변경 영향: 바뀐 코드로 확인할 화면 고르기(Android·Swift 저장소). protocol 에만 기댄다
apps/
  studio/       Electron 데스크탑 앱 (테스트 작성·디버깅, 라이브 기기 뷰)
  console/      웹 대시보드 (Cycle 매트릭스, Verdict, 이력)
  control-plane/ API 서버 (Cycle/Run/Attempt, Ingest, Fleet, 원격 캐시)
  runner-agent/ 워커 데몬 (기기 연결 노드에서 러너 실행, 이벤트 스트리밍)
samples/
  android-bugbash/ 결함 심은 샘플 상점 앱(결함판·수정판, 정답 테스트·채점 스크립트). 정답표는 버그 배시 에이전트에게 보여 주지 않는다
```

의존 방향은 `protocol ← device-layer ← engine-mobile ← runner ← apps`, 에이전트는 `protocol ← agent ← runner`(엔진 계약에만 기대 디바이스 레이어를 모른다), 화면 그래프는 `protocol ← screen-graph ← explorer ← apps`(탐색이 적는 locator 질의의 순서가 옛 그래프를 옮길 때와 같아야 해 screen-graph 의 규칙을 쓴다), 변경 영향은 `protocol ← change-impact ← apps`, 화면 부품은 `protocol ← ui ← console·studio`. 역방향 import 금지. apps 끼리는 런타임 import 를 하지 않는다(서로 HTTP 로만 대화). 테스트 전용 `devDependencies`(예: runner-agent 테스트가 control-plane 을 인프로세스로 띄움)만 허용.

## 핵심 설계 결정 (상세는 specs/)

- 테스트 스크립트 형식과 러너는 e2e 방식(`test`/`expect`/`screen.getByRole`, `agent.act`/`assert`). mobilewright는 locator 해석의 모바일 세부 구현만 참고.
- 녹화 캐시는 검증(assert)이 통과한 뒤에만 기록, 의미 기반 descriptor로 재탐색, 실패 시 에이전트가 스텝 중간부터 이어받음.
- 네트워크 모킹은 EverMock을 `mock` fixture로 불러 쓴다. 기본은 Mock 없는 직접 모드.
- EverMock은 별도 앱으로 유지. 디바이스 레이어는 공유 패키지로 뽑아 하나의 데몬이 기기를 소유한다.

## 작업 방식 (AI-Native SDLC)

Plan(`intent/`) → Design(`specs/`, `/architect`로 타입 먼저) → Build(`to-tickets` → `implement`, `tdd`) → Test(검증 스킬, evals) → Deploy(`code-review`, `/interrogate`, `REVIEW.md`) → Maintain(`retro`, `/reflect`, 실패는 새 intent로).

- 계약(엔진 인터페이스, 이벤트 스키마, JSON-RPC)을 바꾸면 반드시 `packages/protocol`의 계약 테스트를 먼저 갱신한다.
- 버그는 실패하는 테스트를 먼저 커밋한 뒤 고친다.
- 반복된 실수는 아래 "알려진 실수" 절에 추가한다.

## 알려진 실수

- **네이티브 모듈의 속성(getter)을 메인 스레드에서 가볍게 읽지 않는다.** node-usb 의 `configuration`·`configurations`·`serialNumber`·`productName` 은 안에서 기기를 열고 이름마다 제어 전송을 보낸 뒤 기한 없이 기다린다. 맥의 데몬이 그 안에서 멈춰 포트 셋과 SIGTERM 이 모두 답하지 않았다(표본의 주소를 같은 바이너리와 맞춰 확인: `configurations` 의 인터페이스 이름 읽기. usb 3.2.1 의 nusb 0.2.7 은 완료 신호를 놓칠 수 있었고 0.2.9 가 고쳤다). 스레드가 막히면 JS 의 기한은 돌지 않는다. 비동기 호출만 쓰고(`usb-inspect.ts`) 호출마다 기한을 두며(`usb-guard.ts` `usbCall`), 새 USB 호출도 `usbCall` 을 거친다. 돌아오지 않는 호출은 프로세스도 붙잡으므로 CLI 는 `endProcess` 로 끝낸다. 2027-01-02.
- **USB IN 엔드포인트의 잔여 데이터를 별도 `transferIn` 으로 비우지 않는다.** 타임아웃으로 취소된 전송이 뒤이어 오는 adbd 응답을 삼켜 핸드셰이크가 영영 멈춘다(실기기에서 확인). 읽기 루프를 그대로 돌리며 잠시 버리는 방식(`UsbTransport.discardStaleInput`)을 쓴다. 2026-11-07.
- **앞 세션의 잔여는 메시지의 처음부터 남아 있지 않다.** 본문을 읽다 강제 종료되면 한가운데부터 남는다. 그것을 헤더로 읽어 엉뚱한 길이를 기다리느라, 다시 켠 Studio 가 40초 가까이 연결하지 못했다(실기 SM-F936N, 원인은 코드와 가짜 기기로 확인). 버리는 동안은 나누지 않고, 헤더는 magic 을 확인하고, 닫을 때도 받던 메시지는 끝까지 읽는다(`UsbTransport.runReadLoop`). 핸드셰이크에서는 앞 세션의 CLSE·OKAY·WRTE 를 넘긴다. 핸드셰이크 전의 adbd 는 wake OPEN 을 무시하므로 닫을 때 CNXN 으로 깨운다. 2026-12-30.
- **폰에 메시지를 반만 보내고 끝나지 않는다.** 헤더만 받은 adbd 는 본문을 끝없이 기다리고, 다음 프로세스의 인사(CNXN)를 그 본문으로 삼켜 답하지 않는다. 더 보내면 어긋난 것을 알고 USB 를 끊었다 다시 붙이는데, 그때 adb server 가 먼저 잡는다(실기 SM-F936N: 끈 뒤 다시 켠 Studio 가 28번 중 10번 연결 실패. 기록과 맞고 가짜 기기로 재현했다). 하던 일은 연결이 끊기면 스스로 다시 연결하므로 끝낼 때는 `close` 가 아니라 `dispose` 를 쓴다. 메시지는 `transport.write(헤더, 본문)` 한 번으로 보내고, 닫기는 그것을 기다린다. 2026-12-30.
- **아직 모르는 연결 상태를 '허용 필요' 로 말하지 않는다.** 처음 상태가 `unauthorized` 라 이미 허용한 폰에 허용하라고 했다. 모르면 `connecting`, `unauthorized` 는 공개키를 보내 기기가 화면에서 물을 때만이다. 2026-12-30.
- **화면을 알아볼 때 버튼 수만 세지 않는다.** 탭 이름이 제목인 앱은 제목이 글자로 하나로 정해지지 않아 확인에서 빠지고, 담아 둔 것이 없어 버튼이 줄면 탭 막대가 같은 첫 화면이 이겼다(실기, Now in Android 의 Saved). 적힌 제목과 고른 탭을 먼저 본다. 기록에는 넘어오는 도중의 화면(앞 화면의 것이 섞임)도 있다. 켜고 끄는 조작은 지금 필요할 때만 한다(`screen-graph/src/path.ts` `placesOf`, `screen-walk.ts`). 2026-12-30.
- **버튼의 이름에 붙은 값으로 화면을 가르지 않는다.** iPhone 의 고르기는 'Topping, Sprinkles' 처럼 고른 값이 이름에 붙어, 고를 때마다 새 화면이 됐다(실기, Food Truck: 191번에 화면 49개, 같은 토핑 메뉴가 17개). 생김새만으로 값이라고 보지도 않는다: 목록의 이름도 그렇게 생겼다. 열린 화면에 그 값이 골라져 있고 고른 뒤 이름이 바뀐 것을 본 버튼만이다(`values.ts`). 2027-01-01.
- **트리의 번호(ref)를 다음 트리까지 들고 가지 않는다.** 트리를 읽을 때마다 새로 매겨진다. Studio 가 고른 요소의 번호만 쥐고 있어, 화면이 바뀌면 같은 번호의 엉뚱한 요소에 선택 상자가 남았다(iPhone 실시간 화면). 고른 것은 그때의 화면과 함께 두고 견준다(`usePick.ts`). 2027-01-02.
- **트리의 맨 바깥 노드에 적힌 이름은 화면의 글자가 아니다.** iOS 에서는 앱의 이름이라, 앱과 이름이 같은 화면이 있으면 어느 화면이든 그 화면으로 봤다(실기, Food Truck 의 글레이즈 메뉴). 2027-01-01.
- **탭을 눌러 간 기록은 그대로 되풀이되지 않는다.** 탭은 그 탭에서 마지막에 본 화면을 다시 연다. 조작 수만 보고 그 길을 고르면 앞서 연 화면(검색)에 도착한다(실기, Now in Android). 같은 탭이 평소와 다른 곳으로 간 이동은 다른 길이 없을 때만 쓴다(`path.ts` `restoresLast`). 2026-12-30.
- **USB 유휴 읽기를 짧은 timeout 으로 폴링하지 않는다.** node-usb 3(nusb) 는 timeout 취소 순간 도착한 패킷을 버려 스트림이 어긋난다(헬퍼 응답 ~1초와 1초 폴링이 겹쳐 재현). 유휴 timeout 은 60초, 종료는 `UsbTransport.shutdown` 의 wake OPEN 으로 끝낸다. 보류 읽기가 있으면 release/close 가 native borrow 오류로 실패한다(usb 3.3 부터는 실패 대신 그 읽기를 취소한다). 2026-11-07.
- **일부 adbd 는 헤더와 본문을 한 USB 전송으로 보낸다.** 헤더 24바이트만 요청하면 node-usb 가 잘라낸 나머지가 사라진다. 헤더 읽기는 패킷 하나를 통째로 요청하고 초과분은 `pending` 으로 넘긴다(`UsbTransport.readExact`). 2026-11-07.
- **실기기 테스트에서 `settings put` 은 `--user 0`.** Secure Folder 가 있는 Samsung 은 기본 사용자가 150 으로 잡혀 설정이 엉뚱한 사용자에 쓰인다.
- **막 설치한 접근성 서비스는 첫 `settings put … enabled_accessibility_services` 가 무시된다.** 접근성 관리자가 아직 모르는 컴포넌트를 목록에서 지운다(SM-N981N, Android 13). 1초 간격으로 몇 번 다시 쓴다(`android-backend.ts` `ACTIVATE_RETRIES`). 2026-11-08.

- **입력 직후 화면 트리에는 값이 아직 없다.** 실기기 YouTube 검색창은 `device.io.text` 뒤 약 200ms 동안 value 가 비어 보여, 곧바로 관찰한 에이전트가 빈 칸으로 알고 두 번 입력했다(검색어 중복). engine-mobile `type` 은 값이 트리에 보일 때까지(상한 stabilityTimeoutMs) 기다린 뒤 끝난다. 2026-11-14.
- **실행 키가 키보드에만 있는 앱이 있다.** YouTube 검색은 화면에 검색 버튼이 없고 IME 의 🔍 키뿐이라, 에이전트 툴에 입력 확정이 없으면 입력·지우기를 반복하다 턴 한도로 실패한다. 에이전트 툴 `submit(ref)`(그 칸에서 Enter). 2026-11-14.

- **탭 직후 화면 트리에는 옛 화면이 보인다.** 실기기에서 에이전트가 옛 화면을 보고 같은 탭을 반복했다(안전망이 막지만 턴의 약 1/3 낭비). engine-mobile 은 화면을 바꿀 수 있는 액션(탭·키·스크롤·뒤로) 뒤 트리(역할·이름·testId)가 바뀌기를 `settleChangeMs`(1초)까지, 바뀌면 멈출 때까지 기다린다 — 글자·rect 는 비교하지 않는다(재생 시간·광고 카운트다운). 2026-11-14. 앱 실행(`session.open`·`restart`)도 같다: 스플래시·로딩을 지나 500ms 조용해질 때까지(상한 `launchSettleMs` 8초), `restart` 는 종료 뒤 화면을 기준으로, 이미 그 앱이 화면이면(resource-id 패키지) `open` 은 기다리지 않는다.

- **재생은 라이브보다 훨씬 빨리 끝난다.** 모델 생각 시간이 없어 2초 만에 끝난 재생 뒤 판정이 아직 비어 있는 검색 결과를 봤다(실기기 YouTube). 녹화 재생은 끝 확인 뒤 화면이 1.5초 잠잠해질 때까지 기다린다. 끝 anchor 는 과반만(자동재생 영상 버튼 같은 우연한 UI), 이름 없는 대상은 자식 글자로 라벨. 2026-11-14.

- **내보낸 테스트는 앞 테스트가 남긴 앱 상태 위에서 돈다.** `app.open` 은 이미 떠 있는 앱을 초기화하지 않아, 자연어 테스트가 남긴 YouTube 검색 결과 화면에서 결정적 테스트가 '검색' 버튼을 못 찾았다(실기기). Studio 내보내기 첫 줄은 `app.restart(앱)`(종료 후 실행, 계약 `session.restart(target?)`). 세션도 앱 처음 화면에서 시작해야 녹화가 그 화면과 맞아 재생된다. 2026-11-14.

- **Studio 메인 프로세스가 닿는 모듈은 워크스페이스 패키지를 런타임 import 하지 않는다.** Electron 내장 Node 는 TS 소스를 타입 스트리핑만 해 파라미터 프로퍼티(`EngineError`)에서 "App threw an error during load" 로 앱이 뜨지 않았다 — shared 모듈이 `locators.ts`(→ `@sinclair/protocol`)를 import 해 `studio-ipc.ts` 를 통해 메인에 들어갔다. 단위 테스트(Node)에서는 드러나지 않는다. `apps/studio/test/main-imports.test.ts` 가 지킨다. 2026-11-14.

- **앱 중간 PIN 화면에서 에이전트가 헛돈다.** 목표에 PIN 이 없어 모델이 글로만 물었고(거부), 같은 탭 세 개를 다섯 번 돌다 턴 한도로 끝났다(실기 Studio, 2026-11-14). 에이전트 툴 `blocked`(지어내지 않고 멈춤)·`enter_secret`(키패드에 비밀값, 값은 모델에 없음), 반복 고리 감지(같은 호출 묶음 세 번 알림·네 번 멈춤), Studio 비밀값 칸(`.scratch/agent-secrets/`).

- **Studio 개발 모드에서 화면만 새 코드이고 메인·작업 프로세스는 옛 코드일 수 있다.** `electron-vite dev` 는 렌더러만 HMR 이라, 새 화면이 보낸 비밀값을 옛 메인의 닫힌 요청 검사가 조용히 버려 세션에 비밀값이 없었다(실기, 2026-11-14). `dev` 는 `--watch`(메인·preload·작업 프로세스 번들 변경 시 재빌드·재시작). 작업 프로세스가 런타임에 읽는 워크스페이스 패키지(agent·runner 등)를 바꿨으면 Studio 를 다시 띄운다.

- **같은 기기에 Studio 와 데몬 Run 이 붙으면 기기 줄을 다툰다.** 디바이스 RPC 는 기기마다 한 줄이라 Studio 스냅샷(실기 약 2초)이 Run 의 화면 읽기를 밀어내 재생 act 가 7초 → 100초+ 가 됐고, 느린 스냅샷 실패마다 헬퍼를 다시 온보딩해 더 나빠졌다(2026-11-14). 데몬이 `devices.list` 에 `inUse` 를 싣고 Studio 는 그 동안 10초마다만 받고 세션·판정을 막는다. 헬퍼는 최근 성공이 있으면 ping 생략, 요청 실패 시 ping 이 되면 온보딩 없이 재시도, 스냅샷 기한 15초.

- **Electron 메인 ↔ plain Node 자식의 IPC 는 `serialization: 'json'`.** 둘의 V8 버전이 달라 `'advanced'`(V8 직렬화) 메시지를 풀지 못한다("Unable to deserialize cloned data") — 같은 Node 로 도는 테스트에서는 드러나지 않는다(Studio 작업 프로세스, 2026-11-14).

- **iOS 러너에 설치되지 않은 앱을 activate 하지 않는다.** XCUITest 가 1분 넘게 붙잡아 러너의 모든 요청이 밀렸다(데몬 `--app` 의 Android 패키지가 iPhone 세션 앱으로 쓰여, 실기 iOS 17, 2026-11-15). 기기 안 LSApplicationWorkspace 는 샌드박스로 설정 앱조차 없다고 하고 `state` 는 없는 앱도 notRunning 이라 못 가른다 — 호스트가 `devicectl` 로 거르고(`devicectlAppInstalled`), 데몬은 iOS 기기에 `--ios-app` 만 쓴다.
- **잠긴 채 연결된 Android 기기의 헬퍼는 실패 상태로 굳는다.** 온보딩 때 헬퍼 서버가 못 떠 disabled 가 됐고, Fleet 이 준비 안 된 기기를 후보에서 빼 기기 호출이 없으니 잠금을 풀어도 다시 시도하지 않았다(실기 SM-N981N, 2026-11-15). 기기 목록을 읽을 때 준비 안 된 헬퍼는 백오프 뒤 다시 온보딩한다.
- **iOS 앱을 백그라운드에서 종료하면 다음 실행에 마지막 화면이 복원된다.** 데몬 정리의 홈으로 설정 앱이 백그라운드에서 상태를 저장해, 다음 Run 의 `app.restart` 가 처음 화면이 아니었다(녹화 재생 불가, 실기 iOS 17, 2026-11-15). 러너 terminate 는 앞 화면이 아니면 먼저 activate 한 뒤 종료한다(`.scratch/ios-backend/issues/06-state-restoration.md`).
- **macOS LaunchServices 는 /private/tmp·/var/folders 아래 앱을 URL 처리기로 고르지 않는다.** 임시 폴더에 둔 Studio 설치본은 `lsregister -f` 로 등록돼도 `open sinclair://` 가 "처리할 앱 없음" 이었다(2026-11-15). 검증 복사본은 홈 아래(`~/Library/Caches/...`)에 두고, 리포의 release 복사본 등록은 풀어 둔다(아니면 그쪽이 새로 뜬다).
- **녹화 키의 '앱' 은 러너와 같은 방법으로 얻는다.** 러너는 act 시작 화면 트리에서 앱을 알아내는데(appPackageOf — iOS 트리엔 패키지가 없어 빈 값), Studio 가 툴바 앱 id 로 저장해 iPhone 에서 Studio 녹화가 재생되지 않았다(2026-11-15). 키 필드를 한쪽에서 바꾸면 Studio save-recording·runner 를 함께 본다.
- **iOS 홈 버튼 직후 springboard 스냅샷이 20초 넘게 붙잡힐 수 있다.** 호스트는 기한에 포기해도 러너는 계속 그 일을 해 다음 요청(앱 실행)이 60초 밀렸다(실기 iOS 17). 러너가 홈 뒤 1초 기다린다. XCUITest 의 잠잠해짐 대기를 끄면(waitForQuiescence 바꿔치기) 오히려 홈 스냅샷이 매번 매달렸다 — 하지 않는다.
- **Studio 에서 기기를 바꾼 직후 이전 기기의 늦은 스냅샷이 새 기기 화면으로 붙었다**(그 위 클릭은 다른 기기 좌표). 응답은 요청한 기기가 지금 기기일 때만 쓴다(useSnapshot). 같은 이유로 'Cycle 로 실행' 타깃 플랫폼도 고른 기기의 것이어야 한다(예전엔 늘 android).
- **Android 홈 화면 런처를 앱으로 쓰지 않는다.** 홈에서 Studio '현재 앱' 이 `com.sec.android.app.launcher` 를 앱 id 로 채워, 세션·내보내기가 `app.restart(런처)` 로 시작하고 Cycle 은 monkey 실행 실패(device-error)로 끝났다(실기 SM-N981N, 2026-11-15). iOS 러너는 springboard 를 앱 없음으로 돌려주는데 Android 기기는 런처를 그대로 알린다 — Studio 가 `isLauncherPackage` 로 거른다. 앱 id 는 플랫폼마다 달라 툴바는 플랫폼이 다른 기기로 바꾸면 앱 id 를 비운다. 홈 화면에서 시작한 세션은 결과의 `startHome` 으로 알고 `app.home()` 으로 내보내며, 전에 저장된 `app.restart(런처)` 는 디바이스 레이어가 홈으로 보낸다(실기 SM-F936N 에서 같은 실패, 2026-12-31).
- **`run` 명령의 Run 은 첫 이벤트 전까지 데몬이 가져갈 수 있었다.** 클레임은 '이벤트 없는 Run' 을 고르는데, `run` 은 등록 뒤 엔진 준비(브라우저·USB 기동) 동안 이벤트가 없어 같은 타깃의 데몬이 그 Run 을 클레임했고 두 에이전트가 한 Run 에 보고했다(verify-web 결함판이 passed-flaky). Run 등록에 `agentId`(ownedBy)를 실어 클레임에서 뺀다. 2026-11-29.
- **Chromium 접근성 트리는 인라인 `<span>` 을 통째로 뺀다.** 글자(StaticText)만 부모 아래 남아 `data-testid` 가 사라졌다 — 샘플 웹 상점의 `qty`·`line_name` 을 정답 테스트가 '노드 없음' 으로 못 찾았다. engine-web 트리는 DOM 스냅샷의 parentIndex 로 글자의 DOM 부모를 보고 그 testId·위치를 붙인다(`tree.ts`). 2026-11-29.
- **XCUITest 러너의 화면 크기는 `UIScreen.main.bounds` 가 아니다.** 런치 스크린 없는 테스트 러너 앱은 호환 모드라 320x480 이 나온다 — springboard 프레임을 쓴다.

- **Monaco `onMount` 에 등록한 단축키는 첫 렌더의 콜백을 쥔다.** Studio 테스트 탭의 ⌘S 가 열 때의 내용(바뀌기 전)을 저장해 '저장 안 됨' 이 사라지지 않았다 — 편집기를 텍스트 칸으로 바꾼 컴포넌트 테스트는 못 잡고 실제 Electron 스모크에서 드러났다. 단축키 콜백은 ref 로 늘 최신을 부른다(`CodeEditor.tsx`). 2026-11-29.
- **같은 밀리초 이벤트는 순서를 잃는다.** control-plane 은 시도·스텝을 시각순(같으면 무작위 id 순)으로 맞춰, 빠른 FakeEngine 에서 두 시도가 같은 ms 에 시작하면 순서가 갈렸다(데몬 테스트가 부하에서만 가끔 실패). 투영은 도착 순서에 기대지 않으니 이벤트를 내는 쪽이 run 안에서 시각을 늘 증가시킨다(`runner/src/clock.ts`). 2026-11-29.
- **"하나만 돌아야 하는" 비동기 시작은 첫 await 전에 자리를 잡는다.** Studio 작업 프로세스가 엔진·모델을 기다린 뒤에야 실행·세션을 기록해, 그 사이에 온 두 번째 시작이 '비어 있음' 검사를 통과했다(코드 리뷰). `starting` 표시를 동기적으로 세우고 실패하면 돌려준다(`worker/test-runs.ts`·`sessions.ts`). 2026-11-29.
- **목록·상태를 앱 시작 때 한 번만 읽지 않는다.** Studio 테스트 탭이 시작 때 읽은 파일 목록만 보여, 그 뒤 'Cycle 로 실행'·'테스트 폴더에 저장' 이 쓴 파일이 안 보였다(verify-studio 에서 드러남). 탭이 보일 때 다시 읽는다. 2026-11-29.
- **경쟁(race)용 타임아웃 타이머는 경쟁이 끝나면 지운다.** `Promise.race([일, new Promise(r => setTimeout(r, N))])` 의 타이머가 남아, 데몬이 "데몬 종료" 를 찍고도 N 만큼 살아 있었다(데몬의 승인 대기 60초, 실기기). 기본값(1.5초)으로 도는 단위 테스트는 못 잡는다 — 데몬이 쓰는 값으로, 갱신 *이전*의 `process.getActiveResourcesInfo()` 타이머 수를 기준으로 비교한다. 2026-11-28.
- **종료 신호 핸들러를 `process.once` 로 받지 않는다.** 런처가 신호를 전달하고 `pkill -f` 가 런처·데몬 둘에 보내면 데몬이 둘째 SIGTERM 에 정리 없이 즉사해 iOS 러너(`xcodebuild`)가 아이폰에 남았다. 첫 신호 = 우아하게, 같은 순간(1초)의 중복 = 무시, 그 뒤 = 강제(`signals.ts`). 자식 프로세스를 띄우는 코드는 stop() 없이 끝나는 경로(`process.exit`·잡히지 않은 예외)에도 닫히게 한다(`killLiveRunners`). 2026-11-28.

- **서명이 전혀 없는 macOS 앱은 카메라 권한을 묻지도 않고 거부된다.** 배포판 Electron 과 `identity: null` Studio 설치본이 시스템 설정 카메라 목록에도 없이 -11852 로 막혀 iPhone 실시간 화면이 안 나왔다(2026-11-29). 권한은 자식 프로세스가 아니라 '책임 앱'(Studio) 에 묻는다 — 개발용 Electron 은 `scripts/sign-dev-electron.mjs`, 설치본은 `afterPack` ad-hoc 서명. 터미널·에이전트가 띄운 Studio 는 권한 창을 못 띄우니 `open -n -a` 로 띄운다.
- **배포 스크립트(plain Node, 타입 스트리핑만)가 닿는 워크스페이스 TS 는 패키지 전체를 import 하지 않는다.** `helper-apk.ts` 가 `@sinclair/device-layer` 에서 상수 하나를 가져오다 `rpc.ts` 의 파라미터 프로퍼티에서 죽어 `pnpm dist:studio` 가 깨졌다 — 상수 모듈로(`apps/studio/test/dist-scripts-load.test.ts`). 2026-11-29.
- **엔진을 감싸는 Proxy 의 대상은 빈 객체로 둔다.** 진짜 엔진을 대상으로 하면 재정의할 수 없는 속성(`session`)에 다른 값을 돌려줄 때 Proxy 불변식 위반으로 던진다(`runner/src/attempt-engine.ts`). 2026-12-25.
- **루트 노드도 액션 대상이다.** 웹 엔진이 루트 스크롤에서 DOM 노드를 찾다 `not-found` 로 실패했다. 스크롤 컨테이너가 없는 화면은 `scrollContainerOf` 가 루트를 준다. 2026-12-25.
- **액션 뒤 확인에 ref 로 기술자 표를 다시 읽지 않는다.** dump 마다 덮어쓰여 ref 가 밀리면 다른 노드다. 켜 놓고도 `check` 가 실패했다. 액션 전에 잡은 노드로 기술자를 만든다(`mobile-engine.ts` `settleChecked`). 2026-12-25.
- **모델이 화면을 다시 보지 않고 이어서 하는 입력은 자리만으로 칸을 찾지 않는다.** 키보드가 폼을 밀면 옆 칸이 그 자리에 와 값이 엉뚱한 칸에 들어간다(`loop.ts` `placeCall`). 2026-12-25.
- **iOS 에서 rect 가 화면 안이라고 보이는 것이 아니다.** 목록이 화면 전체이고 내비게이션 바·탭 바가 그 위를 덮으며, 화면 밖 노드도 트리에 있고, 키보드가 뜨면 화면 전체 크기의 투명한 묶음이 늘어난다(실기 iPhone 17.6). 셋 다 페이크 테스트에서는 드러나지 않았다. 2026-12-25.
- **조용한 실시간 화면을 끊긴 것으로 보지 않는다.** Android 인코더는 화면이 멈추면 마지막 프레임을 10번만 더 내고 그친다. 계속 되풀이한다고 보고 10초 조용하면 끊던 탓에 멈춘 화면이 13초 만에 사진으로 바뀌었다(실기 SM-F936N). 연결에 물어 가른다(`android-backend.ts` `openStream`). Node 의 fetch 도 본문이 5분 조용하면 끊으니 오래 여는 스트림은 `node:http` 로 읽는다. 2027-01-02.
- **데몬의 포트·토큰을 붙잡아 두지 않는다.** 켤 때마다 바뀌어, 처음 읽은 주소만 쓰던 Studio 는 데몬만 다시 켜면 못 붙었다. 닿지 않으면 발견 파일을 다시 읽는다(`device-session.ts` `followDaemon`). 오래 여는 응답(실시간 화면)이 있는 서버는 닫을 때 연결도 끊는다: `server.close` 만 부르면 Studio 가 보는 동안 데몬이 끝나지 않는다. 2027-01-02.
- **iPhone 실시간 화면을 켜고 끄면 USB 가 새 usbmux 기기 번호로 다시 붙고 러너가 죽는다**(실기 iOS 17.6). 기기 번호를 붙잡아 두지 않고 호출마다 본다. 끊긴 호출의 재시도는 두 번 해도 같은 것만(`ios-backend.ts` `repeatable`). 2026-12-25.
- **Samsung 은 백그라운드 헬퍼를 얼리고, 그러면 기기의 모든 adb 가 멈춘다**(Freecess, 실기 SM-F956N Android 17). adbd 가 언 앱의 포트 연결에서 2분 넘게 기다린다. 온보딩이 헬퍼를 배터리 최적화에서 뺀다. 모든 adb 가 함께 멎으면 케이블보다 logcat 의 `FreecessController` 를 먼저 본다. 2026-12-25.
- **펼친 폴더블은 앱 하나가 창 둘이다.** 활성 창만 읽으면 옆 창이 트리에서 빠진다(`TreeDumper.sideBySide`). 2026-12-25.
- **칸을 탭한 직후 글자를 보내지 않는다.** Chrome 은 포커스가 늦게 옮겨 와 둘째 칸의 글자가 첫 칸에 붙었다. 앞 칸에서 포커스가 떠난 것을 보고 보낸다(`mobile-engine.ts` `focusField`). 2026-12-25.
- **스와이프는 떠 있는 요소 위에서 시작하지 않고, 찾는 스크롤은 떼기 전에 멈춘다.** 검색 막대에서 시작하면 목록이 안 움직이고, 빠르면 관성으로 목표 행을 지나친다(`openSpan`, `:slow`). 느리게 미는 것으로는 관성이 남는다(1.2초로 밀어도 146px 더 가고 1.9초 뒤에 멈춤, 실기 SM-F936N) — `device.io.swipe` 의 `holdMs`(헬퍼 0.2.4). iPhone 은 XCUITest 의 `thenHoldForDuration` 으로 멈춰도 관성이 남아(손가락 1344px 에 목록 2602px) 천천히 민다. 2026-12-26.
- **끊김을 흉내 내는 테스트는 연결이 아니라 요청에서 끊는다.** Node http 는 keep-alive 로 연결을 다시 써, 새 연결에서 끊게 만든 테스트는 한 번도 끊기지 않았다. 고친 코드를 꺼서 테스트가 실패하는지 본다. 2026-12-25.
- **시스템 알림창이 떠 있을 때 XCUITest 로 입력하지 않는다.** `typeText` 는 앱을 가린 알림창의 버튼을 스스로 눌러 치운다("지금 설치" 일 수도 있다, 실기 iOS 18). 러너가 입력 전에 확인해 409 로 거부하고, interruption monitor 로 자동 누르기도 막는다(`Runner.swift` `assertNoAlert`, `RunnerTests.swift`). 창은 앱 트리에 없어 springboard 에서 따로 읽는다. 2026-12-25.
- **iOS 크래시 기록은 앱이 죽고 약 4초 뒤에야 생기고, Swift `fatalError` 의 글은 들어 있지 않다**(실기 iOS 18). 바로 한 번만 읽으면 '크래시 없음' 으로 보인다 — 앱이 앞 화면에 없으면 기다린다(`ios-backend.ts` `logs`). 2026-12-25.
- **`isAccessibilityTool` 이 없는 접근성 서비스에는 권한 요청 창이 "활성 창 없음" 으로 보인다**(민감 표시된 창, 실기 Android 17). 화면은 멀쩡한데 트리만 비면 이것을 먼저 본다. 2026-12-25.
- **권한 요청 창은 앱을 `force-stop` 해도 남아 다시 띄운 앱을 덮는다**(다른 앱의 화면이다). `terminateApp` 이 함께 치운다. 2026-12-25.
- **`pm grant` 의 종료 코드 0 을 믿지 않는다.** 선언하지 않은 권한에도 0 이다(Android 17). `dumpsys package` 로 다시 읽는다. 2026-12-25.
- **웹의 `div` 행은 접근성 트리에 남지 않는다.** 글자와 버튼이 부모 하나 아래 납작하게 늘어서, 행 묶음을 전제한 규칙은 페이크 트리에서만 통과했다(실제 Chrome 에서 드러남). 트리 모양에 기대는 규칙은 `*.browser.test.ts` 로 여러 마크업을 본다(`engine-web/test/near.browser.test.ts`). 2026-12-25.
- **XCUITest 는 버튼 하나를 똑같은 형제 둘로 주기도 하고, 누를 수 있는 행은 행 자체가 버튼이다**(App Store, 실기 iOS 18). '정확히 하나' 를 요구하는 locator·녹화가 여럿으로 보고 실패했다. `ios-tree.ts` 가 똑같은 형제를 하나로 줄이고, 행을 찾는 규칙은 대상을 감싼 같은 역할을 세지 않는다. 2026-12-25.

- **화면은 멀쩡한데 앱 안 WebView 만 트리에서 비면 헬퍼부터 본다.** Compose 는 WebView 를 감싼 노드를 일부러 '보이지 않음' 으로 표시하고, Chromium 은 `typeWindowContentChanged` 를 받는 서비스가 있어야, 그것도 처음 물어본 뒤에야 내용을 내준다(실기 Android 16). `uiautomator` 로 봐도 비어 있어 앱 탓으로 보이기 쉽다(`TreeDumper.java`, 헬퍼 0.2.5). 웹 내용은 높이 0 인 틀 안에 떠 있기도 하다(0.2.6). 겹친 WebView 는 안쪽만 남기되 바깥의 resource-id 를 옮긴다(0.2.9). 2026-12-26.
- **에이전트가 맞는 버튼을 누르고 되돌아가기를 되풀이하면 빈 틀을 본 것이다.** WebView 내용은 탭 뒤 2~5초에 오는데 전환 대기는 빈 틀에서 "잠잠하다" 고 끝났다. engine-mobile 이 본문이 빌 동안 더 기다린다(`blankBody`). 2026-12-26.
- **실제 차가 연결된 앱을 좌표로 누르지 않는다.** 로그인하면 홈 배치가 바뀌어, 전에 다른 버튼이던 자리에 차를 움직이는 버튼이 온 적이 있다. 자동 조작은 `.scratch/screen-vision/bench/car-guard.ts` 처럼 기기로 가는 입력을 막는 장치를 지나게 한다. 2026-12-26.
- **Compose 의 스크롤 영역은 클래스 이름으로 알 수 없다**(그냥 `android.view.View`). 헬퍼가 클래스만 보던 동안 Compose 화면의 트리에는 스크롤 영역이 하나도 없었다 — `isScrollable` 을 본다(헬퍼 0.2.7). `scroll` 은 받은 묶음이 아니라 그것을 담은 스크롤 영역을 민다(`scrollTargetOf`). 2026-12-26.
- **두 프로세스가 Android USB 를 함께 열면 '점유됨' 으로 막히지 않고 서로의 데이터를 빼앗는다**(macOS, 실기 SM-F936N). 깨진 ADB 헤더가 보이면 다른 프로그램이 폰을 열었는지 먼저 본다(`ioreg` 의 `IOUserClientCreator`). EverMock 과는 표시 파일로 피한다(`usb-hold.ts`) — `Dadb` 를 직접 열거하는 새 코드도 `holdUsb` 를 거친다. 2026-12-27.
- **자식 프로세스에 신호를 보낸 것을 끝난 것으로 보지 않는다.** iOS 러너의 `stop` 이 기다리지 않아 옛 xcodebuild 와 새것이 겹쳤고, 실패 뒤 쉬는 간격은 목록 읽기만 지켜 사진 요청마다 곧바로 다시 띄웠다(가짜 xcodebuild 로 재현). 끝난 것을 보고 다음을 띄우고, 쉬는 간격은 띄우는 곳에서 지킨다(`ios-backend.ts` `runner`). 2027-01-02.
- **`devicectl` 의 '성공' 과 빈 앱 목록을 '앱 없음' 으로 읽지 않는다.** iOS 27.2 에 Xcode 26.3 은 방금 깐 러너조차 없는 빈 목록을 줘 모든 앱 실행이 거부됐다. 빈 목록은 모름이다(`devicectl.ts`). 2026-12-28.
- **움직임이 멈추지 않는 앱에 XCUITest 로 입력하면 60초를 붙잡힌다.** 입력 앞의 '방해하는 창 검사' 가 앱이 잠잠해지기를 기다린다(광고가 도는 네이버 지도 목록, 실기 iOS 27). 호스트가 먼저 포기하면 실패라고 한 입력이 뒤늦게 나간다. 러너는 좌표 입력에서 그 검사를 빼고(`Runner.swift` `skipInterruptionCheck`), 호스트의 입력 기한은 60초보다 길게 둔다. 2026-12-28.
- **밀었는데 안 움직였다고 목록 끝이 아니다.** 한 장씩 넘어가는 카드 줄은 짧은 스와이프를 제자리로 튕긴다(실기 iPhone 네이버 지도, 282px 는 돌아오고 458px 는 넘어감). 최대 거리로 한 번 더 민 뒤에 끝으로 본다(`mobile-engine.ts` `scrollTo`). 2026-12-28.
- **Android 의 진행 표시(`ProgressBar`)는 트리에 `slider` 로 온다**(`TreeDumper.java` `roleOf`). 조작할 것으로 세면 로딩 화면이 '조작할 것이 있는 화면' 이 된다(`mobile-engine.ts` `BODY_CONTROLS`). 2026-12-28.
- **앱을 켠 뒤 잠잠한 화면이 첫 화면이 아닐 수 있다.** 어떤 앱은 머리글에만 글이 있는 시작 화면이 약 4초, 그 뒤 화면 전체 크기 묶음 하나("로딩중")가 2초쯤 머문다. 실행 뒤에는 본문이 빈 화면을 12초까지 기다리고, 조작할 것 없이 글 하나뿐이면 로딩으로 본다(`mobile-engine.ts` `blankBody`). 창이 바뀌는 사이에는 크기도 모르는 "(활성 창 없음)" 노드 하나만 오니 첫 화면이나 비교 기준으로 쓰지 않는다. 2026-12-28.
- **창 목록의 터치 영역을 그대로 믿지 않는다.** Samsung 가장자리 패널 손잡이는 터치를 받는 창으로 나오지만 탭은 아래 앱에 닿는다. 설정 앱은 다른 앱의 덮개를 스스로 숨겨 덮개 시험에 쓸 수 없다(`AccessibilityInput.java` `coverAt`). 2026-12-28.
- **실기에서 셸로 좌표를 이어 누르지 않는다.** 첫 탭이 화면을 바꿔 둘째 탭이 Wi-Fi 스위치를 껐다. 매번 화면을 읽고 이름으로 고르며, 눌러도 상태가 남지 않는 앱(시계의 탭)을 쓴다. 2026-12-28.
- **"Turn On" 은 상태가 아니라 누르면 일어날 일이다.** "끈다" 는 목표에 에이전트가 "Turn On" 을 눌러 켜기 요청이 나갔다. 에이전트의 방향 검사(`direction.ts`)는 한 번만 막으니, 되돌릴 수 없는 조작은 기기로 가는 입력에서 막는다. 2026-12-28.
- **시험 화면에 채점용 기록을 보이게 두지 않는다.** 문서 제목에 넣은 누름 기록(`T:on`)을 모델이 '요청이 접수됐다' 는 근거로 읽어, 결함이 있는데도 맞게 보였다. 채점 조건은 정답 대본(모두 맞음)과 아무것도 안 하는 대본(모두 틀림)으로 양쪽을 확인한다(`bench/kinds-live.ts` `--script`·`--noop`). 2026-12-28.
- **화면이 잠잠하다고 넘어가기가 끝난 것이 아니다.** Compose 의 화면 전환은 기본 0.7초 동안 두 화면이 함께 트리에 있고 그 사이 이벤트가 없다고 본다(흉내 기기에서 되살림, 실기 지도에도 떠난 화면의 '뒤로' 버튼이 섞인 화면이 있었다). 겹친 모습을 새 화면이나 떠난 화면으로 적으면 가는 길이 없는 화면이 생긴다(`explore.ts` `grew`). 적은 이동은 다른 설명이 확인될 때만 지운다. 2026-12-30.
- **iOS 의 `textbox` 가 모두 고칠 수 있는 칸은 아니다.** 읽기만 하는 `UITextView` 도 같은 타입으로 오고 스냅샷에 고칠 수 있는지가 없다. 입력하면 XCUITest 가 "has keyboard focus" 로 실패한다: 기기 고장이 아니라 거절로 올린다(`ios-backend.ts` `typing`). Apple 의 팁 앱, 실기 iOS 27. 2026-12-31.
- **iOS 의 왼쪽 가장자리 밀기를 믿지 않는다.** 오류 없이 네 번 중 두 번만 들었다(실기 iOS 27.2.1). 내비게이션 바의 `BackButton` 이 보이면 누르고, 미는 것은 없을 때만(`back-button.ts`). 2027-01-02.
- **iPhone 트리에 글자가 없으면 누구의 트리인지부터 본다.** 러너가 모르는 앱(사람이 아이콘으로 연 앱)이 앞에 있으면 홈 화면의 트리가 온다: `SBSwitcherWindow:Main` 이 보이면 그것이다. 트리의 `card:<앱 id>:…` 로 앱을 알려 준다(`runner-client.ts` `screen`). 2027-01-02.

## 참고 프로젝트에서 가져올 것 (2026-11-07 분석 요약)

- **e2e**: 세 동사 분리(locator / act / 판정), `StepExecutor` 교체 구조(툴 루프·decision 모델·ACP), 녹화 캐시(검증 후 기록, descriptor 재탐색, 이어받기, strict 모드, 플러거블 스토어), `defineEngine` 계약과 JSON-RPC 엔진 프로토콜, 닫힌 Zod 툴 스키마와 redaction, trace.md/ai-trace/report 스키마. 약점: 판정은 캐시되지 않음, 코어 7만 줄이라 통째 포크 비현실적.
- **artemis**: 액션 전 안전망(`precondition_xml` 가중치 재탐색 + 픽셀/VLM), Incident 기반 복구, TranscriptLedger 4영역 + 백그라운드 시각 요약 + era 청킹, 단일 소스 action spec → 툴 스키마 생성 계약 테스트, plan 문법(verify/assert/@end)과 읽기 전용 Checker, 접근성 헬퍼 APK(UiAutomation 비독점, 스크린샷·트리 원자적). 약점: Android 전용, Gemini 튜닝, 비결정적.
- **mobilenext**: 단일 JSON-RPC 표면(`device.io.*`, `device.dump.ui`, OpenRPC), `ScreenElement` + `@ref`, Android `app_process` dex 에이전트, iOS go-ios + XCUITest 러너, H.264 fan-out 허브, react-device-view(WebCodecs + 입력 전달), mobilewright의 locator 세부(testId 다중 매칭, bounds 체이닝, 2회 연속 동일 bounds). 약점: mobilecli/devicekit은 FSL, idle 동기화 없음, UiAutomation 독점, 서버 무인증.
- **mobile-agent-testers** (2026-12-20 분석): 페르소나(프로필·목표·로케일·글자 크기·테마)별 에이전트가 기기 한 대씩 병렬로 탐색하고, 경로를 `ecr.trace/0`(탭 대상은 좌표가 아니라 요소 이름, 입력 텍스트는 `TEXT_n` 이름만 두고 값은 `trace.params.json` 에 따로, 스텝마다 checkpoints·invariants)로 저장해 Maestro 플로우로 컴파일, 모델 없이 재생한다. 배울 것: 반복 재생 신뢰도 장부(같은 트레이스 140번 재생 98% 일치, 방금 기록한 경로의 첫 재생은 0~60% 통과 — 첫 재생을 통과해야 녹화를 남기는 기준), 재생 중단을 단계·원인·화면 상태(키보드 열림, 요소 이름이 다르게 보임)로 한 줄 진단, 중단 단계 하나만 에이전트가 고치고 3번 재생해 확인하는 수리, 앱·화면을 비신뢰로 보고 에이전트 도구를 허용 목록으로 제한. 약점: 재생은 Android 전용·실험 단계, 에이전트에 `adb` 를 그대로 줌, 판정은 모델 해석이라 오탐이 있다.
- **MobAI / mobile-harness** (2026-12-25 분석): 얇은 Python 코어 위에 배치 DSL 과 앱별 지식(`domain-skills/<앱>/`). 가져온 것: 배치 입력, 앱 노트, 찾을 때까지 스크롤, 목표 상태 체크, 딥링크. 약점: 에이전트가 임의 Python 을 실행하고 안전망·재시도·녹화 재생이 없다.

## 도구 조합

- SDLC 뼈대는 Anthropic AI-Native SDLC Playbook 6단계. 워크플로 진입점은 mattpocock-skills(`grill-me`, `to-spec`, `to-tickets`, `implement`, `pr`), 품질 게이트는 pstack(`/architect`, `/blast-radius`, `/interrogate`, `/create-verification-skill`, `/reflect`). TDD는 mattpocock 것 하나만 쓴다.
- 플러그인 설치됨(user scope). 리포지토리당 1회 `/setup-matt-pocock-skills`, `/pstack:setup-pstack` 실행 필요.

## 작업 로그

### 2026-11-07
- 모노레포 골격, protocol 계약 패키지(계약 테스트 5개), device-layer JSON-RPC 디스패처·HTTP 전송(테스트 6개), ADR 0001~0003.
- 검증 스킬 2개 추가: `.claude/skills/verify-device-layer`(JSON-RPC 서버를 페이크 백엔드로 띄워 HTTP 로 구동, 증거는 `.e2e/verify-device-layer/`)와 `.claude/skills/verify-rpc-serialization`(`rpc.ts` 직렬화의 제한 범위 전수 검사, `packages/device-layer/test/rpc-serialization.exhaustive.test.ts`). `rpc.ts` 를 바꾸면 후자의 sync commit 을 갱신한다.
- 결정: `device.io.swipe` 파라미터 키는 `fromX/fromY/toX/toY` camelCase (`durationMs` 와 같은 규칙).
- android-backend 티켓 01~06 완료(`.scratch/android-backend/`): direct ADB 이식 + AndroidBackend(devices.list, shell 경로 입력·앱·스크린샷), 접근성 헬퍼 APK(`packages/device-layer/android-helper`, `/ping` `/dump`), 헬퍼 온보딩 자동화와 `device.dump.ui`(`device.info.helper` 상태, `-32002`), 원자 스냅샷 `device.snapshot`, 접근성 제스처 입력(`POST /action`, 헬퍼 거부 시 shell fallback, `preferShellInput`). 발견: Samsung Secure Folder 기기는 `settings put` 에 `--user 0` 필수.
- 미결: 배포 환경의 헬퍼 APK 확보(`helperApkPath`, EverMock ApkManager 패턴)는 runner-agent 패키징 티켓에서.
- 다음 티켓 순서: (1) Android 백엔드 — 완료(`.scratch/android-backend/`). (2) `packages/runner` locator/expect 와 엔진 계약 — 완료(`.scratch/runner-locator/`: 계약 스위트·FakeEngine, engine-mobile, screen locator, expect, test()/runTests + `verify-runner` 스킬). (3) control-plane Ingest 와 커스텀 Reporter — 완료(`.scratch/control-plane-ingest/` 01~05: `parseRunEvent` 런타임 검증기, 러너 `Reporter` 훅, Ingest 멱등 저장 + 투영, HTTP Reporter(배치·재시도·413 분할·close), SQLite(`node:sqlite`, ADR 0004), Cycle API + Verdict; `verify-ingest` 스킬). (4) runner-agent — 완료(`.scratch/runner-agent/` 01~05: control-plane 서버 엔트리, `sinclair-agent run|resume|daemon`, 디스크 스풀, Run 클레임·lease, 헬퍼 APK 해석; `verify-runner-agent` 스킬). (5) 패키징 — mac 쪽 완료(`.scratch/packaging/` 01~04: esbuild ESM 번들 + resolve 훅, `pnpm dist` 로 고정 Node·usb·번들 헬퍼 APK·런처 zip(mac arm64/x64, win x64/arm64 교차), `verify-install` 스킬로 설치본 런처·사내망 CA·업그레이드·실기기 번들 APK 증명; 04 는 Windows 머신 체크리스트 수행만 남음 — `.scratch/packaging/windows-checklist.md`). (6) 재시도 정책 — 완료(`.scratch/retry-policy/`: 01 테스트 재시도 `retries`·`suite.retries`·fixture `attemptNo`·passed-flaky, 02 러너 취소 신호 `signal`·cancelled·에이전트 코드 5·데몬이 lease 상실과 SIGTERM 을 같은 길로, 03 버려진 Run(lease 만료 + 유예) 합성 infra-failed·대체 Run `retry:<runId>`·`retryLimit`, 04 대체된 Run 의 heartbeat 409 replaced + `verify-runner-agent/scripts/retry-e2e.sh` 세 경로 종단 증명(memory·SQLite 10/10); 용어는 GLOSSARY "Run 수명과 재시도 정책"). (7) 기기 lease/Fleet — 완료(`.scratch/device-fleet/` 01~06: 01 노드 기기 보고·`GET /fleet`(idle/untrusted/offline, 보고에서 빠진 기기는 offline), mobile 데몬이 디바이스 백엔드 하나를 소유, 02 Run lease 에 `deviceId`(기기 lease, 해제는 파생: 만료·대체·run.finished), 03 타깃 = 기기 선택 조건(protocol `TargetSelector`, targetId 없는 클레임, 가장 오래전 클레임된 기기 먼저, FIFO), 04 run 마다 워커 프로세스(`__worker`, 데몬이 USB 를 갖고 디바이스 RPC 로 제공)·기기마다 동시에, 05 쓸 수 있는 기기만 후보(잠긴 기기는 한 번 깨우고 보안 잠금이면 멈춤), 06 `verify-runner-agent/scripts/fleet-e2e.sh` 종단(11/11) + 실기기 노드·가짜 노드 한 Cycle; 용어는 GLOSSARY "Fleet"). 실기기 테스트는 폰을 '화면 켜짐 상태 유지' 로 두면 잠기지 않는다. (8) 에이전트 레이어 — 진행 중(`.scratch/agent-layer/` 01~08: 01 agent.act 골격·닫힌 툴 스키마, 02 Claude 실행기(처음엔 Sonnet 5.5, 2026-12-29 부터 5.6 기본, strict 툴, fallback default, 스텝 usage, 키 없음은 blocked agent-config, `SINCLAIR_AGENT_MODEL*`·`SINCLAIR_AGENT_ACT_*`, 사내망 CA 테스트, opt-in 실호출 `SINCLAIR_AGENT_LIVE=1`), 03 판정 동사 agent.assert·waitFor·extract(툴 없이 구조화 출력, secure 추출 거부), 04 비밀값 secret()(자리표시, 입력 순간 치환, 값 일치 가림, `SINCLAIR_SECRET_<이름>`), 05 액션 전 안전망(실행 직전 재관찰·가중치 재탐색 same/moved/gone/ambiguous, 선택 픽셀 덮개 검사), 06 Incident 복구(권한·앱 오류·런처 튕김·키보드·연속 실패, 결정적 복구 먼저·상한 뒤 모델에게 한 번), 07 Ledger(8턴 묶음 요약·화면 변화·예산 8000 과 줄이는 순서, 선택 모델 요약), 08 실기기 종단 — 실제 모델(Sonnet 5.5)로 SM-N981N 에서 통과(`features/agent.md`, 증거 `08-agent-device-live-latest.json`)). 에이전트 레이어 01~08 완료. (10) Console — 완료(`.scratch/console/` 01~07: 골격·Cycle 목록, 매트릭스, 실패 상세·공유 링크, 플릿, 모델 사용, 안정성 이력, 설치본 동봉 + `verify-console` 스킬). (11) 후속 — `.scratch/followups/` 01 아티팩트 업로드 완료(실패 스크린샷·트리를 control-plane 에 올리고 Console 케이스 상세에서 봄), 02 모델별 비용(StepUsage.byModel, Console 모델별 표) 완료, 03 모바일 keyboard.shown(device.io.keyboard, 실기기 확인) 완료, 04 Issue 분류(서명으로 자동 묶음 + 사람 분류, /console/issues) 완료. 05 취소된 Run 자동 재등록(cancelled → 대체 Run `replaceReason: cancelled`, retryLimit 안 씀·타깃당 5, retry-e2e 13/13), 06 노드 레코드 정리(보존 7일 `--node-retention-ms`, `DELETE /fleet/nodes/:agentId`, Console 지우기), 07 케이스 상세 → Issue 링크 완료. (9) 화면 개인정보 가림 — 완료(`.scratch/screen-pii/` 01: 패턴 + `SINCLAIR_AGENT_PII_TERMS`, 모델 요청·기록 모두, 실기기에서 설정 첫 화면 이메일 가림 확인). (12) 녹화 캐시 — 완료(`.scratch/recording-cache/` 01~07: 01 녹화(protocol 항목 계약·저장소 계약 스위트, agent 가 성공한 act 의 툴 호출을 기술자로·끝 anchor, runner 가 검증 뒤 Attempt 끝 커밋), 02 재생(정확히 하나 일치, 모델 없음), 03 이어받기(재생 접두부 안내 handOff, 녹화 갱신, 실패 시 지움), 04 모드(read-only·strict cache-miss/stale), 05 control-plane 공유 저장(SQLite 스키마 5 `/cache/:key`, runner-agent HTTP 저장소·`--cache`), 06 Console(재생·이어받음·라이브·재생률, 스텝 표지), 07 실기기 YouTube: 녹화 → 재생(act 모델 0, Cycle 모델 11→2) → 이어받기 → 다시 재생; 용어는 GLOSSARY). (13) Studio — 완료(`.scratch/studio/` 01~07: Electron 골격 + plain Node 작업 프로세스(ADR 0005, JSON IPC), 데몬 발견 파일로 기기 연결(없으면 직접), Device 패널(500ms 스냅샷·탭·스와이프·입력), Inspector(트리·속성·locator 후보·하이라이트), 에이전트 세션(실제 모델 runAct·턴 타임라인·중지·판정), 코드로 내보내기(자연어 `app.restart`+act+assert·결정적 locator, 녹화 캐시 저장 → 첫 실행부터 재생), `verify-studio` 스킬(Playwright `_electron`, fake 16/16·실기 YouTube 14/14, 자연어 재생 모델 0회); 계약 `session.restart(target?)`·러너 `app.restart(앱)`; 08 세션 "앱 처음부터 시작"(기본 켬)과 처음부터 아닌 세션의 내보내기 경고; 09 요소 판정 — 고른 노드로 러너 expect(보인다·글자·값·체크·비활성)를 모델 없이, 내보내기 `expect(locator).toX()`). (14) 대체 Run 은 돌지 못한 케이스만 — 완료(`.scratch/replacement-remaining/` 01~03: 러너 `skipTests`(attempt 를 만들지 않음), 대체 Run 등록 `settled`(통과·작성자 skipped, 사슬로 잇고 failed 는 다시 돎)·클레임 `skipTests`, Verdict 가 대체된 Run 의 끝난 결과를 이어받음(사슬에서 failed 뒤 통과면 passed-flaky), 데몬 전달, retry-e2e remaining 경로 memory·SQLite 17/17).  (15) 앱 중간 비밀값 — `.scratch/agent-secrets/` 01~03(에이전트 blocked·enter_secret·반복 고리, 러너 blocked 집계·`screen.tapKeys`, Studio 비밀값 칸·막힘 표시·내보내기).  (16) 재생 끝 대기 상한 8→4초(`DEFAULT_SETTLE_CAP_MS`, 러너 `cache.settleCapMs`) — 자동재생 홈 피드는 광고·쇼츠 교체로 구조째 계속 바뀌어 어떤 비교 규칙으로도 조용해지지 않음(실측 세 규칙 모두 5.6~8.9초), 검색 결과는 Enter 뒤 1.2~2.3초에 마지막 변화라 4초로 덮는다. 실기 재생 Cycle verified. (17) Studio ↔ Console — Studio → Console 완료(`.scratch/studio-console/` 01~04: 리포 체크아웃 에이전트도 resolve 훅으로 리포 밖 테스트 폴더의 `@sinclair/runner` 를 풀고, 타깃 조건 `deviceId`, Studio 설정(control-plane·테스트 폴더), 내보내기 "Cycle 로 실행"·상태·Console 링크; verify-studio fake 24/24·실기 22/22). Console → Studio 완료(05·06: macOS URL 스킴은 패키징된 앱에서만 동작해 control-plane 중계 — `POST/GET /studio/open-requests`·ack(메모리 10분), Console 케이스 상세 'Studio 에서 열기', Studio 가 3초마다 받아 기기·목표를 채움(실행은 사람이); verify-studio fake 25/25·실기 23/23). (18) iOS 백엔드 — 완료(`.scratch/ios-backend/` 01~05: usbmux·lockdown 클라이언트, 러너 HTTP 계약·XCUIElement 트리 → SemanticNode, iOS DeviceBackend(xcodebuild 실행기, 뒤로 = 왼쪽 가장자리 스와이프), Swift XCUITest 러너 `packages/device-layer/ios-runner`(XcodeGen·`build.sh`, 무료 팀은 `--device`), 데몬·Studio 가 `routeBackends` 로 Android + iOS, `--ios-app`, devicectl 설치 확인; 실기 iPhone XS Max iOS 17.6.1 러너 확인 11/11·데몬 Cycle 에이전트 act verified). 07 시스템 알림창(트리의 첫 `dialog` testId `system-alert`, 가려진 액션·입력 거부, 에이전트 Incident `system-alert`, 러너 0.3.0). 06 앱 상태 복원(백그라운드 종료는 복원 → 러너 terminate 가 앞으로 가져와 종료, iOS 녹화 재생 모델 0회 확인). (19) Studio 패키징 — 완료(`.scratch/studio-packaging/` 01~04: 작업 프로세스 esbuild 단일 번들·동봉 Node·헬퍼 APK·`~/.config/sinclair/env` 허용 이름, `pnpm dist:studio` electron-builder mac arm64·x64 dmg·zip(서명 없음), URL 스킴 `sinclair://open?request=<id>`(Console 'Studio 에서 열기' 가 중계 요청 뒤 링크), `verify-studio/scripts/verify-install.ts` 8/8(리포 밖 설치본·콜드 스타트 포함)). 05 Studio 안 CLI — `Resources/cli/bin/sinclair-{agent,control-plane}` 심링크 안전 런처, 동봉 Node·헬퍼 APK·Console 공유(CLI zip 은 Studio 없는 머신용으로 유지), verify-install 11/11. (20) 후속 점검(2026-11-15) — Android 재생 안 됨은 재생 규칙 버전(exact/3) 뒤 첫 실행이라 정상(다음 실행부터 재생), 데몬 기기 목록·인벤토리 기한(멈춘 목록에 보고 사슬이 끊기던 것), Studio iPhone 실기 `verify-studio --device --platform ios` 23/23·Android 23/23(스냅샷 기기 뒤섞임·Cycle 플랫폼·녹화 키 앱·홈 스냅샷 지연 고침), `apps/studio/README.md` 설치 안내. (21) Studio 앱 아이콘·자동 업데이트 — 완료(`.scratch/studio-update/` 01~04: SVG 원본 → `scripts/build-studio-icon.mjs`(Electron 렌더·iconutil) icns 커밋, 서명 없는 앱이라 Squirrel.Mac 대신 control-plane 배포 `--studio-releases-dir`(`latest-mac.json`, `GET /studio/releases/latest?arch=`·`/files/:name` 목록에 적힌 파일만) + Studio 메인 updater(4시간마다 확인, 사람이 누르면 sha256·번들 id·버전 확인 뒤 분리된 sh 가 같은 자리 교체·다시 띄움·실패 시 되돌림), verify-install 16/16·fake 25/25). (22) 탐색·버그 배시(spec 0003) — 완료(다기기 측정만 남음, `.scratch/explore/` 01~08 완료: protocol 발견 이벤트, agent `runExplore`, `sinclair-agent explore`, control-plane 탐색 Run, 데몬 탐색, `excludeTags`, Console 탐색 칸·상세(verify-console 10/10), 결함 심은 샘플 앱 `samples/android-bugbash`(결함판 D1~D6 실패·수정판 8/8 실기 채점). 09 버그 배시 스킬 `.claude/skills/bug-bash` — 정답을 모르는 에이전트가 Android 1대로 심은 결함 5/6 확정·오탐 0, 놓친 재시작 결함으로 탐색 툴 `restart_app` 추가. 2차 Android + iPhone 한 Cycle 동시 측정 — 6/6 확정·오탐 0, iPhone 설정 읽기 전용 탐색 동작. 후속 `.scratch/explore/issues/10-bugbash-followups.md`(iOS 러너 재시도, 탐색 턴 기록, 입력 지우기 툴, 두 번째 Android 측정 등)). (23) Studio 묶음 2 — 완료(`.scratch/studio-2/` 01~07: 러너 디버그 게이트(스텝 앞·실패 직후 멈춤, `DebugStop`)·트레이스(스텝마다 뒤 화면·act 턴, `parseTrace`)·`only`·`collectTests`, HTTP 녹화 저장소를 러너로, Studio 테스트 탭(테스트 폴더 파일 트리·Monaco 편집·⌘S, 러너 공개 선언 자동 완성), Studio 실행(작업 프로세스 러너 다리 — 사용자 테스트의 `@sinclair/runner` 를 그 프로세스 인스턴스로, 스텝 실시간·중지·실행 중 화면 폴링 멈춤), 한 스텝씩·실패에서 멈춤(멈춘 동안 기기·Inspector 로 그 순간), Trace Viewer(타임라인·스텝 뒤 화면·조작한 노드·그 스텝 트리를 Inspector 로); verify-studio fake 29/29·실기 27/27). (24) 웹 엔진(spec 0004) — 완료(`.scratch/web-engine/` 01~07: protocol 플랫폼 `web`·`packages/engine-web`(playwright-core, 설치된 Chrome 우선, CDP 접근성 트리 + DOM 스냅샷, 계약 스위트 통과), 녹화 키의 앱 = origin(`appOf`), runner-agent `--engine web`·브라우저 슬롯 `--web-slots`·`--web-app`, 실기 Android + 웹 혼합 Cycle 두 열 verified, 결함 심은 `samples/web-shop`(정답 채점·실제 모델 act 재생 모델 0회·탐색 발견 3개), 리포 밖 설치본 CLI 웹 Run·데몬 verified(`verify-install/scripts/run-web.sh`), `verify-web` 스킬 PASS 8/8; 미룸: Studio 웹, Firefox·WebKit, storageState). (25) Studio 웹 — 완료(`.scratch/studio-web/` 01~04: 작업 프로세스의 헤드리스 Chromium 을 웹 기기로 — 패널(주소 칸·처음 페이지)·Inspector·세션·판정·내보내기 `app.restart(URL)`·녹화 키(엔진 web·origin, 에이전트 startApp = appOf)·Cycle 로 실행(platform web, 기기 조건 없음)·테스트 탭·트레이스가 같은 탭 엔진; 작업 프로세스 번들 코드 스플리팅·playwright-core 동봉; verify-studio `verify-web.ts` fake·실제 모델 19/19; 실제 Chrome 테스트는 `*.browser.test.ts` 로 따로). (26) Console 트레이스 — 완료(`.scratch/console-trace/` 01~04: 트레이스 형식을 protocol 로(`traceArtifactKey`), 러너가 남긴 트레이스 파일을 attempt.finished 에 kind trace 로 신고, runner-agent `--trace off|on-failure|on`(기본 on-failure)·Cycle `suite.trace` 우선·스풀 옆 traces/ 업로드 후 삭제, Console `/console/runs/:runId/attempts/:attemptId/trace`(타임라인·스텝 뒤 화면과 조작 자리·act 턴·트리); 보관은 수동; verify-console 12/12·실기 데몬 실패 트레이스). (27) 녹화 편집 — 완료(`.scratch/recording-edit/` 01~05: `CacheEntry.about`(키를 만든 값)·`edits`(편집 이력), control-plane 녹화 라이브러리(`GET /cache` 목록·`/previous`·`/restore`, 쓰기·지우기 때 앞 모습 하나, SQLite 스키마 6), Studio '녹화' 탭(툴바 앱으로 거른 목록·스텝 지우기·대상 기술자·입력 글자·끝 표지 빼기·이름·사유로 저장·이 기기에서 재생·되돌리기·지우기), `actionSummary` 는 protocol; verify-web 23/23). (28) 실시간 화면 — 완료(`.scratch/live-stream/` 01~05: protocol `stream-frames`, 헬퍼 APK `StreamServer`(app_process·가상 디스플레이 미러·MediaCodec H.264, 헬퍼 0.2.0 + 온보딩이 다른 버전이면 다시 깖), device-layer `stream()`·HTTP `GET /stream/:deviceId`, engine-web `screencast`, Studio 작업 프로세스 `live-server`·렌더러 `live-player`(WebCodecs·JPEG) → 기기 패널 canvas, 라이브 동안 트리 2초; verify-web 24/24·verify-live 실기 5/5; 06 iPhone — macOS 화면 캡처(Swift `packages/device-layer/ios-screen`, JPEG) → iOS 백엔드 `stream()`, 설치본 `Resources/ios-screen`·ad-hoc 서명, 실기 리포·설치본 verify-live `--platform ios` 3/3). (29) MobAI 도입 — `.scratch/mobai-adoption/`: check/uncheck 목표 상태, `scrollIntoView` 로 찾기, `app.openUrl`, 전송 오류 분류, 테스트 기한 10분·로드 실패 격리, 에이전트 배치 입력(`SINCLAIR_AGENT_MODEL_BATCH`, 실제 모델 폼 입력 호출 6→2), 앱 노트(`app-notes/`, `--app-notes`), 실패 시 앱 로그·크래시(`device.logs`, 실기 Android 17·iOS 18.7; 탐색 발견에도, 모델이 놓친 크래시는 `critical` 발견으로), 앱 사전 상태(`app.reset`·`app.setPermissions`, 헬퍼 0.2.3·iOS 러너 0.4.0), 에이전트 찾아서 스크롤(`scroll_to`, 실기 iPhone 모델 호출 6→4, 시간은 그대로이거나 늘어남), 같은 버튼이 여럿이면 같은 행의 글자로 좁혀 녹화(`near`, iPhone App Store·설정 실기 확인), 탐색이 이름 없는 컨트롤을 모델 없이 warning 으로(`ui-audit.ts`). iPhone 실기 확인 완료(iOS `openUrl` 추가, iOS 18.7 Studio 종단 27/27, near·트리 변경 뒤 재확인), Android 실기 확인 완료(Z Fold6 직접 USB Studio 종단 27/27, 헬퍼 0.2.2). 미룸(2026-11-14 결정): Windows 쪽 — packaging 04 Windows 체크리스트 수행과 그 결과로 정할 adb 서버 경유 모드 노출.

## Agent skills

### Issue tracker

이슈는 리포 안 `.scratch/<feature>/` 아래 로컬 마크다운 파일로 관리한다. `docs/agents/issue-tracker.md` 참고.

### Triage labels

기본 다섯 라벨(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`)을 그대로 쓴다. `docs/agents/triage-labels.md` 참고.

### Domain docs

single-context: 루트 `GLOSSARY.md` + `docs/adr/`. `docs/agents/domain.md` 참고.
