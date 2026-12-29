// iPhone 의 상태 표시줄·홈 표시 막대 자리(spec 0006). XCUITest 의 앱 트리에는 상태 표시줄이 없어, 화면 크기(포인트)로 안전 영역 위쪽을 안다.
// 표시줄 자체보다 넉넉하다(예: iPhone 17 은 표시줄 54, 안전 영역 62). 앱의 제목 줄은 안전 영역 아래에서 시작하므로 가리지 않는다.
import type { SystemUi } from '@sinclair/protocol';
import type { IosElement } from './ios-tree.ts';

/** 세로 화면 높이(포인트) → 안전 영역 위쪽. 같은 크기를 쓰는 기종 중 큰 값(확대 표시로 크기가 겹치는 기종 포함) */
const TOP: Record<number, number> = { 812: 52, 844: 47, 852: 59, 874: 62, 896: 48, 912: 68, 926: 47, 932: 59, 956: 62 };
/** 홈 버튼이 있는 기종: 표시줄 20, 홈 표시 막대 없음 */
const HOME_BUTTON_MAX = 736;
/** 표에 없는 크기(새 기종·확대 표시): 지금까지 가장 큰 값 */
const TOP_UNKNOWN = 68;
/** 홈 표시 막대가 있는 줄. 배경에 따라 밝기가 바뀌고 가만히 두면 흐려진다. 안전 영역 34 보다 좁게 — 탭 바의 아이콘은 이 위에 있다 */
const HOME_INDICATOR = 21;
const IPAD_MIN_SIDE = 700, IPAD_TOP = 32;
/** 이보다 낮게 보이는 키보드는 접힌 것(외장 키보드의 단축 막대)으로 본다 */
const KEYBOARD_MIN = 100;

/** 앱 트리의 루트(포인트)에서 막대 자리와 키보드. 결과는 화면 트리와 같은 픽셀 */
export function iosSystemUi(root: IosElement, scale: number): SystemUi | undefined {
  const { width, height } = root.frame;
  if (!(width > 0 && height > 0)) return undefined;
  const ipad = Math.min(width, height) >= IPAD_MIN_SIDE, portrait = height >= width;
  // 눕힌 iPhone 에는 상태 표시줄이 없다
  const top = ipad ? IPAD_TOP : !portrait ? 0 : height <= HOME_BUTTON_MAX ? 20 : TOP[Math.round(height)] ?? TOP_UNKNOWN;
  const bottom = !ipad && Math.max(width, height) <= HOME_BUTTON_MAX ? 0 : HOME_INDICATOR;
  let keyboardShown = false;
  const visit = (e: IosElement): void => {
    if (e.type === 'Keyboard' && Math.min(e.frame.y + e.frame.height, height) - Math.max(e.frame.y, 0) >= KEYBOARD_MIN) keyboardShown = true;
    for (const c of e.children) visit(c);
  };
  visit(root);
  const px = (v: number): number => Math.round(v * scale);
  const strip = (y: number, h: number) => (h > 0 ? [{ x: 0, y: px(y), width: px(width), height: px(h) }] : []);
  return { platform: 'ios', screen: { width: px(width), height: px(height) }, bars: [...strip(0, top), ...strip(height - bottom, bottom)], keyboardShown };
}
