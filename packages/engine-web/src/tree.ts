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

export interface BuiltTree { root: SemanticNode; refs: Map<string, number> }

/** viewport: 루트의 rect(모바일 루트 = 화면 크기와 같은 뜻 — 화면 좌표 hit-test 가 루트부터 본다) */
export function buildTree(ax: AxNode[], doc: DomDoc, strings: string[], title: string, viewport?: { width: number; height: number }): BuiltTree {
  const byId = new Map(ax.map((n) => [n.nodeId, n]));
  const attrs = new Map<number, Record<string, string>>();
  doc.nodes.backendNodeId.forEach((b, i) => {
    const a = doc.nodes.attributes[i] ?? [];
    const o: Record<string, string> = {};
    for (let k = 0; k + 1 < a.length; k += 2) o[strings[a[k]!]!] = strings[a[k + 1]!]!;
    attrs.set(b, o);
  });
  const sx = doc.scrollOffsetX ?? 0, sy = doc.scrollOffsetY ?? 0;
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
    return b ? { rect: { x: Math.round(b[0]! - sx), y: Math.round(b[1]! - sy), width: Math.round(b[2]!), height: Math.round(b[3]!) } } : {};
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
