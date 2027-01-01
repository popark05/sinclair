# evals/

에이전트 설정(CLAUDE.md, 스킬, hooks)이 바뀔 때 회귀를 잡기 위한 실제 작업 모음. 각 eval은 작업 설명과 통과 기준을 가진다. 운영 중 발생한 사고마다 하나씩 추가한다.

형식 예: `evals/0001-add-ipc-channel.json`
```json
{ "task": "...", "pass": ["모든 테스트 통과", "specs/와 일치"] }
```

`screen-vision/reading/` 는 그림에서 글을 읽는 두 방법(이 컴퓨터에서 도는 mirage 와 Claude)을 같은 화면으로 견준다. 지어낸 화면 12장(배치 6개, 영어와 한국어)은 캔버스라 접근성 트리에 글이 없고, 정답은 `screens.ts` 에 있다. `capture.ts` 로 그림을 저장하고, `mirage.py`(비용 없음, 모델 약 22MB 를 내려받음)와 `claude.ts`(비용이 든다, `--dry` 로 먼저 어림)가 읽은 것을 `report.ts` 가 같은 규칙으로 채점한다.
