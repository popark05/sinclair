# 12: 앱 안 WebView 화면이 트리에 안 보이던 것

**What to build:** Android 헬퍼가 앱 안 WebView 의 내용을 트리에 싣는다(헬퍼 0.2.5). 관문 1 을 Kia 앱으로 준비하다 찾은 버그.

**Blocked by:** None

**Status:** ready-for-human (구현·실기 확인 완료)

- [x] Compose 가 AndroidView 를 감싼 노드를 일부러 "보이지 않음" 으로 표시하는데, 헬퍼가 그 안까지 버렸다 → 바로 아래 보이는 자식은 싣는다
- [x] 창 전환 이벤트만 받는 접근성 서비스만 있으면 Chromium 이 내용을 내주지 않는다 → `typeWindowContentChanged` 도 받는다
- [x] Chromium 은 처음 물어본 뒤에 노드를 만든다 → 빈 WebView 면 0.6초까지 다시 읽고, 끝내 비면 5초 동안은 기다리지 않는다
- [x] WebView 와 그 문서 뿌리가 두 겹으로 나와 스크롤 대상이 애매했다 → 한 겹으로

## Comments

- 2026-12-26 SM-F936N, `com.kia.oneapp.kr.qa`(로그인하지 않음), Sonnet 5.5 medium, 과제 5개를 두 번씩(12턴·90초 한도, `bench/tests-kia`): **0/10 → 10/10**(`evidence/12-kia-webview-{before,after}.json`). 한 겹으로 줄인 최종 헬퍼로 한 번 더 5/5. 전의 '고객센터' 2건은 에이전트가 화면은 열었으나 판정이 글자를 보지 못한 실패다. 두 헬퍼는 번갈아 돌리지 않고 이어서 돌렸다.
- 다른 앱의 WebView, 다른 기기는 확인하지 않았다. 자바 쪽에 단위 테스트가 없어 회귀는 실기로만 잡힌다.
- WebView 화면을 지나는 옛 녹화는 트리가 달라져 이어받기로 넘어갈 수 있다.
