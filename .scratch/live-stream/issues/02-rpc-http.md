# 디바이스 RPC HTTP /stream/

**What to build:** deviceId

**Acceptance:** serveHttp 에 토큰 검사한 바이너리 스트림 엔드포인트(연결 끊기면 기기 서버 정리), 백엔드가 stream 이 없으면 404.:가짜 백엔드로 HTTP 스트림·토큰·끊김 정리 테스트.

**Status:** done (2026-11-29)

**결과:** `RpcDispatcher.openStream`(createDeviceServer 가 단다 — 기기 RPC 줄을 거치지 않음), `serveHttp` 의 `GET /stream/:deviceId?maxSize=&bitRate=`(같은 토큰, application/octet-stream, 배압·연결 끊기면 기기 스트림 닫음, 없는 기기·스트림 없는 백엔드 404·여는 실패 503). 테스트 stream-http 3. rpc-serialization 검사 재실행 통과.

스펙: .scratch/live-stream/spec.md
