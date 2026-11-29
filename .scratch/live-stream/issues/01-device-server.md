# 기기 쪽 StreamServer + device-layer stream()

**What to build:** 헬퍼 APK 의 StreamServer(app_process, 가상 디스플레이 미러 + MediaCodec H.264 → LocalServerSocket), 프레임 형식 파서, AndroidBackend.stream(deviceId) 프레임 AsyncIterable·close.

**Acceptance:** 실기(SM-N981N 등)에서 설정 프레임(크기) + 키프레임 + 초당 여러 프레임, close 뒤 기기에 서버 프로세스가 남지 않음. 파서 단위 테스트.

**Status:** done (2026-11-29)

**결과:** protocol `stream-frames`(인코더·조각 파서·설정 검증, 계약 테스트), 헬퍼 APK `StreamServer`(app_process·가상 디스플레이 미러·MediaCodec H.264·SPS/PPS 를 키프레임 앞에·회전 시 다시 시작·연결 끊기면 끝), 헬퍼 0.2.0 + 온보딩이 다른 버전이면 다시 깖(`HELPER_VERSION` 한 곳), `AndroidBackend.stream()`·`shell()`, routeBackends. 실기 SM-N981N: 설정(480×1080 / 1080×2400) → 키프레임 → 정지 화면 5fps·스크롤 중 약 17fps, ffprobe 58/58 프레임 디코드, close 뒤 서버 프로세스 없음.

스펙: .scratch/live-stream/spec.md
