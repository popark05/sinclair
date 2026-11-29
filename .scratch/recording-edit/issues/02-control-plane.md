# 02: control-plane 목록·앞 모습·되돌리기

**What to build:** `GET /cache?app=&q=&limit=`(요약, 최근 순), PUT·DELETE 가 그때 항목을 앞 모습으로, `GET /cache/:key/previous`, `POST /cache/:key/restore`. memory·SQLite(스키마 올림) 같은 계약 스위트.

**Acceptance:** 계약 스위트 두 저장소, HTTP 테스트.

**Blocked by:** 01

**Status:** ready-for-agent
