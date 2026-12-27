# 16: 스크롤되지 않는 목록의 첫·마지막 줄에서도 이름 없는 컨트롤 찾기

**What to build:** `unnamedControls`(`packages/agent/src/ui-audit.ts`)가 목록의 첫·마지막 가지를 늘 빼지 않게 한다.

**Blocked by:** 없음

**Status:** ready-for-agent

## 본 것 (2026-12-27)

`samples/app-kinds` 의 `contacts` 화면은 이름 없는 버튼이 9개인데 3개만 잡는다. 첫·마지막 줄은 화면 가장자리에 걸쳐 글자가 아직 트리에 없을 수 있어 빼는데, 역할이 `list` 이면 스크롤되지 않아도 뺀다. 웹의 `<ul>` 은 모두 `list` 다. 줄이 둘 이하인 목록에서는 하나도 잡지 못한다.

## 할 일

- [ ] 실패하는 테스트 먼저: 화면 안에 모두 들어온 목록의 첫 줄 이름 없는 버튼
- [ ] 가지의 rect 가 목록이나 화면의 가장자리에 실제로 닿을 때만 뺀다. 실기(설정·Kia)에서 새 오탐이 없는지 `bench/tree-apps.ts` 로 본다
