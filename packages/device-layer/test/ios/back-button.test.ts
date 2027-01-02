// iOS 화면 트리에서 누를 뒤로 버튼 찾기(ios-backend 10): 내비게이션 바의 BackButton. 다른 것에 덮였거나 화면 밖이면 찾지 않은 것으로 한다
import { describe, it, expect } from 'vitest';
import { backButtonPoint } from '../../src/ios/back-button.ts';
import type { IosElement } from '../../src/ios/ios-tree.ts';

type Box = [x: number, y: number, width: number, height: number];
const el = (type: string, [x, y, width, height]: Box, more: Partial<IosElement> = {}): IosElement => ({ type, frame: { x, y, width, height }, enabled: true, selected: false, children: [], ...more });
const FULL: Box = [0, 0, 414, 896];
const back = (more: Partial<IosElement> = {}, box: Box = [0, 48, 80, 44]): IosElement => el('Button', box, { identifier: 'BackButton', label: '설정', ...more });
const bar = (...children: IosElement[]): IosElement => el('NavigationBar', [0, 48, 414, 44], { identifier: '일반', children });
/** 내비게이션 화면 하나: 목록과 그 위의 바가 형제다 */
const nav = (bar: IosElement, rows: IosElement[] = []): IosElement => el('Other', FULL, { children: [el('Table', FULL, { children: rows }), bar] });
const app = (...children: IosElement[]): IosElement => el('Application', FULL, { label: '앱', children: [el('Window', FULL, { children })] });

describe('backButtonPoint', () => {
  it('내비게이션 바의 BackButton 가운데(포인트)', () => {
    expect(backButtonPoint(app(nav(bar(back()))))).toEqual({ x: 40, y: 70 });
  });
  it('식별자가 없어도 내비게이션 바 안의 "뒤로"·"Back" 은 뒤로 버튼이다. 바 밖의 같은 이름은 아니다', () => {
    for (const label of ['뒤로', 'Back']) expect(backButtonPoint(app(nav(bar(el('Button', [0, 48, 44, 44], { label })))))).toEqual({ x: 22, y: 70 });
    expect(backButtonPoint(app(el('Button', [0, 300, 44, 44], { label: '뒤로' })))).toBeUndefined();
  });
  it('없거나, 꺼졌거나, 화면 밖이거나, 크기가 없으면 없음', () => {
    expect(backButtonPoint(app(nav(bar(el('Button', [350, 48, 44, 44], { label: '편집' })))))).toBeUndefined();
    expect(backButtonPoint(app(nav(bar(back({ enabled: false })))))).toBeUndefined();
    expect(backButtonPoint(app(nav(bar(back({}, [-124, 48, 80, 44])))))).toBeUndefined();
    expect(backButtonPoint(app(nav(bar(back({}, [0, 48, 0, 0])))))).toBeUndefined();
  });
  it('같은 화면의 목록이 바 밑으로 흘러들어도 덮인 것이 아니다', () => {
    expect(backButtonPoint(app(nav(bar(back()), [el('Cell', [0, 40, 414, 52], { label: '정보' })])))).toEqual({ x: 40, y: 70 });
  });
  it('위에 뜬 시트나 메뉴의 닫는 영역이 그 자리를 덮으면 누르지 않는다. 시트의 취소를 누를 수 있다', () => {
    const under = nav(bar(back()));
    expect(backButtonPoint(app(under, el('Other', [0, 54, 414, 842], { children: [el('NavigationBar', [0, 54, 414, 56], { children: [el('Button', [8, 60, 60, 40], { label: '취소' })] })] })))).toBeUndefined();
    expect(backButtonPoint(app(under, el('Button', FULL, { identifier: 'PopoverDismissRegion', label: '팝업 닫기' })))).toBeUndefined();
    // 이름 없는 전체 화면 묶음은 덮은 것으로 보지 않는다(iOS 는 투명한 묶음을 흔히 둔다)
    expect(backButtonPoint(app(under, el('Other', FULL)))).toEqual({ x: 40, y: 70 });
  });
});
