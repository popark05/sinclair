# 03: 변경 영향 분석을 옮기기

**What to build:** `packages/change-impact`(Android Gradle·Swift), 결과 형식 `ci-1`, `sinclair-agent graph-impact`.

**Acceptance:** QA Factory 로 시험한 커밋에서 Python 과 같은 화면을 같은 단계로 고른다.

**Blocked by:** 01

**Status:** 구현. 공개 저장소 셋에서 Python 과 같음을 확인(2026-12-30). 실제로 탐색한 그래프로 하는 확인이 남았다

스펙: specs/0010-change-impact.md

## 남은 확인

1. QA Factory 가 실제로 탐색해 얻은 Now in Android·Food Truck 의 `graph.json` 으로 `graph-impact` 를 돌려, 그때 남긴 `impact.json` 과 견준다.
2. 큰 저장소(파일 수만 개)에서 걸리는 시간.

## 다음 단계로 둔 것

- Console 에 영향 표시와 판정 올리기.
- 웹 코드 분석.

## Comments

- 2026-12-30: 구현. 견준 변경 180개, 결과 605건에서 다른 것이 없다.
- 2027-01-01: Studio 의 변경 영향 탭. 고른 화면의 테스트만 만들어 돌리는 것까지(스펙 0010 의 'Studio 의 변경 영향 탭'). 지어낸 상점으로만 확인했고, 실제 앱의 저장소와 폰으로는 아직이다.
- 2027-01-01: 다시 확인한 화면의 판정(같음, 바뀜, 문구 바뀜, 막힘, 확인 못 함). 스펙 0010 의 '다시 확인한 화면의 판정'. QA Factory 와 지어낸 앱으로 견줬고, 실제 폰에서는 아직이다: 같은 빌드를 돌려 모두 같음으로 나오는지부터 본다.
