# 01: protocol web + engine-web 골격·관찰

**What to build:** protocol DEVICE_PLATFORMS 에 web(계약 테스트 먼저). packages/engine-web: 브라우저 해석(SINCLAIR_WEB_BROWSER → 설치된 Chrome → Playwright Chromium), CDP AX 트리 + DOM 스냅샷 → SemanticNode(역할 표·testId·placeholder·secure·disabled·checked·rect·글자 접기), ref 기억, observe·locate(locateInTree).

**Acceptance:** 로그인 시나리오 웹 페이지(테스트 픽스처 HTML)로 계약 스위트의 관찰·locate 케이스 통과, 역할 표 단위 테스트, 브라우저 없을 때 device-unavailable 안내.

**Blocked by:** 없음

**Status:** done (2026-11-29)

스펙: specs/0004-web-engine.md

## 결과

- protocol `DEVICE_PLATFORMS` 에 web(계약 테스트 먼저), Studio 기기 타입은 protocol 플랫폼 타입을 따름.
- `packages/engine-web`: 브라우저 해석(SINCLAIR_WEB_BROWSER → 설치된 Chrome → Playwright Chromium, 없으면 device-unavailable 안내), CDP 접근성 트리 + DOM 스냅샷 → SemanticNode(역할 표, testId=data-testid, placeholder, password=secure, disabled·checked·focused·selected, 뷰포트 rect, 구조 노드 접기, 이름 없는 부모 아래 글자만 text), ref → DOM 노드(관찰 사이에도 살아 있어 그대로 다시 찾음).
- 조작: 보이게 스크롤 → 가운데 좌표로 마우스·키보드(tap·double_tap·long_press·type·clear·press·check·select·scroll·scroll_to), performAt·keyboard, 액션 뒤 화면 변화·잠잠해짐 대기(역할·이름·testId 서명). 세션 open·back·restart(새 탭)·reset(새 컨텍스트), location=URL, JS 대화상자 accept.
- 엔진 계약 스위트 20/20(로그인 웹 페이지, 0.3초 지연 전환 포함), 트리 테스트 3개(실제 Chrome 158).
