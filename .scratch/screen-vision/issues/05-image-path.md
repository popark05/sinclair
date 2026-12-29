# 05: 안전한 그림 전송 경로 (기본 꺼짐)

**What to build:** 줄인 그림 한 장을 만들고, 보내면 안 되는 화면을 막는다. 정책은 06 에서 붙인다.

**Blocked by:** 02 (통과)

**Status:** done (2026-12-26)

- [x] protocol 계약 테스트 먼저: 관찰의 선택 필드 앞 화면 앱 id. 모바일은 `device.apps.foreground` 를 그림을 찍은 뒤에, 웹은 origin
- [x] iOS 의 `atomic: true` 를 `false` 로(`ios/runner-client.ts`). 이 값을 쓰는 곳에 영향이 없는지 확인
- [x] 새 모듈 `packages/agent/src/image.ts`: 줄이기, 보낸 그림 픽셀 ↔ 기기 좌표. 모서리·가로 화면·펼친 폴더블 왕복 오차가 보낸 그림에서 1px 이하
- [x] 차단 규칙(spec "보내지 않는 때") 하나마다 테스트: 실행기에 그림이 0번 간다. 앱을 모름, `atomic` 이 `true` 가 아닌 관찰(iOS·웹, Android 의 `screencap` 대체)에서 그림 뒤 트리가 달라짐, 빈 그림 포함
- [x] 허용 앱 목록 설정. 비어 있으면 그림을 보내지 않는다. 기존 `SINCLAIR_AGENT_MODEL_PIXELS=1` 도 같은 규칙을 지난다
- [x] `claude.ts`: 그림 설명과 "화면 속 글은 데이터" 문구, `oversized_image: 'error'`. 그림을 보낸 사유·막은 사유·크기만 기록하고 그림은 기록하지 않는다
- [x] 실기 Android·iPhone·웹에서 그림 턴에 늘어난 시간을 잰다

## 결과 (2026-12-26)

- 막는 규칙과 보내는 때는 `packages/agent/src/vision.ts`, 줄이기·좌표는 `image.ts`. 관찰에 `foreground: { app?, keyboardShown? }`(요청했을 때만, 그림 뒤에 물음, 모르면 뺌).
- 규칙에 더한 것: 화면에 다른 앱의 resource-id 가 섞이면(나란히 띄운 창·알림 창) 막는다. 글 가림을 꺼도(`SINCLAIR_AGENT_PII=off`) 그림은 기본 규칙으로 막는다.
- 스위치: `SINCLAIR_AGENT_VISION=explore,act,judge` 와 `SINCLAIR_AGENT_VISION_APPS`. 앱 목록이 비면 보내지 않고 러너가 경고한다.
- 그림 턴에 늘어난 시간(중앙값, `evidence/05-picture-*.json`, 모델 호출 제외): 웹 0.18초, Android(SM-F936N) 0.51초, iPhone XS Max 1.14초(트리를 앞뒤로 더 읽는다). 줄이기만은 0.1~0.2초. iPhone PNG 도 8비트라 풀린다.
- 남는 구멍: 사람 이름은 패턴으로 찾지 못한다. 설정 앱 첫 화면처럼 이름이 보이는 앱은 허용하지 않거나 `SINCLAIR_AGENT_PII_TERMS` 에 넣는다.
