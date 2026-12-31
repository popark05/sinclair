// iOS 러너 트리 → SemanticNode(ios-backend 02). XCUIElement 타입을 Android 헬퍼와 같은 역할 어휘로 옮겨 러너·에이전트·locator·내보내기가 플랫폼을 가리지 않게 한다.
// 러너는 포인트로 주고, 화면 트리 rect 는 스크린샷과 같은 픽셀(배율)이다. secure 입력칸의 값은 싣지 않는다. ref 는 DFS 순서 @e0, @e1, …
import { SYSTEM_ALERT_TEST_ID, type SemanticNode } from '@sinclair/protocol';

/** 러너가 주는 원소(XCUIElementSnapshot 에서 필요한 것만) */
export interface IosElement {
  /** XCUIElement.ElementType 이름(Button, StaticText, …) */
  type: string;
  identifier?: string;
  label?: string;
  value?: string;
  placeholderValue?: string;
  /** 포인트 */
  frame: { x: number; y: number; width: number; height: number };
  enabled: boolean;
  selected: boolean;
  hasFocus?: boolean;
  children: IosElement[];
}

const ROLE: Record<string, string> = {
  Application: 'root', Window: 'group', Other: 'group', Group: 'group', NavigationBar: 'group', TabBar: 'group', Toolbar: 'group', Alert: 'group', Sheet: 'group', Keyboard: 'group', Cell: 'group', SegmentedControl: 'group',
  Button: 'button', Key: 'button', Link: 'button', MenuItem: 'button', Icon: 'button',
  StaticText: 'text', TextField: 'textbox', SearchField: 'textbox', TextView: 'textbox', SecureTextField: 'textbox',
  Switch: 'switch', Toggle: 'switch', CheckBox: 'checkbox', RadioButton: 'radio', Slider: 'slider', PickerWheel: 'combobox', Picker: 'combobox',
  Image: 'image', Table: 'list', CollectionView: 'list', ScrollView: 'scrollable', WebView: 'webview', Tab: 'tab',
};
/** 이름 대신 글자로 싣는 타입(Android 의 text 와 같은 자리) */
const TEXT_TYPES = new Set(['StaticText']);
const EDITABLE = new Set(['TextField', 'SearchField', 'TextView', 'SecureTextField']);

/** 자리·속성·안의 내용까지 똑같은 원소인가 */
const identical = (a: IosElement, b: IosElement): boolean =>
  a.type === b.type && a.label === b.label && a.identifier === b.identifier && a.value === b.value && a.placeholderValue === b.placeholderValue
  && a.enabled === b.enabled && a.selected === b.selected && !!a.hasFocus === !!b.hasFocus
  && a.frame.x === b.frame.x && a.frame.y === b.frame.y && a.frame.width === b.frame.width && a.frame.height === b.frame.height
  && a.children.length === b.children.length && a.children.every((c, i) => identical(c, b.children[i]!));

const px = (v: number, scale: number): number => Math.round(v * scale);

/** 알림창에서 추릴 역할: 실기 알림 권한 창은 노드 40여 개 중 글자 둘·버튼 둘만 뜻이 있고 나머지는 빈 묶음·스크롤 막대다 */
const ALERT_ROLES = new Set(['text', 'button', 'textbox', 'switch', 'image']);

/** alert: 앱 위에 뜬 시스템 알림창(springboard). 앱 트리에는 없어 러너가 따로 준다 → 루트의 첫 자식 dialog(protocol systemAlertOf) */
export function toSemanticTree(root: IosElement, scale: number, alert?: IosElement): SemanticNode {
  let n = 0;
  const conv = (e: IosElement): SemanticNode | undefined => {
    // XCUITest 는 한 버튼을 형제로 두 번 주기도 한다(App Store 의 받기, 실기 iOS 18). 그대로 두면 locator 도 녹화도 '여럿' 으로 본다
    const children = e.children.filter((c, i) => !e.children.slice(0, i).some((p) => identical(p, c))).map(conv).filter((c): c is SemanticNode => !!c);
    if (e.type !== 'Application' && e.frame.width <= 0 && e.frame.height <= 0 && !children.length) return undefined;
    // 이름 있는 셀(목록 행)은 탭하는 단위 — Android 의 클릭 가능한 행처럼 button. 스냅샷에 탭 가능 여부가 없어 이름으로 가른다
    const role = e.type === 'Cell' && e.label?.trim() ? 'button' : ROLE[e.type] ?? 'view';
    const secure = e.type === 'SecureTextField';
    const label = e.label?.trim() || undefined;
    const states: NonNullable<SemanticNode['states']> = {};
    if (!e.enabled) states.disabled = true;
    if (e.selected) states.selected = true;
    if (e.hasFocus) states.focused = true;
    if (secure) states.secure = true;
    if ((role === 'switch' || role === 'checkbox') && e.value !== undefined) states.checked = e.value === '1' || e.value === 'true';
    const node: SemanticNode = {
      ref: '', role,
      ...(label && !TEXT_TYPES.has(e.type) ? { name: label } : {}),
      ...(label && TEXT_TYPES.has(e.type) ? { text: label } : {}),
      ...(EDITABLE.has(e.type) && !secure && e.value !== undefined && e.value !== e.placeholderValue ? { value: e.value } : {}),
      ...(e.placeholderValue ? { placeholder: e.placeholderValue } : {}),
      ...(e.identifier ? { testId: e.identifier } : {}),
      rect: { x: px(e.frame.x, scale), y: px(e.frame.y, scale), width: px(e.frame.width, scale), height: px(e.frame.height, scale) },
      ...(Object.keys(states).length ? { states } : {}),
      ...(e.type === 'Slider' ? { adjustable: true } : {}), // XCUITest 의 진행 표시는 다른 타입이다
      ...(children.length ? { children } : {}),
    };
    return node;
  };
  const tree = conv(root) ?? { ref: '', role: 'root' };
  const box = alert && conv(alert);
  if (box) {
    const parts: SemanticNode[] = [];
    const pick = (x: SemanticNode): void => { if (ALERT_ROLES.has(x.role)) { const { children: _children, ...own } = x; parts.push(own); } for (const c of x.children ?? []) pick(c); };
    for (const c of box.children ?? []) pick(c);
    tree.children = [{ ref: '', role: 'dialog', testId: SYSTEM_ALERT_TEST_ID, ...(box.name ? { name: box.name } : {}), ...(box.rect ? { rect: box.rect } : {}), children: parts }, ...(tree.children ?? [])];
  }
  const number = (x: SemanticNode): void => { x.ref = `@e${n++}`; for (const c of x.children ?? []) number(c); };
  number(tree);
  return tree;
}
