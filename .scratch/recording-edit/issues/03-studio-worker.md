# 03: Studio 작업 프로세스·IPC

**What to build:** IPC recording-list·get·save(편집, 사유·이름 → edits)·delete·restore·replay(지금 기기, 앱 처음부터 → replayRecording). 저장 전 parseCacheEntry, 액션 0개 거부.

**Acceptance:** 인프로세스 control-plane + FakeEngine 으로 각 동작, IPC 검사기.

**Blocked by:** 02

**Status:** done (2026-11-29)

**결과:** `worker/recordings.ts`(목록·열기(지운 녹화는 앞 모습을 본문으로)·편집 저장(이력 덧붙임·최근 20·계약 검사·액션 0개 거부·이름·사유 필수)·지우기·되돌리기·이 기기에서 재생(앱 처음부터 → replayRecording, 비밀값 칸)), IPC recording-* 6종(메인이 control-plane 을 설정에서), preload `recordings`. 세션·실행 중엔 재생 거부.
