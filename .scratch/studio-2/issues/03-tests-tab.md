# 03: 테스트 탭 — 파일 트리·Monaco

**What to build:** 가운데 탭에 테스트 폴더(`testsDir`)의 `*.sinclair.ts` 트리, Monaco(ESM 전용 워커, `@sinclair/runner` 공개 타입 extraLib)로 열기·저장(⌘S)·새 파일·이름 바꾸기, 저장 안 됨 표시. 내보내기 패널에 "파일로 저장". 파일 접근은 작업 프로세스/메인이 테스트 폴더 안으로만(경로 탈출 거부).

**Acceptance:** 컴포넌트·IPC 테스트(경로 탈출 거부 포함), verify-studio 에서 파일 열고 고쳐 저장.

**Blocked by:** 없음

**Status:** done (2026-11-29)

스펙: .scratch/studio-2/spec.md

## 결과

- 메인 `test-files.ts`: 테스트 폴더 안 *.sinclair.ts 만 나열(숨김·node_modules·심링크 제외)·읽기·쓰기(크기 상한)·만들기·이름 바꾸기. 상대 경로만, 정규화·실제 경로(심링크 해석)까지 폴더 안. IPC `tests-*` 채널, preload `api.tests`.
- 렌더러 `TestsPanel`(목록·열기·저장 안 됨·⌘S·저장·새 파일 템플릿·이름 바꾸기·저장 안 된 파일 떠날 때 확인), `CodeEditor`(@monaco-editor/react + 번들 monaco, TS·편집기 전용 ESM 워커, `@sinclair/runner` 선언 extraLib), Workspace 에 '테스트' 탭(세션·편집 상태는 감추기만), 내보내기 '테스트 폴더에 저장'.
- `runner-dts.test.ts` 가 선언과 러너 표면(Fixtures·Locator·Screen·판정)의 이름을 맞춰 본다.
- 실제 Electron 스모크(Playwright): 열기·편집·⌘S 저장·자동 완성 확인. 거기서 잡은 결함: Monaco 단축키가 첫 렌더의 onSave(옛 내용)를 쥠 → ref. 버튼 글자 잘림 → 두 줄 배치.
- 테스트: test-files 8, tests-panel 5, runner-dts 4, export-panel +1.
