// iOS 의 뒤로 버튼(ios-backend 10): 내비게이션 바의 뒤로 버튼을 화면 트리에서 찾는다.
// 왼쪽 가장자리 밀기는 오류 없이 안 듣는 때가 있다(실기 iPhone 11·iOS 27.2.1: 네 번 중 두 번). 버튼이 있으면 그것을 누르는 편이 확실하다.
import type { IosElement } from './ios-tree.ts';

/** UIKit 이 뒤로 버튼에 다는 식별자. 이름은 앞 화면의 제목이라 쓸 수 없다 */
const BACK_ID = 'BackButton';
const BACK_LABELS = new Set(['뒤로', 'Back']);
/** 이름이 없어도 자리를 차지하는 타입: 이것이 덮으면 누른 것이 그리로 간다 */
const SOLID = new Set(['Button', 'StaticText', 'NavigationBar', 'Sheet', 'Alert', 'Cell', 'TextField', 'SecureTextField', 'SearchField', 'TextView']);

const holds = (e: IosElement, x: number, y: number): boolean => x >= e.frame.x && x < e.frame.x + e.frame.width && y >= e.frame.y && y < e.frame.y + e.frame.height;

/**
 * 누를 자리(포인트). 없거나 확실하지 않으면 undefined(부르는 쪽이 전처럼 민다).
 * 같은 내비게이션 화면의 내용은 바 밑으로 흘러드는 것이라 덮은 것으로 보지 않고, 그 밖의 것(시트·메뉴의 닫는 영역)이 그 자리에 있으면 덮인 것으로 본다
 */
export function backButtonPoint(root: IosElement): { x: number; y: number } | undefined {
  let found: { x: number; y: number; at: IosElement; above: IosElement[] } | undefined;
  const look = (e: IosElement, above: IosElement[]): void => {
    if (e.type === 'Button' && e.enabled && e.frame.width > 0 && e.frame.height > 0 && (e.identifier === BACK_ID || (BACK_LABELS.has(e.label?.trim() ?? '') && above.some((a) => a.type === 'NavigationBar')))) {
      const x = e.frame.x + e.frame.width / 2, y = e.frame.y + e.frame.height / 2;
      if (holds(root, x, y)) found = { x, y, at: e, above }; // 여럿이면 나중 것이 위에 있다
    }
    for (const c of e.children) look(c, [...above, e]);
  };
  look(root, []);
  if (!found) return undefined;
  const { x, y, at, above } = found;
  // 내비게이션 화면: 바를 담은 가장 가까운, 화면만 한 묶음
  const screen = [...above].reverse().find((a) => a.frame.width >= root.frame.width * 0.9 && a.frame.height >= root.frame.height * 0.5);
  const covered = (e: IosElement): boolean => {
    if (e === screen || e === at) return false;
    if (!above.includes(e) && holds(e, x, y) && (SOLID.has(e.type) || !!e.label?.trim())) return true;
    return e.children.some(covered);
  };
  return covered(root) ? undefined : { x, y };
}
