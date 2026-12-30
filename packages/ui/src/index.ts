// Console 과 Studio 가 함께 쓰는 React 컴포넌트. 데이터를 직접 읽지 않고 받아서 그리기만 한다(두 앱이 읽는 곳이 다르다).
export { ScreenGraphView, type ScreenGraphViewProps } from './screen-graph/ScreenGraphView.tsx';
export type { CompareMark, ImpactMark, ResultMark, ScreenMark } from './screen-graph/model.ts';
