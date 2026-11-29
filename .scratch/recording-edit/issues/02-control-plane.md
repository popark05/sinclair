# 02: control-plane 목록·앞 모습·되돌리기

**What to build:** `GET /cache?app=&q=&limit=`(요약, 최근 순), PUT·DELETE 가 그때 항목을 앞 모습으로, `GET /cache/:key/previous`, `POST /cache/:key/restore`. memory·SQLite(스키마 올림) 같은 계약 스위트.

**Acceptance:** 계약 스위트 두 저장소, HTTP 테스트.

**Blocked by:** 01

**Status:** done (2026-11-29)

**결과:** `RecordingLibrary`(CacheStore + list·previous·restore) memory·SQLite(스키마 6 `recording_cache_previous`, 쓰기·지우기·되돌리기는 앞 모습과 한 트랜잭션) 같은 계약 스위트, `GET /cache?app=&q=&limit=`·`GET /cache/:key/previous`·`POST /cache/:key/restore`. 지운 키는 앞 모습이 있으면 목록에 deleted.
