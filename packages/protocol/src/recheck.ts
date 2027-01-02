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

/** 화면에 짚어 보일 것 하나. expected 는 기록의 화면에, actual 은 남긴 화면에. pressed 는 눌렀는데 넘어가지 않은 버튼, gone·fresh 는 버튼 밖의 문구 */
export interface RecheckMark {
  on: 'expected' | 'actual';
  kind: 'missing' | 'added' | 'gone' | 'fresh' | 'pressed' | 'disabled' | 'many';
  /** 이름이 없으면 '' */
  label: string;
  role?: string;
  /** 화면에서의 자리. 네 값 모두 화면의 너비를 1 로 본 것이다: 그림의 크기와 상관없고, 트리가 아래 막대를 뺀 높이만 알아도 맞는다. 자리를 모르거나 화면 밖이면 없다 */
  box?: { x: number; y: number; width: number; height: number };
}
/** 가는 길의 화면 하나 */
export interface RecheckStop {
  screen: string;
  /** 다음 화면으로 넘어가려고 누르는 것의 이름 */
  press?: string;
  /** 이 화면을 남긴 스텝(트레이스의 번호). 남긴 그림이 없으면(앱을 켜고 처음 본 화면, 가지 못한 화면) 없다 */
  step?: number;
}
/** 말 대신 화면으로 보이기 위한 것: 가는 길의 화면들과, 마지막으로 본 자리의 두 화면에서 다른 곳 */
export interface RecheckScenes {
  stops: RecheckStop[];
  /** 마지막으로 본 자리(stops 의 번호). 앞은 지나온 화면, 뒤는 가지 못한 화면 */
  at: number;
  /** stops[at] 의 기록과 남긴 화면에서 다른 곳 */
  marks: RecheckMark[];
}
