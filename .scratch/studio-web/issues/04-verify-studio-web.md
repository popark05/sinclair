# 04: verify-studio 웹 모드

**What to build:** `verify-studio --web`: 실제 Electron Studio + 작업 프로세스의 Chromium 으로 웹 로그인 페이지를 열어 패널 클릭·Inspector·세션(가짜 Claude API)·판정·내보내기(자연어·결정적)·녹화 저장·테스트 탭 실행·트레이스, 내보낸 테스트를 웹 엔진으로 돌려 통과(자연어는 녹화 재생 모델 0회). 실제 모델 옵션.

**Acceptance:** 스킬이 PASS 증거를 남긴다.

**Blocked by:** 02, 03

**Status:** ready-for-agent

스펙: .scratch/studio-web/spec.md
