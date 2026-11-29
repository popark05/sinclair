# 04: verify-studio 웹 모드

**What to build:** `verify-studio --web`: 실제 Electron Studio + 작업 프로세스의 Chromium 으로 웹 로그인 페이지를 열어 패널 클릭·Inspector·세션(가짜 Claude API)·판정·내보내기(자연어·결정적)·녹화 저장·테스트 탭 실행·트레이스, 내보낸 테스트를 웹 엔진으로 돌려 통과(자연어는 녹화 재생 모델 0회). 실제 모델 옵션.

**Acceptance:** 스킬이 PASS 증거를 남긴다.

**Blocked by:** 02, 03

**Status:** done (2026-11-29)

**결과:** `.claude/skills/verify-studio/scripts/verify-web.ts`(+ 공용 `lib.ts`) fake 19/19·실제 모델(Sonnet 5.5) 19/19 — 세션 3턴 성공, 내보낸 자연어 테스트 replayed 모델 0회. 고친 것: 웹 트리 루트 rect = 뷰포트(화면 클릭 hit-test), 시작 URL 없는 open()/restart() 는 지금 페이지, DevicePanel 틀 너비, 웹 기기 스냅샷의 탭 교체 경합 재시도, 세션 패널 안내(웹은 시작 URL). 증거 `.scratch/studio-web/evidence/`.

스펙: .scratch/studio-web/spec.md
