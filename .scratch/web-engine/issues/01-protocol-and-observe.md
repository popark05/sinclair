# 01: protocol web + engine-web 골격·관찰

**What to build:** protocol DEVICE_PLATFORMS 에 web(계약 테스트 먼저). packages/engine-web: 브라우저 해석(SINCLAIR_WEB_BROWSER → 설치된 Chrome → Playwright Chromium), CDP AX 트리 + DOM 스냅샷 → SemanticNode(역할 표·testId·placeholder·secure·disabled·checked·rect·글자 접기), ref 기억, observe·locate(locateInTree).

**Acceptance:** 로그인 시나리오 웹 페이지(테스트 픽스처 HTML)로 계약 스위트의 관찰·locate 케이스 통과, 역할 표 단위 테스트, 브라우저 없을 때 device-unavailable 안내.

**Blocked by:** 없음

**Status:** ready-for-agent

스펙: specs/0004-web-engine.md
