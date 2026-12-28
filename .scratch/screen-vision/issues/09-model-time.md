# 09: 모델 시간 — effort 와 모델 비교

**What to build:** 기본값(Sonnet 5.5, medium)보다 빠르면서 성공률이 같은 설정이 있는지 잰다.

**Blocked by:** 01 (사용자 결정 필요: 비용)

**Status:** ready-for-human (실행기·대본 준비 끝. 비용 허락 대기)

- [ ] 비교: Sonnet 5.5 medium·low, Sonnet 5.6 medium·low. 같은 과제를 같은 시간대에 번갈아
- [x] 5.6 은 구조화 출력·strict 툴이 `schema_enforcement_failed` 로 멈출 수 있다. 실행기가 그 답의 툴을 실행하지 않는지 먼저 테스트
- [ ] 성공률·턴 수·act 시간·비용을 함께 기록. 차이가 오차 안이면 바꾸지 않는다

## 준비한 것 (2026-12-28)

- 5.6 의 `stop_reason: "schema_enforcement_failed"`: 처리가 없어 **그 답의 툴을 그대로 실행하고 있었다**(실패하는 테스트로 확인). 이제 그 답을 버리고 한 번만 다시 묻고, 또 그러면 실패로 끝낸다. 버린 답의 토큰도 센다. 판정도 같다(`claude.ts` `send`).
- 대본: `bench/kinds-live.ts` 의 `ARMS`. 티켓 15 세트에서 그림 없이 풀리는 9과제(설정 2·시계 2·구글 지도 1·샘플 상점 2·위키백과 2) × 네 설정 × 4번 = act 144회. 시작하는 설정을 과제·회차마다 옮긴다.

```bash
ARMS=claude-sonnet-5-5:medium,claude-sonnet-5-5:low,claude-sonnet-5-6:medium,claude-sonnet-5-6:low REPS=4 ONLY='^A-|^C-|B-layers' node --experimental-transform-types .scratch/screen-vision/bench/kinds-live.ts <시리얼> .scratch/screen-vision/evidence/09-models.json
```

- 어림(07 의 같은 과제 기록에서): 호출 약 480회, 입력 약 250만·출력 약 4만 토큰. 두 모델 단가가 같다(100만 토큰당 입력 2·출력 10달러). 캐시 할인이 없다고 쳐도 5.5달러쯤.
