# 09: 모델 시간 — effort 와 모델 비교

**What to build:** 기본값(Sonnet 5.5, medium)보다 빠르면서 성공률이 같은 설정이 있는지 잰다.

**Blocked by:** 01 (사용자 결정 필요: 비용)

**Status:** needs-info

- [ ] 비교: Sonnet 5.5 medium·low, Sonnet 5.6 medium·low. 같은 과제를 같은 시간대에 번갈아
- [ ] 5.6 은 구조화 출력·strict 툴이 `schema_enforcement_failed` 로 멈출 수 있다. 실행기가 그 답의 툴을 실행하지 않는지 먼저 테스트
- [ ] 성공률·턴 수·act 시간·비용을 함께 기록. 차이가 오차 안이면 바꾸지 않는다
