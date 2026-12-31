// 앱 메뉴의 명령(메인 → 렌더러). 닫힌 집합. 의존 없는 모듈(메인 프로세스가 import — main-imports 테스트).
export const TAB_IDS = ['map', 'impact', 'tests', 'trace', 'recordings'] as const;
export type TabId = (typeof TAB_IDS)[number];
export const TAB_LABEL: Record<TabId, string> = { map: '화면 흐름', impact: '변경 영향', tests: '테스트', trace: '트레이스', recordings: '녹화' };

export type StudioCommand = 'run' | 'stop' | 'save' | 'device-tab' | `tab:${TabId}`;
