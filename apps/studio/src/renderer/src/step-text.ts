// 에이전트의 한 단계를 사람 말로: 'tap @e4' 가 아니라 '‘검색’ 버튼을 눌렀어요'.
// 모델이 쓴 입력 글자는 싣지 않는다(비밀값·개인정보일 수 있다) — 어느 칸인지만.
import type { TurnView } from '../../shared/studio-ipc.ts';

export const ROLE: Readonly<Record<string, string>> = {
  button: '버튼', link: '링크', tab: '탭', textbox: '입력칸', searchbox: '검색칸', checkbox: '체크박스', radio: '선택 항목', switch: '스위치', combobox: '목록 상자', image: '그림', img: '그림', menuitem: '메뉴',
};
const hasFinal = (noun: string): boolean => { const c = noun.charCodeAt(noun.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 > 0; };
/** 받침이 있으면 '을', 없으면 '를' */
export const withObject = (noun: string): string => `${noun}${hasFinal(noun) ? '을' : '를'}`;
/** 받침이 있으면 '이', 없으면 '가' */
export const withSubject = (noun: string): string => `${noun}${hasFinal(noun) ? '이' : '가'}`;
const short = (s: string): string => (s.length > 30 ? `${s.slice(0, 30)}…` : s);

/** 대상: '‘검색’ 버튼', 이름이 없으면 '이름 없는 버튼', 화면을 모르면(옛 기록) '항목' */
function targetOf(t: TurnView, fallback: string): string {
  const role = (t.role && ROLE[t.role]) || fallback;
  return t.label ? `‘${short(t.label)}’ ${role}` : t.role ? `이름 없는 ${role}` : role;
}

/** [한 말, 하지 못한 말] */
function words(t: TurnView): [string, string] {
  const target = targetOf(t, t.tool === 'type' || t.tool === 'clear' || t.tool === 'submit' || t.tool === 'enter_secret' ? '칸' : '항목');
  switch (t.tool) {
    case 'tap': return [`${withObject(target)} 눌렀어요`, `${withObject(target)} 누르지 못했어요`];
    case 'type': return [`${target}에 글자를 넣었어요`, `${target}에 글자를 넣지 못했어요`];
    case 'clear': return [`${withObject(target)} 비웠어요`, `${withObject(target)} 비우지 못했어요`];
    case 'submit': return [`${target}에서 키보드의 확인 키를 눌렀어요`, `${target}에서 키보드의 확인 키를 누르지 못했어요`];
    case 'enter_secret': return [`${target}에 비밀값을 넣었어요`, `${target}에 비밀값을 넣지 못했어요`];
    case 'scroll': return ['화면을 밀어 봤어요', '화면을 밀지 못했어요'];
    case 'scroll_to': return ['항목이 보일 때까지 화면을 밀었어요', '화면을 밀어도 항목을 찾지 못했어요'];
    case 'back': return ['이전 화면으로 돌아갔어요', '이전 화면으로 돌아가지 못했어요'];
    case 'look': return ['화면 그림을 살펴봤어요', '화면 그림을 보지 못했어요'];
    case 'tap_at': return ['그림에서 찾은 자리를 눌렀어요', '그림에서 찾은 자리를 누르지 못했어요'];
    case 'restart_app': return ['앱을 다시 띄웠어요', '앱을 다시 띄우지 못했어요'];
    case 'blocked': return ['더 나아갈 수 없어 멈췄어요', '더 나아갈 수 없어 멈췄어요'];
    case 'done': return ['목표를 이뤘는지 확인했어요', '목표를 아직 이루지 못했어요'];
    default: return [t.tool ? `${t.tool} 동작을 했어요` : '다음 할 일을 고르지 못했어요', t.tool ? `${t.tool} 동작을 하지 못했어요` : '다음 할 일을 고르지 못했어요'];
  }
}

const GUARD = { gone: '누르기 전에 화면에서 사라졌어요', ambiguous: '비슷한 것이 여럿이라 고를 수 없었어요', covered: '다른 것에 가려져 있었어요' } as const;

export function stepText(t: TurnView): string {
  const [did, failed] = words(t);
  if (t.guard) return `${failed}: ${GUARD[t.guard]}`;
  return t.result === 'ok' ? did : failed;
}
