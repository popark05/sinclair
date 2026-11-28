# 08: 이번 실행의 값은 재생하지 않는다 (run-time gap)

**What to build:** `type` 으로 입력한 글자가 이 act 가 화면에서 읽은 값(코드·참조번호·화면에 보이던 글자)이거나 날짜·시각이면, 녹화는 그 액션 앞까지만 남기고 `gap` 으로 표시한다. 재생은 앞 액션만 하고 이어받는다 — 다음 실행의 앱이 다른 값을 줄 수 있어, 옛 값을 다시 치면 틀린 상태로 '재생 성공' 이 된다. 목표(instruction)에 적힌 값과 모델이 스스로 지은 값은 지금처럼 재생한다.

**Blocked by:** 07 (done)

**Status:** done

- [x] protocol: `CacheEntry.gap?: { reason }`(닫힌 검증, 앞 액션 ≥1·end.anchors 비어 있어야 함) + 계약 테스트 먼저
- [x] agent: 판정 순수 함수(`derivedReason`·`derivedJoinReason`) + 단위 테스트
- [x] agent: runAct 가 판정해 `recording.gapAt` 을 싣는다(글자 하나씩, 여러 칸에 나눠 친 값은 이어 붙여)
- [x] agent: 재생이 gap 항목은 앞 액션만 하고 diverged(이유 표시)로 이어받는다
- [x] runner: gap 항목 스테이징·이어받기 병합, 재생 정책 `exact/4`(옛 녹화는 옛 값을 담고 있을 수 있다)
- [x] studio: 녹화 캐시 저장이 같은 규칙(잘라서) 저장
- [x] 문서: spec 의 '알려진 한계' 갱신, GLOSSARY

## Comments

- 2026-11-28 설계: reference/e2e 의 derived 판정(목표·params 에 적힌 값은 재생, 화면에서 읽은 값은 gap)을 설계만 참고해 다시 썼다(코드 복사 없음). sinclair 의 SemanticNode 에는 입력칸 목적(inputPurpose)이 없어 '일회용 코드 칸' 규칙은 뺐다 — 화면에서 읽은 값 규칙이 코드 입력의 주된 경로를 덮는다.
- 2026-11-28 구현·검증: protocol `CacheEntry.gap`(닫힌 검증)·계약 테스트 3, agent `derived.ts`(16 단위)·`runAct` 가 `recording.gap {at, reason}`(통합 9)·`cacheableRecording`(앞부분 자르기)·재생 gap 이어받기(3), runner 스테이징·이어받기 병합·strict 허용·정책 `exact/4`(통합 4), studio 녹화 저장이 같은 규칙으로 자름(2)·저장 문구. `pnpm check` 통과(1276). 실기기·실제 모델 확인은 하지 않았다.
- 알려진 구멍: 목표에 적지 않고 화면에도 안 보인 값(SMS 코드)은 모델이 지은 값과 구별되지 않는다. 쌍둥이 컨트롤·goneAnchors·한국어 휘발성 글자는 별도 티켓(분석의 우선순위 2·3).
