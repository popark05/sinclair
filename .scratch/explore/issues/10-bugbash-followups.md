# 10: 버그 배시 실측 후속 (2026-11-29, Android + iPhone 두 기기 측정에서)

**Status:** needs-triage

스펙: specs/0003-explore-and-bug-bash.md, 측정 증거 `.scratch/explore/evidence/bugbash-2026-11-29*.json`

각 항목은 독립 티켓으로 나눌 수 있다.

1. ✅ 2026-11-29 고침 — 기기 목록 읽기가 못 띄운 러너를 백오프(30초부터 두 배, 상한 5분) 뒤 뒤에서 다시 띄운다(`runnerRetryBackoffMs`, 떠 있던 러너가 끝난 경우도). 실행기가 없으면 다시 하지 않는다. 단위 테스트(가짜 usbmuxd·잠김→풀림); 실기 잠금 재현은 안 함. **iOS 러너가 한 번 못 뜨면 그 기기를 다시 시도하지 않는다.** "Timed out while enabling automation mode"(잠긴 iPhone 추정) 두 번 뒤 기기가 unreachable 로 빠지고 Run 은 queued 로 남았다 — 데몬을 다시 띄워야 돌았다. Android 헬퍼의 백오프 재온보딩처럼 iOS 러너도 백오프 뒤 다시.
2. ✅ 2026-11-29 고침 — `explore.finished.actions`(실행한 액션 요약 전부, 가림 적용, 상한 200×300자; protocol 계약 테스트 먼저) → Run 뷰 `explore.actions` → Console 탐색 상세 '실행한 액션 N개'(접힘) · `bugbash findings` 의 탐색별 목록, 스킬은 읽기 전용 charter 를 여기서 감사. 실기기 탐색 1개로 끝까지 확인, verify-console PASS. **탐색 Run 에 턴 기록이 없다.** 발견·평가만 남아, 읽기 전용 지시를 지켰는지(개인 iPhone 설정을 바꾸지 않았는지) 감사할 수 없다. 탐색의 액션 요약(executedSteps)을 Run 에 남기는 것을 검토.
3. ✅ 2026-11-29 고침 — 엔진 계약 `clear`(NODE_ACTIONS, 계약 스위트 먼저), FakeEngine, engine-mobile(탭 → 커서 끝 → 글자 수만큼 지우기 키 → 빈 값 확인, 남으면 not-actionable; secure 는 64번), iOS 는 KEYCODE_MOVE_END 무시(포커스 시 커서가 끝), 에이전트 툴 `clear`(act·탐색, 녹화 CACHE_TOOLS·재생), 러너 `locator.clear()`, Studio 결정적 내보내기. 실기 Android(샘플 상점 쿠폰 칸)·iPhone(설정 검색 칸) 통과. **입력 칸을 비우는 툴이 없다.** `type` 은 덧붙이기만 해 "유효한 쿠폰 뒤 없는 코드" 같은 바꿔 쓰기 시나리오를 시험할 수 없었다.
4. **act 가 효과 없는 정당한 탭을 '진척 없음' 으로 막힌다.** 수정판에서 수량 1 의 `−` 를 두 번 누르는 act 가 blocked(Incident action-failed) — 고친 빌드에서 재현 테스트가 inconclusive. 스킬 규칙으로 우회 중(효과가 없을 수 있는 누르기는 한 act 에 한 번).
5. **탐색기의 화면 변화 요약이 값을 엉뚱한 줄에 붙인다.** "목록의 사과 3,000원 vs 장바구니 1,200원" 이라는 거짓 발견이 두 탐색에서 나왔다(재현 안 돼 버려짐 — 오탐 방지는 동작했다).
6. **같은 결함의 반복 보고.** "결재하기" 를 탐색 9개가 모두 보고 — 앞 발견을 다음 charter 에 알리는 방법.
7. **`app.restart` 뒤 판정하는 재현 테스트의 탭 act 하나가 '녹화할 액션이 없음'** 으로 녹화되지 않음(09 에서 발견, 원인 미조사).
8. **기준의 Android 2대 측정** — 두 번째 Android 기기를 연결하면 같은 스킬로.
