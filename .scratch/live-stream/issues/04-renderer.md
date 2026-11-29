# 렌더러 LiveScreen·패널 연결·트리 느리게

**What to build:** LiveScreen(WebCodecs H.264·JPEG → canvas), DevicePanel 이 라이브면 canvas·좌표는 기기 크기, 실패 시 스냅샷, 라이브 동안 트리는 조작 뒤·2초마다.

**Acceptance:** 컴포넌트 테스트(가짜 스트림·디코더).

**Status:** done (2026-11-29)

**결과:** `live-player.ts`(fetch 스트림 → H.264 WebCodecs VideoDecoder(SPS 로 avc1.PPCCLL, 첫 키프레임 전 델타 버림, 회전 시 디코더 새로)·JPEG createImageBitmap, 멈추면 읽기 취소, 실패는 onError), DevicePanel: 설정이 오면 canvas·좌표와 하이라이트는 설정의 기기 크기·실패 시 스냅샷과 사유, Workspace: 라이브 동안 트리 폴링 2초(`SNAPSHOT_LIVE_INTERVAL_MS`). 테스트 live-player 5·device-panel 1·간격 3.

스펙: .scratch/live-stream/spec.md
