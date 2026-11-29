# 녹화 편집: Studio 에서 공유 녹화를 보고·고치고·지우고·되돌리고·그 기기에서 재생

녹화 캐시(recording-cache)는 control-plane 에 공유 저장되고 모든 노드가 재생한다. 지금은 녹화가 어긋나면(화면 문구가 바뀜, 쓸데없는 스텝) 지우고 다시 녹화(모델 호출)하는 길뿐이고, 그나마 키가 해시라 "어느 테스트의 녹화인지" 를 사람이 찾을 수 없다.

## 결정 (2026-11-29, 사용자)

| 항목 | 결정 |
| --- | --- |
| 위치 | **Studio**(기기를 보며 고치고 그 자리에서 재생) |
| 범위 | 보기·지우기·**스텝 편집**(스텝 지우기·대상 기술자·입력 글자·끝 확인 표지 빼기). 고친 녹화는 계약 검사를 통과해야 저장 |
| 이력 | **남긴다**: 고친 시각·이름(자기 신고)·사유, 고치기 전 모습 하나로 되돌리기 |

## 결정 (설계)

| 항목 | 결정 | 까닭 |
| --- | --- | --- |
| 찾기 정보 | `CacheEntry.about?: { testId, engine, app, instruction, callIndex }` — 키를 만든 값 그대로. 러너·Studio 가 쓸 때 싣는다. 옛 항목(about 없음)은 목록에 키로만 | 키(sha256)에서 되찾을 수 없다. 키 규칙은 바꾸지 않는다 |
| 편집 이력 | `CacheEntry.edits?: Array<{ at, by, reason }>`(최근 20개). 노드의 새 녹화(PUT)는 이력이 없는 새 항목 | 무엇이 손으로 고친 녹화인지 재생·목록에서 보인다 |
| 되돌리기 | control-plane 이 키마다 **바로 앞 모습 하나**를 둔다: PUT·DELETE 때 그때의 항목을 앞 모습으로. `GET /cache/:key/previous`, `POST /cache/:key/restore`(앞 모습 ↔ 지금 맞바꿈, 지워졌으면 되살림) | 노드의 재녹화·실패 뒤 지움도 되돌릴 수 있다 |
| 목록 | `GET /cache?app=&q=&limit=` → `{ key, about?, createdAt, recordedBy, actions, gap, edited, updatedAt }` 최근 순. q 는 테스트 이름·지시 부분 일치 | Studio 목록. 본문은 열 때 |
| Studio | 가운데 탭 '녹화': 목록(툴바 앱으로 거르기·검색) → 열기: 시작 앱·스텝 표(툴·대상·글자·요약)·끝 표지·편집 이력. 스텝 지우기·대상 기술자(역할·이름·testId·placeholder…) 고치기·글자 고치기·표지 빼기 → 사유·이름 넣고 저장. 지우기, 앞 모습으로 되돌리기, **이 기기에서 재생**(앱 처음부터 → replayRecording, 결과·어디서 멈췄는지) | 기기를 보며 고치는 것이 Studio 를 고른 이유 |
| 저장 검사 | 작업 프로세스가 parseCacheEntry 로 검사 뒤 PUT. 액션이 0개면 저장하지 않고 지우기를 권한다 | 깨진 녹화가 노드에 퍼지지 않게 |

## 범위 밖

스텝 추가(새 액션 녹화)·순서 바꾸기, 여러 앞 모습(버전 목록), 인증, Console 화면.

## 티켓

`issues/` — 01 protocol `about`·`edits` 계약 + 러너·Studio 저장이 about 을 싣는다 → 02 control-plane 목록·앞 모습·되돌리기(memory·SQLite) → 03 Studio 작업 프로세스·IPC(목록·열기·저장·지우기·되돌리기·이 기기에서 재생) → 04 Studio '녹화' 탭 → 05 verify-studio 검사.
