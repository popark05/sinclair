# 05: 한 스텝씩·실패에서 멈춤

**What to build:** 실행 패널의 [한 스텝씩] 토글(스텝마다 멈춤, [다음 스텝])과 [실패에서 멈춤](기본 켬). 멈추면 패널에 어디서·왜, 스냅샷 폴링을 다시 켜 기기 화면·Inspector 가 그 순간을 보인다(locator 후보를 바로 시험). [계속]·[중지](DebugStop). 01 의 게이트를 IPC 로.

**Acceptance:** fake 로 멈춤·계속·중지·한 스텝씩, 멈춘 동안 Inspector 가 지금 트리를 보임. 실기 한 번.

**Blocked by:** 04

**Status:** done (2026-11-29)

스펙: .scratch/studio-2/spec.md

## 결과

- 실행 관리자: 한 스텝씩(스텝 앞 paused step)·실패에서 멈춤(실패 직후 paused failure — 어디서·실패 사유), resume(continue|step), 멈춘 동안 중지 = 그 자리 DebugStop. 01 의 게이트를 그대로 씀.
- IPC: start 의 stepMode·pauseOnFailure, `test-run-resume`, 이벤트 paused·resumed.
- 화면: [한 스텝씩]·[실패에서 멈춤(기본 켬)] 체크, 멈추면 안내(다음 스텝 앞/실패·테스트·스텝·사유) + [다음 스텝]·[계속], 멈춘 동안 busy 를 풀어 화면 폴링·Inspector 가 그 순간을 보인다.
- 실기(SM-N981N, Playwright): D1 실행 → 실패에서 멈춤 → 기기 패널이 장바구니("결재하기"), Inspector 트리에 `button "결재하기" · checkout` → [계속] → 끝(실패 1). 버튼 찌그러짐 → 두 줄 배치.
- 테스트: test-runs +3(실패에서 멈춤·한 스텝씩·멈춘 동안 중지), studio-ipc +1, test-run-panel +1.
