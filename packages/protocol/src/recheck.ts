// 다시 확인한 결과(spec 0010): 화면별 테스트 하나를 돌린 뒤, 기록과 견줘 그 화면이 어떻게 됐는가. explorer 의 recheckScreen 이 내고 Studio 가 읽는다.

/** changed: 갔는데 기록과 다르다. reworded: 버튼은 그대로고 문구만 다르다. blocked: 가지 못했다. unsure: 앱에 남은 상태 때문일 수 있어 변경 탓이라고 말할 수 없다. same: 기록과 같다 */
export const SCREEN_VERDICTS = ['changed', 'reworded', 'blocked', 'unsure', 'same'] as const;
export type ScreenVerdict = (typeof SCREEN_VERDICTS)[number];

/** blocked·unsure 의 까닭. label 은 누르려던(gone·disabled·many) 또는 누른(stuck·elsewhere·left) 버튼의 이름 */
export type RecheckWhy =
  | { kind: 'gone' | 'disabled' | 'many' | 'stuck'; label: string }
  | { kind: 'left'; label?: string }
  /** 기록에 있는 다른 화면이 열렸다. label 이 없으면 앱을 켰을 때 */
  | { kind: 'elsewhere'; screen: string; label?: string }
  | { kind: 'crash' | 'loading' }
  /** 시스템 창이 앱을 가렸다 */
  | { kind: 'alert'; text: string };

export interface ScreenRecheck {
  verdict: ScreenVerdict;
  why?: RecheckWhy;
  /** 기록에는 있는데 지금 없는 버튼과 칸, 지금만 있는 것(이름) */
  missing: string[];
  added: string[];
  /** 버튼 밖의 문구. 기록에만 있는 것, 지금만 있는 것 */
  gone: string[];
  fresh: string[];
}
