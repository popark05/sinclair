// 탐색할 때 누르지 않을 버튼: 앱마다 기억한다. 다시 돌릴 때 빠뜨리면 누르면 안 되는 것을 누른다.
const key = (app: string): string => `sinclair.explore.avoid.${app}`;
/** 처음 여는 앱에 미리 적어 두는 이름. 예시로만 보이고 비어 있던 칸을 채워진 줄 알고 시작하면 로그아웃·결제를 눌렀다. 사람이 지우면 지운 대로 기억한다 */
export const DEFAULT_AVOID = ['로그아웃', '회원 탈퇴', '탈퇴하기', '결제하기', '구매하기', '주문하기', '삭제', 'Log out', 'Sign out', 'Delete account', 'Pay now', 'Place order'].join('\n');
export const remembered = (app: string): string => { try { return localStorage.getItem(key(app)) ?? DEFAULT_AVOID; } catch { return DEFAULT_AVOID; } };
export const remember = (app: string, text: string): void => { try { localStorage.setItem(key(app), text); } catch { /* 기억하지 못해도 된다 */ } };
export const avoidList = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];
