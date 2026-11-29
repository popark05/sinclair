# 05: verify-studio 검사

**What to build:** verify-studio(fake·웹)에 녹화 탭: 세션이 저장한 녹화가 목록에 → 스텝 고치기·저장(이력) → 이 기기에서 재생 → 되돌리기.

**Acceptance:** verify-studio PASS.

**Blocked by:** 04

**Status:** done (2026-11-29)

**결과:** verify-studio `verify-web.ts` 23/23(녹화 탭 4개 포함). 드러난 것: 목록 다시 읽기가 결과 문구를 지움(고침·테스트), engine-web 조작의 변화 기다림 중 탭 교체(restart)로 '닫힌 탭' 오류(고침·브라우저 테스트).
