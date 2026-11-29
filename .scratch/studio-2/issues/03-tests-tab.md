# 03: 테스트 탭 — 파일 트리·Monaco

**What to build:** 가운데 탭에 테스트 폴더(`testsDir`)의 `*.sinclair.ts` 트리, Monaco(ESM 전용 워커, `@sinclair/runner` 공개 타입 extraLib)로 열기·저장(⌘S)·새 파일·이름 바꾸기, 저장 안 됨 표시. 내보내기 패널에 "파일로 저장". 파일 접근은 작업 프로세스/메인이 테스트 폴더 안으로만(경로 탈출 거부).

**Acceptance:** 컴포넌트·IPC 테스트(경로 탈출 거부 포함), verify-studio 에서 파일 열고 고쳐 저장.

**Blocked by:** 없음

**Status:** ready-for-agent

스펙: .scratch/studio-2/spec.md
