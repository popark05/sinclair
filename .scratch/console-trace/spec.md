# Console 트레이스: 데몬·CLI 의 실패한 시도를 스텝마다 Console 에서

Studio 묶음 2 가 만든 트레이스(스텝마다 뒤 화면·트리·act 턴)는 지금 Studio 실행에서만 남고 Studio 에서만 본다. Cycle 의 실패를 분석하는 사람은 Console 케이스 상세의 마지막 화면 하나만 본다 — "어디서부터 어긋났는지" 는 기기를 다시 붙여 재현해야 안다. 이 묶음은 데몬·CLI 가 남긴 트레이스를 control-plane 에 올려 Console 에서 본다.

## 결정 (2026-11-29, 사용자)

| 항목 | 결정 |
| --- | --- |
| 기록 기본값 | **실패한 시도만**(on-failure). `--trace off\|on-failure\|on`, Cycle 의 `suite.trace` 가 노드 설정보다 우선 |
| 뷰어 | **Console 에 따로**(일반 CSS). 형식·검증기는 공유 |
| 보관 | **지우지 않음**(지금 아티팩트처럼 수동 정리) |

## 결정 (설계)

| 항목 | 결정 | 까닭 |
| --- | --- | --- |
| 형식의 자리 | `Trace`·`parseTrace`·`TRACE_SCHEMA`·`TRACE_LIMITS` 를 **protocol** 로(러너는 다시 내보냄). 형식은 바꾸지 않는다 | 러너(쓰는 쪽)와 Studio·Console(읽는 쪽)의 계약. Console 은 브라우저 번들이라 러너(Node fs)를 못 부른다 |
| 업로드 단위 | 남긴 트레이스의 파일마다 아티팩트 하나: 키 `<attemptId>.trace.json`·`<attemptId>.NNN.png`·`<attemptId>.NNN.tree.json`, kind `trace`. 러너가 시도 끝(attempt.finished)에 신고한다 | 서버는 신고된 키만 받는다(지금 규칙). 키에 `/` 가 없다. 파일별이라 Console 이 고른 스텝만 받는다 |
| 기록 비용 | on-failure 도 스텝마다 화면을 잡아 두었다가 통과하면 버린다(실패를 미리 모른다). 실기 스텝당 약 1~2초 — 감수(사용자 결정). 끄려면 `--trace off` | 실패 직전 화면들이 필요한 정보다 |
| 업로드 | runner-agent 가 지금 실패 스냅샷처럼 run 뒤에 올리고(재시도·413 은 경고) 올린 파일은 지운다. 트레이스 폴더는 스풀 옆 `traces/` | 같은 길 |
| Console | 케이스 상세의 시도마다 트레이스가 있으면 '트레이스' 링크 → `/console/runs/:runId/attempts/:attemptId/trace`: 타임라인(스텝·시간·재생 표지·모델 호출·실패) → 스텝을 고르면 그 뒤 화면(조작 대상 자리 표시)·act 턴·화면 트리(접힘) | Studio Trace Viewer 와 같은 정보, Console 스타일 |
| 가림 | 트레이스는 러너의 PII·비밀값 가림을 이미 거쳤다. 스크린샷은 실패 스냅샷과 같은 규칙(화면 그대로) | 기록 경로 하나 |

## 범위 밖

보관 기간·자동 삭제, 트레이스 묶음 내려받기(zip), Studio 에서 control-plane 트레이스 열기, 통과한 시도 비교.

## 티켓

`issues/` — 01 protocol 로 형식 이동 + 러너가 남긴 트레이스를 아티팩트로 신고 → 02 runner-agent `--trace`·Cycle `suite.trace`·업로드 → 03 Console 트레이스 화면·케이스 상세 링크 → 04 검증(verify-console 확장 + 실기 데몬 실패 트레이스).
