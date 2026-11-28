# 10: 바뀌는 글자(한국어 상대 시간·날짜·개수)를 anchor 에서 거른다

**What to build:** 끝 anchor·gone 은 '숫자 두 자리 이상' 인 글자만 바뀌는 값으로 보고 뺀다. 한 자리 숫자(`5분 전`, `3건`, `5월`)와 숫자 없는 상대 표현(`방금`, `어제`, `오늘`)은 걸러지지 않아 다음 실행에 anchor 가 어긋나 재생이 헛되이 이어받기로 간다. 한 곳(`isVolatileLabel`)에서 판정해 endAnchors·goneAnchors 가 같이 쓴다.

**Blocked by:** 09 (done)

**Status:** done

- [x] `isVolatileLabel` 단위 테스트 먼저(한국어·영어 상대 시간, 날짜, 개수, 시각, 정적 라벨은 통과)
- [x] endAnchors·goneAnchors 가 사용
- [x] 정책 `exact/6`(옛 녹화의 anchor 에 바뀌는 글자가 있을 수 있다)

- 2026-11-28 구현·검증: `isVolatileLabel`(단위 52: 한국어·영어 상대 시간·날짜·개수·시각 / 정적 라벨 통과)을 endAnchors·goneAnchors 가 공유, 정책 `exact/6`. 정적 라벨 일부(`1일 배송`)도 거를 수 있으나 anchor 가 줄 뿐 틀린 통과는 없다.
