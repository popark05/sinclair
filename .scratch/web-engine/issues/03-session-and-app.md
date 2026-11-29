# 03: 세션·앱 식별·대화상자

**What to build:** session open(url)·back·restart(새 탭, 저장소 유지)·reset(새 컨텍스트), observe.location, 웹 앱 식별 = origin(러너 녹화 키), JS 대화상자 accept 정책.

**Acceptance:** restart 가 처음 URL 로, 녹화 키가 origin, alert 뒤에도 테스트가 진행.

**Blocked by:** 02

**Status:** done (2026-11-29)

스펙: specs/0004-web-engine.md

## 결과

- 세션 open·back·restart(새 탭, 저장소 유지)·reset(새 컨텍스트), location=URL, JS 대화상자 accept 는 02 에서(계약 스위트의 restart 검사 통과).
- 앱 식별: agent `appOf(observation)` = 웹은 location 의 origin(file: 은 경로), 모바일은 트리 패키지 — `webOriginOf` 함께 내보냄. 러너 녹화 키가 이것을 쓴다(테스트 먼저: 경로·질의가 달라도 같은 origin 이면 같은 녹화).
- 남김: 에이전트 루프의 startApp·restart_app 대상은 아직 트리 패키지(웹에서는 비어 엔진 기본 startUrl 로 감 — 의도대로). Studio 의 녹화 저장 키는 Studio 웹 묶음에서 같은 appOf 로.
