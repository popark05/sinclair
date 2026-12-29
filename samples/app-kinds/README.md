# 앱 종류별 샘플

spec 0005 의 앱 종류를 직접 만든 화면으로 잰다(screen-vision 티켓 15). 웹 페이지이고 뷰포트는 휴대폰 크기(412×800)다.

| 종류 | 화면 | 무엇이 어려운가 |
| --- | --- | --- |
| A 이름이 잘 붙음 | settings · profile | 없음(대조) |
| B 이름 없는 아이콘 | mail · player · contacts · editor · camera | 버튼은 트리에 있지만 이름이 없다 |
| D 대상이 트리에 없음 | keypad · chart · map · seats(캔버스), floor(숨긴 SVG), rowicon(줄 끝 배경 그림) | 화면에만 보인다. `map` 의 공항 충전소는 끌어야 보인다(`needsDrag`) |

C(웹)는 `samples/web-shop` 이 맡는다. 과제는 `pages.ts` 에 있고, 채점은 화면의 '누른 기록'(`data-testid="log"`)이 정답 하나뿐인지로 한다. 잘못 눌러도 기록에 남는다.

```bash
node --experimental-transform-types samples/app-kinds/scripts/serve.ts [--port 4811] [--host 0.0.0.0]
node --experimental-transform-types samples/app-kinds/scripts/check.ts     # 모델 없이 샘플 자체 확인, evidence/check.json
```
