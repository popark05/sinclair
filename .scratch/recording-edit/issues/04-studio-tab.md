# 04: Studio '녹화' 탭

**What to build:** 목록(툴바 앱·검색)·열기·스텝 표 편집(지우기·대상·글자·표지 빼기)·저장(사유·이름)·지우기·되돌리기·이 기기에서 재생 결과.

**Acceptance:** 컴포넌트 테스트.

**Blocked by:** 03

**Status:** done (2026-11-29)

**결과:** `RecordingsPanel`(가운데 탭 "녹화"): 툴바 앱(웹은 origin)으로 거른 목록·검색 → 열기 → 스텝 표(지우기·대상 고치기·type 글자)·끝 표지 빼기·편집 이력 → 고친 사람(기억)·사유로 저장 → 이 기기에서 재생(툴바 앱 처음부터, 그동안 스냅샷 폴링 멈춤)·앞 모습으로 되돌리기·지우기. 편집 모델 `shared/recording-edit.ts`, `actionSummary` 는 protocol 로(렌더러가 agent 를 번들하지 않게). 테스트 recording-edit 3·recordings-panel 3.
