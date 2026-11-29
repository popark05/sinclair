# 03: Studio 작업 프로세스·IPC

**What to build:** IPC recording-list·get·save(편집, 사유·이름 → edits)·delete·restore·replay(지금 기기, 앱 처음부터 → replayRecording). 저장 전 parseCacheEntry, 액션 0개 거부.

**Acceptance:** 인프로세스 control-plane + FakeEngine 으로 각 동작, IPC 검사기.

**Blocked by:** 02

**Status:** ready-for-agent
