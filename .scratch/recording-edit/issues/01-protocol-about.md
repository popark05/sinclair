# 01: CacheEntry about·edits 계약, 저장할 때 about 싣기

**What to build:** protocol `CacheEntry.about?`(testId·engine·app·instruction·callIndex)·`edits?`(at·by·reason, ≤20) + parseCacheEntry. 러너가 녹화를 커밋할 때, Studio save-recording 이 저장할 때 about 을 싣는다(키를 만든 같은 값).

**Acceptance:** 계약 테스트(통과·거부), 러너 녹화 항목의 about 이 그 키의 값과 같음, Studio 저장도.

**Status:** ready-for-agent
