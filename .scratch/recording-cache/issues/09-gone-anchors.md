# 09: 사라져야 할 노드(gone anchor) — 삭제·닫기 스텝의 확인

**What to build:** 끝 anchor 는 '새로 나타난 노드' 만 본다. 삭제·닫기·지우기 스텝은 새로 나타나는 것이 없어 anchor 가 비고, 화면 서명이 조금만 달라져도 재생이 성공으로 끝난다. 녹화 때 시작 화면에 있었다가 끝 화면에서 사라진 이름 있는 노드를 `end.gone` 으로 남기고, 재생은 그 과반이 다시 사라졌는지 본다. 재생 시작 화면에 이미 없던 것은 증거가 아니라 세지 않는다.

**Blocked by:** 08 (done)

**Status:** done

- [x] protocol: `end.gone?: CacheTarget[]`(상한 8, gap 항목에는 없음) + 계약 테스트 먼저
- [x] agent: `goneAnchors()` + runAct 가 `end.gone` 을 싣는다
- [x] agent: 재생 끝 확인에 gone(과반이 사라짐, 시작 화면에 있던 것만 센다)
- [x] runner: 정책 `exact/5`
- [x] 문서: spec 갱신

- 2026-11-28 구현·검증: protocol `end.gone`(계약 3), agent `goneAnchors`(6)·runAct 기록(2)·재생 gone 확인(4, 시작 화면에 있던 것만 증거·과반), 정책 `exact/5`. 로그인 흐름의 기록에 이전 화면의 제목·버튼이 gone 으로 들어가는 것을 확인했다. 실기기 확인은 하지 않았다.
