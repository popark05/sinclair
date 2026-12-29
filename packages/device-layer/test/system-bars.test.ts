// 상태 표시줄·내비게이션 막대의 자리(spec 0006). Android 의 줄 모양은 AOSP 소스의 dump() 형식대로 지은 것이다 — 실기 출력으로 다시 확인해야 한다.
import { describe, it, expect } from 'vitest';
import { DISPLAYS_COMMAND, parseDisplays, parseWindows, readSystemBars, WINDOWS_COMMAND } from '../src/android/system-bars.ts';
import { iosSystemUi } from '../src/ios/system-bars.ts';
import type { IosElement } from '../src/ios/ios-tree.ts';

const STATUS = { x: 0, y: 0, width: 1080, height: 84 }, NAV = { x: 0, y: 2274, width: 1080, height: 66 };
const ANDROID_14 = `  Display: mDisplayId=0 (organized)
    init=1080x2340 420dpi mMinSizeOfResizeableTaskDp=220 cur=1080x2340 app=1080x2256 rng=1080x1017-2277x2214
      InsetsSource id=27 type=statusBars frame=[0,0][1080,84] visible=true flags= sideHint=TOP boundingRects=null
      InsetsSource id=3 type=ime frame=[0,1500][1080,2340] visible=false flags= sideHint=NONE boundingRects=null
      InsetsSource id=88 type=navigationBars frame=[0,2274][1080,2340] visible=true flags= sideHint=BOTTOM boundingRects=null
      InsetsSource id=27 type=statusBars frame=[0,0][1080,84] visible=false flags= sideHint=TOP boundingRects=null
  Display: mDisplayId=2
    init=720x1280 320dpi cur=720x1280 app=720x1280
      InsetsSource id=99 type=statusBars frame=[0,0][720,40] visible=true flags=`;
const ANDROID_12 = `  Display: mDisplayId=0
    init=1440x3088 560dpi base=1080x2316 420dpi cur=1080x2316 app=1080x2181 rng=1080x945-2316x2181
      InsetsSource type=ITYPE_STATUS_BAR frame=[0,0][1080,84] visible=true
      InsetsSource type=ITYPE_NAVIGATION_BAR frame=[0,2181][1080,2316] visible=true
      InsetsSource type=ITYPE_TOP_GESTURES frame=[0,0][1080,120] visible=true`;
const WINDOWS = (visible: string) => `  Window #5 Window{68bbe0e u0 NavigationBar0}:
    mDisplayId=0 rootTaskId=1
    mAttrs={(0,0)(fillx168) ty=NAVIGATION_BAR fmt=TRANSLUCENT
    mViewVisibility=0x0 mHaveFrame=true mObscured=false
    mFrame=[0,2872][1440,3040] last=[0,2872][1440,3040]
    isVisible=true
  Window #8 Window{a08a747 u0 StatusBar}:
    mDisplayId=0 rootTaskId=1
    mAttrs={(0,0)(fillx150) ty=STATUS_BAR fmt=TRANSLUCENT
    mViewVisibility=0x0 mHaveFrame=true mObscured=false
    mFrame=[0,0][1440,150] last=[0,0][1440,150]
    isVisible=${visible}
  Window #9 Window{1 u0 com.example/.Main}:
    mDisplayId=0
    mAttrs={(0,0)(fillxfill) ty=BASE_APPLICATION
    mFrame=[0,0][1440,3040]`;

describe('Android 막대', () => {
  it('Android 14 형식: 기본 디스플레이의 첫 상태만 쓰고, 키보드·다른 디스플레이는 섞지 않는다', () => {
    expect(parseDisplays(ANDROID_14)).toEqual({ screen: { width: 1080, height: 2340 }, bars: [STATUS, NAV] });
  });
  it('Android 11~13 형식: 해상도를 낮춘 화면은 지금 크기(cur)로', () => {
    expect(parseDisplays(ANDROID_12)).toEqual({ screen: { width: 1080, height: 2316 }, bars: [STATUS, { x: 0, y: 2181, width: 1080, height: 135 }] });
  });
  it('앱이 상태 표시줄을 숨겼으면 덮지 않는다', () => {
    expect(parseDisplays(ANDROID_14.replace('visible=true', 'visible=false')).bars).toEqual([NAV]);
  });
  it('InsetsSource 가 없으면 창 목록에서 읽고, 거기에도 없으면 모른다(덮지 않은 채 넘기지 않는다)', async () => {
    const bars = [{ x: 0, y: 2872, width: 1440, height: 168 }, { x: 0, y: 0, width: 1440, height: 150 }];
    expect(parseWindows(WINDOWS('true'))).toEqual(bars);
    expect(parseWindows(WINDOWS('false'))).toEqual([bars[0]]);
    const phone = (windows: string) => async (c: string) => (c === DISPLAYS_COMMAND ? '    init=1440x3040 cur=1440x3040 app=1440x2872\n' : c === WINDOWS_COMMAND ? windows : '');
    expect(await readSystemBars(phone(WINDOWS('true')))).toEqual({ screen: { width: 1440, height: 3040 }, bars });
    expect(await readSystemBars(phone('sh: dumpsys: not found'))).toBeUndefined();
    expect(await readSystemBars(async () => '')).toBeUndefined();
  });
});

describe('iPhone 막대', () => {
  const app = (width: number, height: number, children: IosElement[] = []): IosElement => ({ type: 'Application', frame: { x: 0, y: 0, width, height }, enabled: true, selected: false, children });
  const keyboard = (y: number, height: number): IosElement => ({ type: 'Other', frame: { x: 0, y: 0, width: 390, height: 844 }, enabled: true, selected: false, children: [{ type: 'Keyboard', frame: { x: 0, y, width: 390, height }, enabled: true, selected: false, children: [] }] });
  it('화면 크기로 위쪽과 홈 표시 막대를 픽셀로 준다', () => {
    expect(iosSystemUi(app(402, 874), 3)).toEqual({ platform: 'ios', screen: { width: 1206, height: 2622 }, keyboardShown: false, bars: [{ x: 0, y: 0, width: 1206, height: 186 }, { x: 0, y: 2559, width: 1206, height: 63 }] });
  });
  it('홈 버튼 기종은 막대가 없고, 눕히면 상태 표시줄이 없고, 모르는 크기는 넉넉히 덮는다', () => {
    expect(iosSystemUi(app(375, 667), 2)!.bars).toEqual([{ x: 0, y: 0, width: 750, height: 40 }]);
    expect(iosSystemUi(app(874, 402), 3)!.bars).toEqual([{ x: 0, y: 1143, width: 2622, height: 63 }]);
    expect(iosSystemUi(app(410, 1000), 3)!.bars[0]).toMatchObject({ height: 204 });
    expect(iosSystemUi(app(0, 0), 3)).toBeUndefined();
  });
  it('키보드가 보일 때만 떠 있다고 한다(화면 밖·단축 막대는 아님)', () => {
    expect(iosSystemUi(app(390, 844, [keyboard(553, 291)]), 3)!.keyboardShown).toBe(true);
    expect(iosSystemUi(app(390, 844, [keyboard(844, 291)]), 3)!.keyboardShown).toBe(false);
    expect(iosSystemUi(app(390, 844, [keyboard(790, 54)]), 3)!.keyboardShown).toBe(false);
  });
});
