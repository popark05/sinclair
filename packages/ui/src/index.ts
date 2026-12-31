// Console 과 Studio 가 함께 쓰는 React 컴포넌트. 데이터를 직접 읽지 않고 받아서 그리기만 한다(두 앱이 읽는 곳이 다르다).
export { ScreenGraphView, type ScreenGraphViewProps } from './screen-graph/ScreenGraphView.tsx';
export type { CompareMark, ImpactMark, ResultMark, ScreenMark } from './screen-graph/model.ts';
export { isBigMap, MapMark, ScreenMap, ScreenShot, type FlowStep, type ScreenMapProps } from './screen-graph/ScreenMap.tsx';
export { cameBy, crashNode, firstPath, nodeOfProblem, problemOf } from './screen-graph/map-layout.ts';
export { leftOn, type Left } from './screen-graph/left.ts';
export { saysNothing, shownName, shownNames, type ShownName } from './screen-graph/names.ts';
export { weakSpots, type TestState, type WeakKind, type WeakSpot } from './screen-graph/weak.ts';
export { actionLabel, GUESSED_FROM, movesOf, OUTSIDE_NAME, PROBLEM_TEXT, problemsOn, screenName, untried } from './screen-graph/model.ts';
