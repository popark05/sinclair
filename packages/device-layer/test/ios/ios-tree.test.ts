// iOS 러너 트리 → SemanticNode(ios-backend 02): XCUIElement 타입을 Android 와 같은 역할 어휘로, 포인트 → 픽셀(배율), secure 값 가림, ref 는 DFS.
import { describe, it, expect } from 'vitest';
import { toSemanticTree, type IosElement } from '../../src/ios/ios-tree.ts';

const el = (type: string, extra: Partial<IosElement> = {}, children: IosElement[] = []): IosElement => ({ type, frame: { x: 0, y: 0, width: 100, height: 50 }, enabled: true, selected: false, children, ...extra });

describe('toSemanticTree', () => {
  it('슬라이더는 사람이 움직일 수 있다고 싣는다', () => {
    expect(toSemanticTree(el('Application', {}, [el('Slider', { label: '음량' })]), 1).children).toMatchObject([{ role: 'slider', name: '음량', adjustable: true }]);
  });

  it('역할 매핑·이름/글자·값·placeholder·testId·상태, 프레임은 배율로 픽셀', () => {
    const app = el('Application', { label: '설정', frame: { x: 0, y: 0, width: 414, height: 896 } }, [
      el('Window', {}, [
        el('StaticText', { label: '로그인', frame: { x: 10, y: 20, width: 100, height: 30 } }),
        el('Button', { label: '다음', identifier: 'next', frame: { x: 10, y: 100.5, width: 120, height: 44 } }),
        el('TextField', { value: 'qa', placeholderValue: '아이디', identifier: 'user' }),
        el('SecureTextField', { value: '••••', placeholderValue: '비밀번호' }),
        el('Switch', { label: '자동 로그인', value: '1' }),
        el('Button', { label: '비활성', enabled: false, selected: true }),
        el('Table', {}, [el('Cell', { label: '항목' })]),
        el('Other'),
      ]),
    ]);
    const root = toSemanticTree(app, 3);
    expect(root).toMatchObject({ ref: '@e0', role: 'root', name: '설정', rect: { x: 0, y: 0, width: 1242, height: 2688 } });
    const kids = root.children![0]!.children!;
    expect(kids[0]).toMatchObject({ role: 'text', text: '로그인', rect: { x: 30, y: 60, width: 300, height: 90 } });
    expect(kids[0]!.name).toBeUndefined();
    expect(kids[1]).toMatchObject({ role: 'button', name: '다음', testId: 'next', rect: { x: 30, y: 302, width: 360, height: 132 } });
    expect(kids[2]).toMatchObject({ role: 'textbox', value: 'qa', placeholder: '아이디', testId: 'user' });
    expect(kids[3]).toMatchObject({ role: 'textbox', placeholder: '비밀번호', states: { secure: true } });
    expect(kids[3]!.value).toBeUndefined(); // secure 값은 싣지 않는다
    expect(kids[4]).toMatchObject({ role: 'switch', name: '자동 로그인', states: { checked: true } });
    expect(kids[5]).toMatchObject({ role: 'button', states: { disabled: true, selected: true } });
    expect(kids[6]).toMatchObject({ role: 'list', children: [{ role: 'button', name: '항목' }] });
    expect(kids[7]).toMatchObject({ role: 'group' });
    // ref 는 DFS 순서
    const refs: string[] = []; const walk = (n: { ref: string; children?: unknown[] }) => { refs.push(n.ref); for (const c of (n.children ?? []) as typeof n[]) walk(c); }; walk(root);
    expect(refs).toEqual(refs.map((_, i) => `@e${i}`));
  });

  it('같은 자리에 똑같이 두 번 나오는 형제는 하나만 싣는다(App Store 의 받기 버튼, 실기 iOS 18); 자리·상태·안의 내용이 하나라도 다르면 둘 다', () => {
    const get = (x: number, extra: Partial<IosElement> = {}, icon = '구름'): IosElement => el('Button', { label: '받기', identifier: 'offer', frame: { x, y: 0, width: 74, height: 62 }, ...extra }, [el('Image', { label: icon })]);
    const kids = (...c: IosElement[]) => toSemanticTree(el('Application', {}, [el('Cell', { label: '앱' }, c)]), 3).children![0]!.children!;
    expect(kids(get(320), get(320))).toHaveLength(1);
    expect(kids(get(320), el('StaticText', { label: '앱' }), get(320))).toHaveLength(2);
    expect(kids(get(320), get(100))).toHaveLength(2);
    expect(kids(get(320), get(320, { enabled: false }))).toHaveLength(2);
    expect(kids(get(320), get(320, {}, '화살표'))).toHaveLength(2);
  });

  it('이름 있는 셀(목록 행)은 button — 탭하는 단위라 Android 의 클릭 가능한 행과 같은 역할; 이름 없는 셀은 group(설정 앱 행이 group 이라 getByRole(button) 에 안 걸렸다, 실기)', () => {
    const t = toSemanticTree(el('Application', {}, [el('Table', {}, [el('Cell', { label: '일반', identifier: 'General' }, [el('StaticText', { label: '일반' })]), el('Cell', {}, [el('StaticText', { label: '머리말' })])])]), 1);
    const [row, plain] = t.children![0]!.children!;
    expect(row).toMatchObject({ role: 'button', name: '일반', testId: 'General', children: [{ role: 'text', text: '일반' }] });
    expect(plain).toMatchObject({ role: 'group' });
    expect(plain!.name).toBeUndefined();
  });

  it('시스템 알림창은 루트의 첫 자식 dialog 로, 글자·버튼만 추려 붙인다(실기 알림 권한 창은 빈 묶음·스크롤 막대가 대부분이다)', () => {
    const alert = el('Alert', { label: '알림을 보내고자 합니다', frame: { x: 72, y: 364, width: 270, height: 178 } }, [
      el('Other', {}, [el('ScrollView', {}, [el('StaticText', { label: '알림을 보내고자 합니다' }), el('Other', { label: '수직 스크롤 막대, 1페이지' })]), el('Button', { label: '허용 안 함' }), el('Button', { label: '허용', frame: { x: 207, y: 498, width: 135, height: 44 } })]),
    ]);
    const root = toSemanticTree(el('Application', {}, [el('Button', { label: '일반' })]), 2, alert);
    expect(root.children).toMatchObject([
      { ref: '@e1', role: 'dialog', testId: 'system-alert', name: '알림을 보내고자 합니다', rect: { x: 144, y: 728, width: 540, height: 356 }, children: [{ role: 'text', text: '알림을 보내고자 합니다' }, { role: 'button', name: '허용 안 함' }, { role: 'button', name: '허용', rect: { x: 414, y: 996 } }] },
      { ref: '@e5', role: 'button', name: '일반' },
    ]);
    expect(root.children![0]!.children).toHaveLength(3);
  });

  it('크기 0 이고 자식도 없는 노드(화면 밖 자리표시)는 뺀다', () => {
    const root = toSemanticTree(el('Application', {}, [el('Other', { frame: { x: 0, y: 0, width: 0, height: 0 } }), el('Button', { label: 'OK' })]), 2);
    expect(root.children!.map((c) => c.role)).toEqual(['button']);
  });
});
