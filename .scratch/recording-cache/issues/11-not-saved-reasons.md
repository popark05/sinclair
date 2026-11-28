# 11: 녹화가 저장되지 않은 이유를 보인다

**What to build:** 지금은 act 가 녹화되지 않아도(대상이 화면에서 하나로 안 정해짐·가림에 걸림·첫 입력부터 이번 실행의 값·액션 50개 초과) 아무 말이 없다. 사용자는 '왜 이 스텝은 매번 모델을 쓰지?' 를 알 수 없다. 이유를 `TestResult.cache.notRecorded` 와 act 스텝 줄(` [녹화 안 함: …]`)에 남기고, gap 으로 앞부분만 저장한 수(`gapped`)도 센다.

**Blocked by:** 10 (done)

**Status:** done

- [x] agent: `ActResult.notRecorded`(녹화를 못 한 이유: 대상 애매·가림)
- [x] runner: 첫 입력부터 gap·액션 초과·액션 없음 이유, 스텝 줄 표시, `cache.notRecorded`·`cache.gapped`
- [x] 기존 `{saved, unconfirmed, evicted}` 는 그대로(키 추가만)

- 2026-11-28 구현·검증: agent `ActResult.notRecorded`(ambiguous-target·leak), runner `NotRecordedReason`(+first-gap·too-many-actions·no-action)·`TestResult.cache.notRecorded/gapped`(키는 있을 때만)·act 스텝 줄 ` [녹화 안 함: …]`(이벤트 instruction 에 실려 Console 에 보인다). 이벤트 스키마·control-plane 은 바꾸지 않았다.
