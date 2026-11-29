# 02: 조작·안정화

**What to build:** perform(tap·double_tap·long_press·type·clear·press·check·select·scroll·scroll_to), ref → 기술자 재탐색, 스크롤해 보이게 한 뒤 좌표 입력, 액션 뒤 화면 변화·잠잠해짐 대기, keyboard·performAt.

**Acceptance:** 계약 스위트 전부 통과(웹 페이지), 화면 전환 뒤 옛 화면을 보지 않음(지연 전환 페이지).

**Blocked by:** 01

**Status:** done (2026-11-29)

스펙: specs/0004-web-engine.md

## 결과

- protocol `DEVICE_PLATFORMS` 에 web(계약 테스트 먼저), Studio 기기 타입은 protocol 플랫폼 타입을 따름.
- `packages/engine-web`: 브라우저 해석(SINCLAIR_WEB_BROWSER → 설치된 Chrome → Playwright Chromium, 없으면 device-unavailable 안내), CDP 접근성 트리 + DOM 스냅샷 → SemanticNode(역할 표, testId=data-testid, placeholder, password=secure, disabled·checked·focused·selected, 뷰포트 rect, 구조 노드 접기, 이름 없는 부모 아래 글자만 text), ref → DOM 노드(관찰 사이에도 살아 있어 그대로 다시 찾음).
- 조작: 보이게 스크롤 → 가운데 좌표로 마우스·키보드(tap·double_tap·long_press·type·clear·press·check·select·scroll·scroll_to), performAt·keyboard, 액션 뒤 화면 변화·잠잠해짐 대기(역할·이름·testId 서명). 세션 open·back·restart(새 탭)·reset(새 컨텍스트), location=URL, JS 대화상자 accept.
- 엔진 계약 스위트 20/20(로그인 웹 페이지, 0.3초 지연 전환 포함), 트리 테스트 3개(실제 Chrome 158).
