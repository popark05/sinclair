// 앱 메뉴의 명령(메인 → 렌더러). 닫힌 집합. 의존 없는 모듈(메인 프로세스가 import — main-imports 테스트).
export const TAB_IDS = ['session', 'tests', 'trace', 'recordings', 'explore', 'graph'] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_LABEL: Record<TabId, string> = { session: '세션', tests: '테스트', trace: '트레이스', recordings: '녹화', explore: '탐색', graph: '그래프' };

export type StudioCommand = 'run' | 'stop' | 'save' | 'device-tab' | `tab:${TabId}`;
