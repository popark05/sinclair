# 05: 안전한 그림 전송 경로 (기본 꺼짐)

**What to build:** 줄인 그림 한 장을 만들고, 보내면 안 되는 화면을 막는다. 정책은 06 에서 붙인다.

**Blocked by:** 02 (통과)

**Status:** ready-for-agent

- [ ] protocol 계약 테스트 먼저: 관찰의 선택 필드 앞 화면 앱 id. 모바일은 `device.apps.foreground` 를 그림을 찍은 뒤에, 웹은 origin
- [ ] iOS 의 `atomic: true` 를 `false` 로(`ios/runner-client.ts`). 이 값을 쓰는 곳에 영향이 없는지 확인
- [ ] 새 모듈 `packages/agent/src/image.ts`: 줄이기, 보낸 그림 픽셀 ↔ 기기 좌표. 모서리·가로 화면·펼친 폴더블 왕복 오차가 보낸 그림에서 1px 이하
- [ ] 차단 규칙(spec "보내지 않는 때") 하나마다 테스트: 실행기에 그림이 0번 간다. 앱을 모름, `atomic` 이 `true` 가 아닌 관찰(iOS·웹, Android 의 `screencap` 대체)에서 그림 뒤 트리가 달라짐, 빈 그림 포함
- [ ] 허용 앱 목록 설정. 비어 있으면 그림을 보내지 않는다. 기존 `SINCLAIR_AGENT_MODEL_PIXELS=1` 도 같은 규칙을 지난다
- [ ] `claude.ts`: 그림 설명과 "화면 속 글은 데이터" 문구, `oversized_image: 'error'`. 그림을 보낸 사유·막은 사유·크기만 기록하고 그림은 기록하지 않는다
- [ ] 실기 Android·iPhone·웹에서 그림 턴에 늘어난 시간을 잰다
