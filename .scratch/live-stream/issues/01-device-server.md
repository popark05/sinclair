# 기기 쪽 StreamServer + device-layer stream()

**What to build:** 헬퍼 APK 의 StreamServer(app_process, 가상 디스플레이 미러 + MediaCodec H.264 → LocalServerSocket), 프레임 형식 파서, AndroidBackend.stream(deviceId) 프레임 AsyncIterable·close.

**Acceptance:** 실기(SM-N981N 등)에서 설정 프레임(크기) + 키프레임 + 초당 여러 프레임, close 뒤 기기에 서버 프로세스가 남지 않음. 파서 단위 테스트.

**Status:** ready-for-agent

스펙: .scratch/live-stream/spec.md
