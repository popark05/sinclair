# 08: 데몬 종료 뒤 프로세스가 남는다 (실기기)

**Status:** done

실기기 검증(recording-cache 12) 뒤 정리에서 두 증상이 보였다: (1) Android 때 `kill -TERM` 한 데몬이 "데몬 종료" 로그를 찍고도 프로세스가 남음(30초 넘게) (2) iPhone 때 `pkill -f` 뒤 `xcodebuild`(러너)가 아이폰을 붙잡은 채 남음. 둘은 원인이 달랐다.

## 원인(측정으로 확인)

1. **지우지 않은 60초 타이머**: `android-backend.ts` `refreshNow` 가 `Promise.race([프로브들, new Promise(r => setTimeout(r, probeWaitMs))])` 를 쓰는데 경쟁이 끝나도 타이머를 지우지 않았다. 데몬(`engines.ts`)은 `probeWaitMs: 60_000`(승인 대기) 이라 인벤토리마다 60초 타이머가 남아 이벤트 루프를 붙잡았다(활성 리소스 `Timeout` 8개, 생성 위치 추적). 기본값 1.5초에서는 안 드러나 단위 테스트가 놓쳤다.
2. **둘째 SIGTERM 에 즉사**: `main.ts` 가 `process.once('SIGTERM')` 이라, `pkill -f` 가 런처와 데몬 둘에 보내고 런처가 하나를 더 전달하면 데몬이 첫 신호 처리 직후 기본 동작으로 죽어 `finally`(`ios.close()` → 러너 정지)가 건너뛰어졌다.

## 고친 것(실패 테스트 먼저, 변경을 되돌려 실패를 확인함)

- [x] `refreshNow` 가 경쟁 뒤 타이머를 `clearTimeout`(`android-backend.test.ts` 2). 실기기: 종료 32초+ → **3.0초**.
- [x] `xcodebuildLauncher`: 살아 있는 러너 레지스트리 + `killLiveRunners()` + `process.on('exit')` 안전망 — stop() 없이 `process.exit`·잡히지 않은 예외로 끝나도 러너가 남지 않는다(`xcodebuild-launcher.test.ts` 4, 훅을 끄면 실패).
- [x] `apps/runner-agent/src/signals.ts` `createSignalPolicy`: 첫 신호 = 우아한 종료, 1초 안의 중복 전달 = 무시, 그 뒤 신호 = 러너만 닫고 강제 종료(`signals.test.ts` 4). `bin.test.ts` 에 중복 SIGTERM 에도 우아하게 끝나는 실제 bin 테스트(옛 `once` 로 되돌리면 실패).
- [x] 실기기 확인: iPhone 러너가 떠 있는 상태(`xcodebuild` 1개)에서 `pkill -f` → 데몬 4.4초에 우아하게 종료, `xcodebuild`·데몬 프로세스 0개.

## 남은 것

- 종료까지 약 3~4초 걸린다(인벤토리 마지막 항목·러너 정리). 더 줄이려면 어디서 쓰는지 따로 재야 한다.
- `bin` 런처의 SIGKILL 방어(IPC `disconnect`)는 그대로다. 데몬이 SIGKILL 로 죽으면 `xcodebuild` 는 여전히 남는다(프로세스 그룹/pidfile 기반 정리는 하지 않았다).
- Windows 는 신호 전달이 없다는 기존 제약 그대로.
