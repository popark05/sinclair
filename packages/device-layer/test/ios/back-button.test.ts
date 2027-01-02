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

  // 실기 iPhone 11·iOS 27.2.1 의 설정 > 일반(2027-01-02): 바 바깥에 이름 있는 도구 막대 묶음 둘이 화면 전체 크기로 있다. 보이는 것은 아래쪽 막대뿐이다.
  // 덮인 것으로 보아 열 번 모두 밀기로 넘어갔고, 네 번은 듣지 않았다
  describe('화면 전체 크기의 이름 있는 묶음', () => {
    const toolbar = (type: string, ...children: IosElement[]): IosElement => el(type, FULL, { identifier: 'Toolbar', label: '도구 막대', children });
    const real = (type: string, ...children: IosElement[]): IosElement => app(el('Other', FULL, { children: [
      el('Other', FULL, { children: [el('Other', FULL, { children: [bar(back({ label: '설정' }, [20, 48, 44, 44]), el('StaticText', [190.5, 58.5, 33, 23], { label: '일반' }))] }), toolbar(type)] }),
      toolbar(type, ...children),
    ] }));
    it('덮은 것이 아니다: 러너가 도구 막대로 주든 그냥 묶음으로 주든', () => {
      for (const type of ['Toolbar', 'Other', 'Group']) expect(backButtonPoint(real(type, el('SearchField', [20, 820, 374, 44], { label: '검색' })))).toEqual({ x: 42, y: 70 });
    });
    it('그 안의 버튼이나 글이 그 자리에 있으면 덮은 것이다', () => {
      expect(backButtonPoint(real('Toolbar', el('Button', [8, 50, 80, 40], { label: '취소' })))).toBeUndefined();
      expect(backButtonPoint(real('Toolbar', el('StaticText', [0, 48, 414, 44], { label: '새 메일' })))).toBeUndefined();
    });
    it('화면보다 작은 이름 있는 묶음(위에 뜬 알림 띠), 알림창, 전체 화면 버튼은 그대로 덮은 것이다', () => {
      const under = nav(bar(back()));
      expect(backButtonPoint(app(under, el('Other', [8, 44, 398, 70], { label: '저장했어요' })))).toBeUndefined();
      expect(backButtonPoint(app(under, el('Other', [0, 54, 414, 842], { label: '공유' })))).toBeUndefined();
      expect(backButtonPoint(app(under, el('Alert', FULL, { label: '지울까요?' })))).toBeUndefined();
      expect(backButtonPoint(app(under, el('Button', FULL, { label: '닫기' })))).toBeUndefined();
    });
  });
  it('앱의 알림창이나 동작 시트가 떠 있으면 버튼 자리를 덮지 않아도 누르지 않는다: 그 뒤는 눌리지 않거나 시트가 닫힌다', () => {
    for (const box of [el('Alert', [72, 364, 270, 178], { label: '지울까요?' }), el('Sheet', [8, 600, 398, 260])]) expect(backButtonPoint(app(nav(bar(back())), el('Other', FULL, { children: [box] })))).toBeUndefined();
  });
  it('목록이 바와 다른 묶음에 있어도, 같은 창의 화면 크기 목록이면 바 밑으로 흘러든 것이다. 따로 띄운 화면의 목록은 덮은 것이다', () => {
    const list = el('CollectionView', FULL, { children: [el('Cell', [16, 40, 382, 52], { label: '정보' })] });
    const wrapped = el('Other', FULL, { children: [el('Other', FULL, { children: [bar(back())] })] });
    expect(backButtonPoint(app(el('Other', FULL, { children: [el('Other', FULL, { children: [list] }), wrapped] })))).toEqual({ x: 40, y: 70 });
    expect(backButtonPoint(app(wrapped, el('Other', FULL, { children: [list] })))).toBeUndefined();
  });
});
