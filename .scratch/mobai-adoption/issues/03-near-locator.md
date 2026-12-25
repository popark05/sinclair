# 03: near locator 와 애매한 대상 녹화

**What to build:** 같은 기술자가 여럿일 때 가까운 라벨로 좁힌다. 지금은 녹화를 버려 그 act 가 매번 라이브로 돈다.

**Blocked by:** None

**Status:** 구현 완료(2026-12-25) — iPhone 실기만 남음(충전 중)

- [x] protocol 질의(`LocatorQuery.near`, `isNear`·`findNear`)·계약 테스트, 러너 `getByRole` 의 `near`, Studio 내보내기 locator
- [x] 녹화 기술자에 가까운 라벨(`target.near`). Studio 녹화 탭은 보여 주고 지킨다(고치는 칸은 없음)
- [x] 재생은 여전히 정확히 하나일 때만. 하나만 보여도 near 를 확인한다
- [x] 실제 Chrome: `ul/li`·`div`·`table`·`article` 네 마크업. 실제 모델로 `div` 상점 녹화 → 재생 → 순서 바꿈 재생 성공, 품절이면 누르지 않고 멈춤
- [x] SM-F956N 설정 앱: 디스플레이의 이름 없는 라디오 둘(testId 같음)을 `다크` 로 가르고, 켜져 있는 것을 재생으로 탭해 상태가 그대로임을 확인. 나머지 화면 여섯(설정 첫 화면·알림·앱 알림·소리 및 진동·연결, 샘플 상점)에는 겹치는 대상이 없었다(앱 알림의 스위치는 이름이 있다) — 실기 표본은 화면 하나
- [ ] iPhone 의 목록 트리
