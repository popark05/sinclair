# 06: 러너 excludeTags + Cycle suite.excludeTags

**What to build:** 제목의 `@태그` 가 겹치는 테스트는 attempt 없이 건너뜀(skipTests 와 같은 길). 데몬이 Cycle 의 값을 전달.

**Blocked by:** 없음

**Status:** done

스펙: specs/0003-explore-and-bug-bash.md

## Comments

- 2026-11-28 구현(테스트 먼저):
  - protocol `testTags`·`hasAnyTag`: 테스트 이름(describe 경로 포함)의 `@태그` 규칙을 한 곳으로(control-plane `tagsOf` 가 이것을 쓴다 — 필수 태그와 제외가 같은 규칙). 단어 안의 @(이메일)는 태그가 아니다. 앞 @ 는 있어도 없어도 같다.
  - 러너 `excludeTags`: 태그가 겹치는 테스트는 attempt 를 만들지 않고 보고하지도 않는다(skipTests 와 같은 길), 리포트 `excludedByTag`.
  - control-plane Cycle `suite.excludeTags`(빈 문자열·배열 아님은 400, 앞 @ 정리) → 클레임 응답 suite 로 데몬에.
  - runner-agent: 데몬이 suite.excludeTags 를 러너에, `run --exclude-tags a,b`(`SINCLAIR_AGENT_EXCLUDE_TAGS`), 결과 로그 "태그로 건너뜀 N". explore 명령에는 없다.
- 실기기 확인 안 함(러너의 테스트 선택만 바뀐다 — fake 엔진 데몬 테스트가 Cycle → 클레임 → 러너 경로를 덮는다).
