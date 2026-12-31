// 화면 트리 한 장 → 탐색이 보는 화면(View): 조작할 수 있거나 글자가 있는 요소, 제목, 같은 화면인지 가르는 지문.
// 앱의 내용(목록 항목·가격·시각)이 달라져도 같은 화면으로 보고, 조작할 것이 달라지면 다른 화면으로 본다.
import { createHash } from 'node:crypto';
import { SCREEN_GRAPH_LIMITS, SCROLLABLE_ROLES, systemAlertOf, type GraphElement, type GraphPlatform, type SemanticNode } from '@sinclair/protocol';

type Rect = NonNullable<SemanticNode['rect']>;

export interface SeenElement {
  /** 이 화면 안에서의 정체. 다시 봐도 같다(입력한 글자·숫자는 넣지 않는다) */
  key: string;
  node: SemanticNode;
  role: string;
  /** 사람이 읽는 이름. 버튼에 글자가 없으면 안에 그려진 첫 글자 */
  label: string;
  /** label 을 빌려 온 안쪽 노드 */
  labelNode?: SemanticNode;
  does: NonNullable<GraphElement['does']>;
  selected: boolean;
  disabled: boolean;
}

export interface View {
  root: SemanticNode;
  elements: SeenElement[];
  /** 웹 주소의 경로(항목 번호는 :id). 모바일 엔진은 액티비티를 알려 주지 않아 빈 글 */
  location: string;
  size?: { width: number; height: number };
  title: string;
  /** 조작 대상의 모양들: 같은 화면인지는 이것으로 본다 */
  signature: ReadonlySet<string>;
  fingerprint: string;
  /** 고른 탭·항목 */
  selection: string[];
  loading: boolean;
}

/** 이보다 긴 글자는 화면의 것이 아니라 내용(기사 제목 등)이다 */
const MAX_STABLE_LABEL = 24;
const MAX_TITLE = 40;
const MAX_KEY_LABEL = 200;
const LOADING = ['loading', '로딩', '불러오는'];

const TAPPABLE: ReadonlySet<string> = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'menuitem', 'option']);
const FIELDS: ReadonlySet<string> = new Set(['textbox', 'searchbox']);
/** iOS 의 묶음 이름은 안의 글자를 이어 붙인 것이고 그림 이름은 파일 이름일 때가 많다: 화면에 적힌 글자가 아니다 */
const IOS_WORDLESS: ReadonlySet<string> = new Set(['group', 'image', 'view', 'list', 'scrollable', 'webview']);
/** 이만큼의 한 글자 버튼을 담은 묶음은 화면 키보드다(iOS 트리에는 키보드가 앱과 함께 온다) */
const KEYBOARD_KEYS = 20;

const hasDigit = (s: string): boolean => /\d/.test(s);
/** 화면의 것으로 볼, 다음에 봐도 같을 이름인가 */
const steadyName = (s: string): boolean => s.length > 0 && s.length <= MAX_STABLE_LABEL && !hasDigit(s);
const own = (n: SemanticNode): string => (n.name || n.text || '').trim();
const some = (n: SemanticNode, test: (x: SemanticNode) => boolean): boolean => (n.children ?? []).some((c) => test(c) || some(c, test));
const count = (n: SemanticNode, test: (x: SemanticNode) => boolean): number => (n.children ?? []).reduce((a, c) => a + (test(c) ? 1 : 0) + count(c, test), 0);
const firstLabelled = (n: SemanticNode): SemanticNode | undefined => {
  for (const c of n.children ?? []) { const found = own(c) && !FIELDS.has(c.role) ? c : firstLabelled(c); if (found) return found; }
  return undefined;
};
const contains = (o: Rect, i: Rect): boolean => o.x <= i.x && o.y <= i.y && i.x + i.width <= o.x + o.width && i.y + i.height <= o.y + o.height;
const onScreen = (r: Rect, s: Rect): boolean => r.x < s.x + s.width && r.y < s.y + s.height && r.x + r.width > s.x && r.y + r.height > s.y;

/** 주소·id 의 한 조각이 단어가 아니라 만들어 낸 값("1042", "tsHF6_D5oQ")인가 */
export function looksGenerated(token: string): boolean {
  if (!token) return false;
  if (/^\d+$/.test(token) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) return true;
  if (token.length < 6 || !/^[\w-]+$/.test(token)) return false;
  const digits = (token.match(/\d/g) ?? []).length;
  const mixed = /[a-z]/.test(token) && /[A-Z]/.test(token.slice(1));
  const separated = /[-_]/.test(token);
  // camelCase 는 낱말마다 대문자 하나다. 아무 글자나 섞으면 한두 글자짜리 '낱말' 이 여럿 나온다
  const scraps = (token.replace(/[-_]/g, '').match(/[A-Z]?[a-z]*/g) ?? []).filter((p) => p && p.length <= 2).length;
  return (token.length >= 8 && digits > 0 && /^[0-9a-f]+$/i.test(token)) || (mixed && (digits > 0 || separated || scraps >= 3)) || (digits >= 3 && !separated);
}

/** 주소가 가리키는 화면: 경로에서 항목을 가리키는 조각을 :id 로. 해시 경로(#/cart)는 넣고 질의와 보통 앵커는 뺀다(값이 담길 수 있다) */
export function routeOf(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ''; }
  // '#/' 뿐이면 처음 화면이다: 돌아오는 링크에만 붙는다
  const hash = /^#!?\/./.test(u.hash) ? `/${u.hash.replace('!', '')}` : '';
  const path = (hash ? u.pathname.replace(/\/+$/, '') : u.pathname) + hash;
  return path.split('/').map((s) => (s !== '#' && looksGenerated(s) ? ':id' : s)).join('/').slice(0, SCREEN_GRAPH_LIMITS.label) || '/';
}

/** 요소가 화면의 정체에 드는 방식: id(번호 빼고)·역할·바뀌지 않을 글자 */
export const signatureOf = (e: SeenElement): string => {
  const label = !e.does.includes('type') && steadyName(e.label) ? e.label : '';
  return `${idOf(e.node.testId).replace(/\d+/g, '')}|${e.role}|${label}`;
};
/** 지도에 남은 key 로 만든 같은 것. key 에는 다듬은 id·역할·글자가 들어 있다(글자 속 숫자는 0) */
export const signatureOfKey = (key: string, types: boolean): string => {
  const [id = '', role = '', ...label] = key.replace(/#[1-9]\d*$/, '').split('|');
  const l = label.join('|');
  return `${id.replace(/\d+/g, '')}|${role}|${!types && steadyName(l) ? l : ''}`;
};
export const fingerprintOf = (location: string, signature: ReadonlySet<string>): string => createHash('sha1').update([location, ...[...signature].sort()].join('\n')).digest('hex').slice(0, 12);
const idOf = (testId: string | undefined): string => (testId ?? '').split('-').map((p) => (looksGenerated(p) ? '0' : p)).join('-').replace(/\|/g, '/');

/** key 에서 글자와 번호를 뺀 것: 어떤 종류의 조작 대상인가 */
export const kindOfKey = (key: string): string => key.replace(/#\d+$/, '').replace(/\|[^|]*$/, '').replace(/\d+/g, '');

function doesOf(n: SemanticNode, platform: GraphPlatform): SeenElement['does'] {
  const web = platform === 'web';
  // 웹의 목록(ul)은 스크롤 영역이 아니다. 페이지 스크롤은 아래에서 따로 넣는다
  if (!web && SCROLLABLE_ROLES.has(n.role)) return ['scroll'];
  // 웹의 <select> 는 고르는 창이 트리에 나타나지 않아 누르지 않는다. 글자를 넣는 콤보박스만
  if (n.role === 'combobox') return web ? (some(n, (c) => c.role === 'option') ? [] : ['type']) : platform === 'ios' ? [] : ['tap'];
  if (FIELDS.has(n.role)) return ['type'];
  if (!TAPPABLE.has(n.role)) return [];
  // 안에 버튼이 있는 iOS 의 행과, 탭들을 담은 묶음(TabLayout)은 누를 것이 아니라 안의 것을 누른다
  if ((platform === 'ios' || n.role === 'tab') && some(n, (c) => TAPPABLE.has(c.role))) return [];
  return ['tap'];
}

const isKey = (n: SemanticNode): boolean => n.role === 'button' && [...own(n)].length === 1;
function iosKeyboard(root: SemanticNode): SemanticNode | undefined {
  // 가장 안쪽: 키를 다 담은 자식이 있으면 그쪽으로
  let at: SemanticNode | undefined = count(root, isKey) >= KEYBOARD_KEYS ? root : undefined;
  for (let next = at; next; next = next.children?.find((c) => count(c, isKey) >= KEYBOARD_KEYS)) at = next;
  return at === root ? undefined : at;
}

/** 큰 제목이 접힌 내비게이션 막대: 글자 노드가 없고 막대의 식별자가 제목이다. 시스템 창의 막대는 클래스 이름을 달고 있어 뺀다 */
const isIosTitleBar = (n: SemanticNode, screen: Rect | undefined): boolean => n.role === 'group' && !own(n) && !!n.testId && !!n.rect && !!screen
  && !/^_?[A-Z][A-Za-z0-9_]*(View|Controller|Bar)$/.test(n.testId) && n.rect.x <= screen.x && n.rect.width >= screen.width * 0.95 && n.rect.height <= screen.height * 0.15 && n.rect.y <= screen.y + screen.height * 0.1;

export function elementsOf(root: SemanticNode, platform: GraphPlatform): SeenElement[] {
  const out: Array<Omit<SeenElement, 'key'>> = [];
  const screen = root.rect && root.rect.width > 0 && root.rect.height > 0 ? root.rect : undefined;
  const alert = systemAlertOf(root);
  const keyboard = platform === 'ios' ? iosKeyboard(root) : undefined;
  let title: SemanticNode | undefined;
  const visit = (n: SemanticNode): void => {
    if (n === alert || n === keyboard) return;
    const r = n.rect;
    const drawn = !r || (r.width > 0 && r.height > 0);
    // 모바일은 지금 보이는 것만(iOS 트리에는 화면 밖 행도 있다). 웹은 문서 전체: 조작할 때 엔진이 보이게 옮긴다
    const seen = drawn && (platform === 'web' || !r || !screen || onScreen(r, screen));
    const does = doesOf(n, platform);
    const selected = n.states?.selected === true || n.states?.checked === true;
    const covered = keyboard?.rect && r && !does.includes('scroll') && r.y >= keyboard.rect.y;
    if (seen && !covered) {
      const borrowed = !own(n) && (does.includes('tap') || selected) ? firstLabelled(n) : undefined;
      const label = own(n) || (borrowed ? own(borrowed) : '');
      if (does.length || selected || (label && !(platform === 'ios' && IOS_WORDLESS.has(n.role)) && n.role !== 'combobox')) {
        out.push({ node: n, role: n.role, label, ...(borrowed ? { labelNode: borrowed } : {}), does, selected, disabled: n.states?.disabled === true });
      } else if (platform === 'ios' && !title && isIosTitleBar(n, screen)) title = n;
    }
    if (platform === 'web' && n.role === 'combobox') return; // 선택지는 창을 열어야 보인다
    for (const c of n.children ?? []) visit(c);
  };
  for (const c of root.children ?? []) visit(c);
  if (title && !out.some((e) => !e.does.length && e.label === title!.testId)) out.unshift({ node: title, role: 'group', label: title.testId!, does: [], selected: false, disabled: false });
  // 웹 페이지가 화면보다 길면 페이지를 민다(내리면 더 불러오는 목록)
  if (platform === 'web' && screen && out.some((e) => e.node.rect && e.node.rect.y + e.node.rect.height > screen.y + screen.height)) {
    out.push({ node: { ref: root.ref, role: 'root' }, role: 'root', label: '', does: ['scroll'], selected: false, disabled: false });
  }
  const seenKeys = new Map<string, number>();
  return out.slice(0, SCREEN_GRAPH_LIMITS.elements).map((e) => {
    const written = e.does.includes('type') ? (e.node.name ?? e.node.placeholder ?? '') : e.label;
    // 글자 속 숫자(장바구니 (2))는 볼 때마다 달라진다
    const base = `${idOf(e.node.testId)}|${e.role}|${written.replace(/\d+/g, '0').replace(/[|\s]+/g, ' ').trim().slice(0, MAX_KEY_LABEL)}`;
    const nth = (seenKeys.get(base) ?? 0) + 1;
    seenKeys.set(base, nth);
    return { ...e, key: nth === 1 ? base : `${base}#${nth}` };
  });
}

/** 화면의 짧은 이름: 웹은 제목(heading), 그 밖에는 맨 위의 짧은 글자. 버튼·탭 안의 글자는 그 버튼의 이름이다 */
export function titleOf(elements: readonly SeenElement[], location = '', platform: GraphPlatform = 'android'): string {
  const isControl = (e: SeenElement): boolean => e.selected || e.does.includes('tap');
  const controls = elements.filter(isControl).flatMap((e) => (e.node.rect ? [e.node.rect] : []));
  let words = elements.filter((e) => !e.selected && !e.does.length && e.label && [...e.label].length <= MAX_TITLE && (e.role === 'heading' || e.node.text !== undefined || (platform === 'ios' && e.role === 'group')));
  const free = words.filter((w) => !w.node.rect || !controls.some((c) => contains(c, w.node.rect!)));
  if (free.length) words = free;
  const headings = words.filter((w) => w.role === 'heading');
  if (headings.length) words = headings;
  const at = (e: SeenElement): Rect => e.node.rect ?? { x: 0, y: Number.MAX_SAFE_INTEGER, width: 0, height: 0 };
  const top = words.reduce<SeenElement | undefined>((best, w) => (!best || at(w).y < at(best).y || (at(w).y === at(best).y && at(w).x < at(best).x) ? w : best), undefined);
  return top?.label ?? (location.split('/').filter(Boolean).pop() || 'screen');
}

/** 화면이 아직 불러오는 중이라고 말하는가. Android 의 끝없이 도는 진행 표시는 값 없는 slider 로 온다(값이 있으면 조절 막대·진행률) */
const looksLoading = (root: SemanticNode, elements: readonly SeenElement[], platform: GraphPlatform): boolean =>
  elements.some((e) => LOADING.some((w) => e.label.toLowerCase().includes(w))) || (platform === 'android' && some(root, (n) => n.role === 'slider' && n.value === undefined));

export function viewOf(root: SemanticNode, platform: GraphPlatform, url?: string): View {
  const elements = elementsOf(root, platform);
  const location = platform === 'web' && url ? routeOf(url) : '';
  const signature = new Set(elements.filter((e) => e.does.length || e.selected).map(signatureOf));
  const r = root.rect;
  return {
    root, elements, location, title: titleOf(elements, location, platform), signature,
    ...(r && r.width > 0 && r.height > 0 ? { size: { width: Math.round(r.width), height: Math.round(r.height) } } : {}),
    fingerprint: fingerprintOf(location, signature),
    selection: [...new Set(elements.filter((e) => e.selected).map((e) => e.label))].sort(),
    loading: looksLoading(root, elements, platform),
  };
}

// ---- 두 화면 견주기 ----

const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => [...a].filter((x) => b.has(x)).length;

/** 켜고 끄기 하나는 글자 하나를 바꾸거나(팔로우 → 팔로잉) 행 한둘을 더한다. 이보다 많이 다르면 다른 화면이다 */
const MAX_STATE_DIFFERENCE = 3;

/**
 * 한쪽이 다른 쪽에서 일부를 접은 것인가(웹의 옆 메뉴·펼침, 줄이 늘어난 장바구니): 다른 점이 거의 한쪽에만 있고 절반 이상을 함께 가진다.
 * 한쪽이 다른 쪽에 거의 다 들어 있으면 늘어난 것이 많아도 그렇다. 주소와 제목이 같은 화면끼리만 묻는다
 */
export function folded(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const both = shared(a, b), apart = Math.min(a.size - both, b.size - both);
  return (apart <= 2 && 2 * both >= a.size + b.size - both) || (apart <= 1 && both >= 3);
}

/** id 로만 본 뼈대: 담은 상품이 다른 장바구니처럼 줄의 글자만 다른 화면. id 가 셋은 되어야 가른다 */
const skeleton = (s: ReadonlySet<string>): Set<string> => new Set([...s].filter((x) => !x.startsWith('|')).map((x) => x.replace(/\|[^|]*$/, '')));
/** 주소와 제목이 같은 두 웹 화면이 한 화면의 다른 모습인가 */
export function samePage(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const x = skeleton(a), y = skeleton(b);
  return folded(a, b) || (Math.min(x.size, y.size) >= 3 && folded(x, y));
}

/** 조작한 바로 그 화면에서만 묻는다: after 는 다른 화면이 아니라 before 의 다른 상태인가 */
export function sameScreenOtherState(before: Pick<View, 'signature' | 'title'>, after: Pick<View, 'signature' | 'title'>, resizes = false): boolean {
  const both = shared(before.signature, after.signature);
  if (before.title !== after.title || both === 0) return false;
  return before.signature.size + after.signature.size - 2 * both <= MAX_STATE_DIFFERENCE || (resizes && samePage(before.signature, after.signature));
}

/**
 * 고르기 단추(라디오)로 고른 것만 달라졌는가: 적힌 글자는 모두 그대로고 켜진 것이 다르다. Compose 의 고른 행은 누를 수 없어 역할까지 바뀌므로, 하나를 고르면 조작 대상 넷이 달라진 것으로 보인다.
 * 고른 탭이 다르면 아니다(내용이 아직 넘어오지 않은 것일 수 있다)
 */
export function repicked(before: View, after: View): boolean {
  if (before.title !== after.title || tabOf(before) !== tabOf(after) || before.selection.join('\n') === after.selection.join('\n')) return false;
  const words = (v: View): string => [...new Set(v.elements.filter((e) => e.label && !e.does.includes('type')).map((e) => e.label))].sort().join('\n');
  return words(before) === words(after);
}

/** before 에 있던 요소가 모두 남고 더 늘었는가 */
export const grew = (before: Pick<View, 'elements'>, after: Pick<View, 'elements'>): boolean => {
  if (after.elements.length <= before.elements.length) return false;
  const now = new Set(after.elements.map((e) => e.key));
  return before.elements.every((e) => now.has(e.key));
};

/** 고른 탭. 켜 둔 체크박스(북마크)는 내용이다 */
export const tabOf = (v: Pick<View, 'elements'>): string => [...new Set(v.elements.filter((e) => e.selected && !e.node.states?.checked).map((e) => e.label))].sort().join('\n');

/** 고른 탭만 바뀌고 떠난 화면의 내용은 모두 그대로인가: 탭 막대는 화면 밖에 있어 내용보다 먼저 바뀐다 */
export const onlyTabMoved = (before: Pick<View, 'elements'>, after: Pick<View, 'elements'>): boolean => {
  if (tabOf(before) === tabOf(after)) return false;
  const tabs = new Set([...tabOf(before).split('\n'), ...tabOf(after).split('\n')]), now = new Set(after.elements.map((e) => e.key));
  return before.elements.every((e) => tabs.has(e.label) || now.has(e.key));
};

/**
 * 누른 것이 이름이 고정된 버튼이고, 열린 화면의 제목이 그 이름인가(주제 'Compose' 나 'Compose is followed' → Compose 화면). 이런 화면은 생김새가 같아도 이름마다 다른 화면이다.
 * 번호가 든 id 나 가격처럼 숫자를 담은 카드는 목록의 내용(상품)이라 아니다: 화면 하나가 모두를 대신한다
 */
export const opensByName = (pressed: SeenElement, title: string): boolean => {
  if (!steadyName(title) || hasDigit(pressed.label) || hasDigit(idOf(pressed.node.testId)) || some(pressed.node, (n) => hasDigit(own(n)))) return false;
  const at = pressed.label.toLowerCase().indexOf(title.toLowerCase());
  const inWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  return at >= 0 && !inWord(pressed.label[at - 1]) && !inWord(pressed.label[at + title.length]);
};

/** 떠난 화면의 제목이 아직 있거나, 새 화면의 제목이 둘인가: 두 화면이 겹쳐 있을 수 있다. 아니면 버튼이 많이 같아도(늘 있는 탭·검색) 다 넘어온 것이다 */
export const leavesTitle = (before: Pick<View, 'title'>, after: Pick<View, 'elements' | 'title'>): boolean =>
  after.elements.some((e) => e.label === before.title) || after.elements.filter((e) => !e.does.length && !e.selected && e.label === after.title).length > 1;

/** before 의 조작 대상 가운데 after 에도 있는 몫 */
export const leftOf = (before: ReadonlySet<string>, after: ReadonlySet<string>): number => (before.size ? shared(before, after) / before.size : 0);

export function likeness(a: ReadonlySet<string>, b: ReadonlySet<string>): { labels: number; shape: number } {
  const both = shared(a, b), all = a.size + b.size - both;
  const kinds = (s: ReadonlySet<string>): Map<string, number> => { const m = new Map<string, number>(); for (const x of s) { const k = x.replace(/\|[^|]*$/, ''); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const x = kinds(a), y = kinds(b);
  let min = 0, max = 0;
  for (const k of new Set([...x.keys(), ...y.keys()])) { min += Math.min(x.get(k) ?? 0, y.get(k) ?? 0); max += Math.max(x.get(k) ?? 0, y.get(k) ?? 0); }
  return { labels: all ? both / all : 0, shape: max ? min / max : 0 };
}
