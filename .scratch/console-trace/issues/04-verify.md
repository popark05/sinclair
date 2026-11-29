# 04: 검증

**What to build:** verify-console 에 트레이스 화면(실제 control-plane + 가짜 엔진 실패 run 이 올린 트레이스), 실기 데몬 Cycle 의 실패 시도 트레이스가 Console 에 보이는지.

**Acceptance:** verify-console PASS, 실기 증거.

**Blocked by:** 02, 03

**Status:** done (2026-11-29)

**결과:** verify-console 12/12(trace-upload·케이스 링크·트레이스 화면). 실기: 데몬(기본 on-failure)이 SM-N981N 설정 앱의 실패 시도 트레이스(trace.json·000.png·000.tree.json)를 올리고 Console 트레이스 화면이 실제 스크린샷과 함께 그려짐 — `.scratch/console-trace/04-live-latest.json`(화면 이미지는 계정 정보가 보여 남기지 않음).
