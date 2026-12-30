// 화면 트리(spec 0004): CDP 접근성 트리(역할·이름·값·상태 — 레이블 연결은 브라우저가 계산)와 DOM 스냅샷(위치·속성)을 backendNodeId 로 합쳐
// SemanticNode 로. 모바일 트리와 같은 모양이라 locate 규칙·에이전트 관찰·녹화 기술자가 그대로 쓴다.
// 장식·구조 노드(generic·문단·레이블 상자)는 접고 자식을 올린다. 글자(StaticText)는 이름 없는 부모 아래에서만 text 노드가 된다 — 이름 있는 노드(버튼·제목·링크)는
// 자기 아래 글자를 text 로 싣는다(Android Button·TextView 의 text 와 같은 뜻이라 getByText 가 플랫폼 사이에서 같게 찾는다).
import type { SemanticNode } from '@sinclair/protocol';

/** CDP Accessibility.AXNode 중 쓰는 것 */
export interface AxNode {
  nodeId: string; ignored?: boolean; role?: { value?: string }; name?: { value?: string }; value?: { value?: unknown };
  properties?: Array<{ name: string; value?: { value?: unknown } }>; childIds?: string[]; parentId?: string; backendDOMNodeId?: number;
}
/** DOMSnapshot.captureSnapshot 의 첫 문서에서 쓰는 것 */
export interface DomDoc {
  nodes: { backendNodeId: number[]; attributes: number[][]; parentIndex?: number[] };
  layout: { nodeIndex: number[]; bounds: number[][] };
  scrollOffsetX?: number; scrollOffsetY?: number;
}

/** ARIA(Chromium) 역할 → protocol 역할. 표에 없는 역할은 이름이 있으면 소문자 그대로, 없으면 접는다 */
const ROLE: Record<string, string> = {
  textbox: 'textbox', searchbox: 'searchbox', combobox: 'combobox', button: 'button', link: 'link', checkbox: 'checkbox', radio: 'radio', switch: 'switch',
  heading: 'heading', image: 'image', img: 'image', list: 'list', listbox: 'list', listitem: 'listitem', tab: 'tab', tablist: 'tablist', slider: 'slider',
  dialog: 'dialog', alertdialog: 'dialog', menuitem: 'menuitem', option: 'option', table: 'table', row: 'row', cell: 'cell', columnheader: 'cell', rowheader: 'cell',
  spinbutton: 'textbox', menuitemcheckbox: 'checkbox', menuitemradio: 'radio', progressbar: 'slider',
};
/** 이름이 있어도 접는 구조 역할(자식만 올린다) */
const TRANSPARENT = new Set(['generic', 'none', 'presentation', 'paragraph', 'LabelText', 'Section', 'main', 'form', 'banner', 'contentinfo', 'navigation', 'region', 'article', 'group', 'DescriptionList', 'DescriptionListTerm', 'DescriptionListDetail', 'Pre', 'Ruby', 'Abbr', 'emphasis', 'strong', 'code', 'time', 'mark', 'superscript', 'subscript', 'Iframe', 'IframePresentational']);
/** 통째로 버리는 것 */
const DROP = new Set(['InlineTextBox', 'ListMarker', 'LineBreak']);
/** 자식 글자를 이름으로 삼는 역할 — 그 아래 StaticText 는 따로 내지 않는다 */
const EDITABLE = new Set(['textbox', 'searchbox', 'combobox']);

/** CDP Page.getLayoutMetrics 에서 쓰는 것(CSS px) */
export interface LayoutMetrics { cssLayoutViewport: { clientWidth: number }; cssVisualViewport: { pageX: number; pageY: number; scale: number } }
/** 스냅샷의 문서 좌표 → 지금 보이는 화면(뷰포트) 좌표: (값 / unit - 시작) × zoom */
export interface SeenArea { x: number; y: number; unit: number; zoom: number }
/** 휴대폰 흉내에서 보이는 자리. 스냅샷은 Chrome 버전에 따라 CSS px 이거나 기기 픽셀(배율을 곱한 값)이라, 문서 상자의 폭으로 어느 쪽인지 안다 */
export function seenArea(doc: DomDoc, m: LayoutMetrics, scale: number): SeenArea {
  const drawn = (doc.layout.bounds[0]?.[2] ?? 0) / (m.cssLayoutViewport.clientWidth || 1);
  return { x: m.cssVisualViewport.pageX, y: m.cssVisualViewport.pageY, zoom: m.cssVisualViewport.scale || 1, unit: Math.abs(drawn - scale) < Math.abs(drawn - 1) ? scale : 1 };
}

export interface BuiltTree { root: SemanticNode; refs: Map<string, number> }

/** viewport: 루트의 rect(모바일 루트 = 화면 크기와 같은 뜻 — 화면 좌표 hit-test 가 루트부터 본다) */
export function buildTree(ax: AxNode[], doc: DomDoc, strings: string[], title: string, viewport?: { width: number; height: number }, seen?: SeenArea): BuiltTree {
  const byId = new Map(ax.map((n) => [n.nodeId, n]));
  const attrs = new Map<number, Record<string, string>>();
  doc.nodes.backendNodeId.forEach((b, i) => {
    const a = doc.nodes.attributes[i] ?? [];
    const o: Record<string, string> = {};
    for (let k = 0; k + 1 < a.length; k += 2) o[strings[a[k]!]!] = strings[a[k + 1]!]!;
    attrs.set(b, o);
  });
  const area = seen ?? { x: doc.scrollOffsetX ?? 0, y: doc.scrollOffsetY ?? 0, unit: 1, zoom: 1 };
  const px = (v: number, from = 0): number => Math.round((v / area.unit - from) * area.zoom);
  const bounds = new Map<number, number[]>();
  doc.layout.nodeIndex.forEach((ni, i) => { const b = doc.nodes.backendNodeId[ni]; if (b !== undefined) bounds.set(b, doc.layout.bounds[i]!); });
  const backendOf = new Map<SemanticNode, number>();
  // DOM 부모(스냅샷 parentIndex)와 접근성 트리에 있는 DOM 노드 — 트리에서 빠진 span 의 글자를 그 span 으로 잇는다
  const parentOf = new Map<number, number>();
  doc.nodes.parentIndex?.forEach((pi, i) => { const c = doc.nodes.backendNodeId[i], p = doc.nodes.backendNodeId[pi]; if (c !== undefined && p !== undefined) parentOf.set(c, p); });
  const inAx = new Set(ax.flatMap((n) => (n.backendDOMNodeId !== undefined && !n.ignored ? [n.backendDOMNodeId] : [])));

  /** 그 노드 아래 보이는 글자(StaticText 이름을 이어 붙인 것) — Android 의 text(TextView·Button 의 글자)와 같은 뜻 */
  const textOf = (n: AxNode): string => (n.childIds ?? []).map((id) => byId.get(id)).filter((c): c is AxNode => !!c).map((c) =>
    c.role?.value === 'StaticText' ? (typeof c.name?.value === 'string' ? c.name.value.trim() : '') : textOf(c)).filter(Boolean).join(' ');
  /** 아래에 역할 표의 노드(버튼·링크·입력 등)가 있는가 */
  const hasControl = (n: AxNode): boolean => (n.childIds ?? []).some((id) => { const c = byId.get(id); return !!c && (ROLE[c.role?.value ?? ''] !== undefined || hasControl(c)); });
  const prop = (n: AxNode, name: string): unknown => n.properties?.find((p) => p.name === name)?.value?.value;
  const visit = (n: AxNode, underNamed: boolean): SemanticNode[] => {
    const kids = (named: boolean): SemanticNode[] => (n.childIds ?? []).flatMap((id) => { const c = byId.get(id); return c ? visit(c, named) : []; });
    if (n.ignored) return kids(underNamed);
    const raw = n.role?.value ?? '';
    const name = typeof n.name?.value === 'string' ? n.name.value.trim() : '';
    if (DROP.has(raw)) return [];
    if (raw === 'StaticText') {
      if (underNamed || !name) return [];
      // 인라인 span 은 접근성 트리에서 통째로 빠지고 글자만 남는다: 글자의 DOM 부모에 data-testid 가 있으면 그 testId·위치로
      const host = n.backendDOMNodeId !== undefined ? parentOf.get(n.backendDOMNodeId) : undefined;
      const hostTestId = host !== undefined && !inAx.has(host) ? attrs.get(host)?.['data-testid'] : undefined;
      if (hostTestId) {
        const t: SemanticNode = { ref: '', role: 'text', text: name, testId: hostTestId, ...rectOfBackend(host!) };
        backendOf.set(t, host!);
        return [t];
      }
      const t: SemanticNode = { ref: '', role: 'text', text: name, ...rectOf(n) };
      if (n.backendDOMNodeId !== undefined) backendOf.set(t, n.backendDOMNodeId);
      return [t];
    }
    const a = n.backendDOMNodeId !== undefined ? attrs.get(n.backendDOMNodeId) ?? {} : {};
    // data-testid 가 있는 구조 노드(div·span)는 테스트가 짚은 것이라 접지 않는다: 컨트롤이 없으면 글자 노드, 있으면 group
    const pinned = a['data-testid'] && raw !== 'RootWebArea' ? (hasControl(n) ? 'group' : 'text') : undefined;
    const role = ROLE[raw] ?? (TRANSPARENT.has(raw) || !name || raw === 'RootWebArea' ? pinned : raw.toLowerCase());
    if (!role) return kids(underNamed);
    const value = n.value?.value;
    const checked = prop(n, 'checked');
    const states: NonNullable<SemanticNode['states']> = {
      ...(prop(n, 'disabled') === true ? { disabled: true } : {}),
      ...(checked === 'true' || checked === true ? { checked: true } : {}),
      ...(prop(n, 'focused') === true ? { focused: true } : {}),
      ...(prop(n, 'selected') === true ? { selected: true } : {}),
      ...((a.type ?? '').toLowerCase() === 'password' ? { secure: true } : {}),
    };
    const node: SemanticNode = {
      ref: '', role,
      ...(name ? { name } : {}),
      ...(EDITABLE.has(role) && typeof value === 'string' && value !== '' ? { value } : {}),
      ...(!EDITABLE.has(role) && !states.secure && (name || role === 'text') ? (() => { const text = textOf(n); return text ? { text } : {}; })() : {}),
      ...(a['data-testid'] ? { testId: a['data-testid'] } : {}),
      ...(a.placeholder ? { placeholder: a.placeholder } : {}),
      ...rectOf(n),
      ...(Object.keys(states).length ? { states } : {}),
    };
    // 이름이 있는 노드(버튼·링크·제목)의 글자는 이름에 이미 있다. 입력 칸의 글자는 값이다
    const children = kids(Boolean(name) || EDITABLE.has(role) || role === 'text');
    if (children.length) node.children = children;
    if (n.backendDOMNodeId !== undefined) backendOf.set(node, n.backendDOMNodeId);
    return [node];
  };
  function rectOf(n: AxNode): Pick<SemanticNode, 'rect'> {
    return n.backendDOMNodeId !== undefined ? rectOfBackend(n.backendDOMNodeId) : {};
  }
  function rectOfBackend(backend: number): Pick<SemanticNode, 'rect'> {
    const b = bounds.get(backend);
    return b ? { rect: { x: px(b[0]!, area.x), y: px(b[1]!, area.y), width: px(b[2]!), height: px(b[3]!) } } : {};
  }

  const top = ax.find((n) => !n.parentId);
  const root: SemanticNode = { ref: '', role: 'root', ...(title ? { name: title } : {}), ...(viewport ? { rect: { x: 0, y: 0, width: viewport.width, height: viewport.height } } : {}), children: top ? visit(top, false) : [] };
  if (!root.children!.length) delete root.children;
  // ref: 문서(DFS) 순서 번호. 웹은 DOM 노드가 관찰 사이에도 살아 있어 ref → backendNodeId 로 바로 다시 찾는다(사라졌으면 not-found)
  const refs = new Map<string, number>();
  let i = 0;
  const number = (n: SemanticNode): void => {
    n.ref = `@w${i++}`;
    const b = backendOf.get(n);
    if (b !== undefined) refs.set(n.ref, b);
    for (const c of n.children ?? []) number(c);
  };
  number(root);
  return { root, refs };
}
