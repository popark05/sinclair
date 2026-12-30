// QA Factory 탐색 기록(graph.json, schema 1) → Sinclair 화면 그래프. 옛 기록을 다시 탐색하지 않고 쓰려는 것이라 읽기만 한다.
// 요소는 플랫폼의 클래스 이름으로 적혀 있어 Sinclair 의 화면 트리와 같은 역할·이름·글자로 옮긴다(Android: 헬퍼 TreeDumper, iOS: ios-tree.ts, 웹: engine-web tree.ts 와 같은 규칙).
import { OUTSIDE_APP, parseScreenGraph, SCREEN_GRAPH_LIMITS, SCREEN_GRAPH_SCHEMA, type GraphAction, type GraphElement, type GraphEvent, type GraphPlatform, type GraphScreen, type ScreenGraph, type ScreenGraphParse } from '@sinclair/protocol';
import { findQuery } from './find.ts';

type Bounds = [number, number, number, number];
interface OldElement { key: string; cls: string; resource_id: string; text: string; desc: string; bounds: Bounds; clickable: boolean; scrollable: boolean; editable: boolean; enabled: boolean; selected: boolean }
interface OldAction { type: string; target: string; label: string; text: string }
interface OldNode { id: string; fingerprint: string; title: string; activity: string; screenshot: string; size: [number, number]; depth: number; visits: number; elements: OldElement[]; actions: OldAction[]; tried: string[]; aliases: string[]; titles: string[]; selections: string[][]; loading: boolean; first_seen: number }

const OLD_OUTSIDE = 'external';
/** 그림에서 읽은 글자(화면 구조에는 없다) */
const FROM_PICTURE = 'mirage.text';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, SCREEN_GRAPH_LIMITS.label) : '');
const num = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => list(v).map(str);

const readElement = (v: unknown): OldElement => {
  const e = isRecord(v) ? v : {};
  const b = list(e.bounds).map(Number);
  return { key: str(e.key), cls: str(e.cls), resource_id: str(e.resource_id), text: str(e.text), desc: str(e.desc), bounds: [b[0] || 0, b[1] || 0, b[2] || 0, b[3] || 0], clickable: e.clickable === true, scrollable: e.scrollable === true, editable: e.editable === true, enabled: e.enabled !== false, selected: e.selected === true };
};
const readAction = (v: unknown): OldAction => { const a = isRecord(v) ? v : {}; return { type: str(a.type), target: str(a.target), label: str(a.label), text: str(a.text) }; };
const oldActionId = (a: OldAction): string => `${a.type}:${a.target}`;
/** 옛 id 는 back 에 `back:` 를 쓴다. 긴 글자가 든 key 는 잘려 겹칠 수 있어도 화면 안에서만 쓰므로 아래에서 다시 센다 */
const actionId = (old: string): string => (old === 'back:' ? 'back' : old.slice(0, SCREEN_GRAPH_LIMITS.label));

function androidRole(e: OldElement): string {
  const simple = e.cls.split('.').pop()!;
  if (e.editable || /EditText|AutoCompleteTextView/.test(simple)) return 'textbox';
  if (simple.includes('CheckBox')) return 'checkbox';
  if (/Switch|ToggleButton/.test(simple)) return 'switch';
  if (simple.includes('RadioButton')) return 'radio';
  if (simple.includes('Button')) return 'button';
  if (simple.includes('ImageView')) return e.clickable ? 'button' : 'image';
  if (simple.includes('TextView')) return e.clickable ? 'button' : 'text';
  if (/RecyclerView|ListView|GridView/.test(simple)) return 'list';
  if (/ScrollView|ViewPager/.test(simple)) return 'scrollable';
  if (simple.includes('WebView')) return 'webview';
  if (/SeekBar|ProgressBar/.test(simple)) return 'slider';
  if (simple.includes('Spinner')) return 'combobox';
  if (simple.includes('TabLayout') || /Tab(View)?$/.test(simple)) return 'tab';
  return e.scrollable ? 'scrollable' : e.clickable ? 'button' : 'view';
}

const IOS_ROLE: Record<string, string> = {
  Button: 'button', Key: 'button', Link: 'button', MenuItem: 'button', Icon: 'button', Cell: 'button', StaticText: 'text', TextField: 'textbox', SearchField: 'textbox', TextView: 'textbox', SecureTextField: 'textbox',
  Switch: 'switch', Toggle: 'switch', CheckBox: 'checkbox', RadioButton: 'radio', Slider: 'slider', PickerWheel: 'combobox', Picker: 'combobox', Image: 'image', Table: 'list', CollectionView: 'list', ScrollView: 'scrollable', WebView: 'webview', Tab: 'tab',
};
const WEB_ROLE: Record<string, string> = {
  a: 'link', link: 'link', button: 'button', summary: 'button', 'input:submit': 'button', 'input:button': 'button', 'input:reset': 'button', 'input:image': 'button', 'input:checkbox': 'checkbox', checkbox: 'checkbox',
  'input:radio': 'radio', radio: 'radio', switch: 'switch', tab: 'tab', menuitem: 'menuitem', option: 'option', select: 'combobox', combobox: 'combobox', img: 'image', heading: 'heading', ProgressBar: 'slider',
};

const CHECKABLE = new Set(['checkbox', 'switch', 'radio']);
const inside = (a: Bounds, b: Bounds): boolean => b[0] <= a[0] && b[1] <= a[1] && a[2] <= b[2] && a[3] <= b[3];

/** 요소 하나를 옮긴다. label 은 이 요소가 빌려 쓴 글자의 주인(안에 그려진 글자) */
function convert(e: OldElement, i: number, all: readonly OldElement[], platform: GraphPlatform): { element: GraphElement; label?: number } {
  const picture = e.cls === FROM_PICTURE;
  const role = picture ? 'text' : platform === 'ios' ? IOS_ROLE[e.cls] ?? 'view'
    : platform === 'web' ? (e.editable ? 'textbox' : WEB_ROLE[e.cls] ?? (e.scrollable ? 'scrollable' : e.clickable ? 'button' : 'text')) : androidRole(e);
  // 옛 기록은 글자 없는 버튼에 안쪽 글자를 적어 둔다. Sinclair 는 버튼과 글자를 따로 보므로, 그 글자가 따로 기록돼 있으면 버튼의 것이 아니다
  const borrowed = (e.clickable || e.selected) && !e.desc && e.text
    ? all.findIndex((o, j) => j !== i && !o.clickable && !o.editable && (o.text === e.text || (!o.text && o.desc === e.text)) && inside(o.bounds, e.bounds)) : -1;
  // 큰 제목이 접힌 내비게이션 막대: 글자가 아니라 막대의 식별자다
  const bar = platform === 'ios' && e.key.startsWith('|NavigationBar|');
  const written = borrowed >= 0 ? '' : e.text;
  const named = platform === 'ios' ? role !== 'text' : platform === 'web' && role !== 'text' && role !== 'textbox';
  const text = role === 'textbox' ? '' : written; // 입력 칸에 담긴 글자는 그 칸의 정체가 아니고 개인정보일 수 있다
  const name = e.desc || (named && !bar ? (role === 'textbox' ? e.text : written) : '');
  const states: NonNullable<GraphElement['states']> = {
    ...(e.selected ? (CHECKABLE.has(role) ? { checked: true } : { selected: true }) : {}), ...(e.enabled ? {} : { disabled: true }),
    ...(e.cls === 'SecureTextField' || (role === 'textbox' && /^[•*●]+$/.test(e.text)) ? { secure: true } : {}),
  };
  const does: NonNullable<GraphElement['does']> = [...(e.clickable ? ['tap' as const] : []), ...(e.editable ? ['type' as const] : []), ...(e.scrollable ? ['scroll' as const] : [])];
  // 웹의 옛 id 는 data-testid 가 아니라 DOM id·name 속성일 수 있다: 이름이나 글자가 있으면 믿지 않는다
  const testId = bar ? e.text : platform === 'web' && (name || text) ? '' : e.resource_id;
  return {
    element: {
      key: e.key, role: bar ? 'group' : role, ...(name ? { name } : {}), ...(text && !bar && (platform !== 'ios' || role === 'text') ? { text } : {}), ...(testId ? { testId } : {}),
      rect: { x: e.bounds[0], y: e.bounds[1], width: Math.max(0, e.bounds[2] - e.bounds[0]), height: Math.max(0, e.bounds[3] - e.bounds[1]) },
      ...(Object.keys(states).length ? { states } : {}), ...(does.length ? { does } : {}),
    },
    ...(borrowed >= 0 ? { label: borrowed } : {}),
  };
}

/** 조작의 대상이 처음 본 화면에 없었을 때(스크롤 뒤에 나타남): key 가 `리소스 id|클래스|글자(#번호)` 다. 몇 개였는지는 알 수 없어 번호가 붙은 것은 찾지 않는다 */
function findFromKey(a: OldAction, platform: GraphPlatform): GraphAction['find'] {
  const [id = '', cls = '', ...rest] = a.target.split('|');
  const text = rest.join('|');
  if (cls === 'text' || /#\d+$/.test(a.target)) return undefined;
  if (id && !/\d/.test(id.split('/').pop()!)) return { testId: id };
  if (text) return platform === 'ios' ? { role: IOS_ROLE[cls] ?? 'button', name: text, exact: true } : { text, exact: true };
  return id ? { testId: id } : undefined;
}

function convertScreen(raw: Record<string, unknown>, extra: OldAction[], platform: GraphPlatform): GraphScreen {
  const n = raw as unknown as OldNode;
  const old = list(raw.elements).map(readElement);
  const converted = old.map((e, i) => convert(e, i, old, platform));
  const elements = converted.map((c) => c.element);
  converted.forEach((c, i) => {
    if (old[i]!.cls === FROM_PICTURE) return;
    const find = findQuery(elements, i, c.label);
    if (find) c.element.find = find;
  });
  const byKey = new Map(elements.map((e) => [e.key, e]));
  const actions = new Map<string, GraphAction>();
  for (const a of [...list(raw.actions).map(readAction), ...extra]) {
    const id = actionId(oldActionId(a));
    if (actions.has(id) || !['tap', 'type', 'scroll', 'back'].includes(a.type)) continue;
    const find = a.type === 'back' ? undefined : byKey.has(a.target) ? byKey.get(a.target)!.find : findFromKey(a, platform);
    actions.set(id, { id, tool: a.type as GraphAction['tool'], label: a.label || a.type, ...(a.type !== 'back' ? { element: a.target } : {}), ...(find ? { find } : {}), ...(a.type === 'type' ? { text: a.text } : {}) });
  }
  const size = list(raw.size).map(num);
  const titles = strings(raw.titles);
  return {
    id: str(n.id), title: str(n.title), ...(titles.length ? { titles } : {}), ...(str(n.activity) ? { location: str(n.activity) } : {}),
    ...(size[0] && size[1] ? { size: { width: size[0], height: size[1] } } : {}), depth: num(n.depth), visits: num(n.visits), ...(str(n.screenshot) ? { screenshot: str(n.screenshot) } : {}),
    fingerprints: [str(n.fingerprint), ...strings(raw.aliases)], ...(list(raw.selections).length ? { selections: list(raw.selections).map(strings) } : {}),
    ...(raw.loading === true ? { loading: true } : {}), firstSeen: num(raw.first_seen),
    elements, actions: [...actions.values()], tried: strings(raw.tried).map(actionId).filter((t) => actions.has(t)),
  };
}

/** 옛 그래프인가 */
export const isQaFactoryGraph = (v: unknown): boolean => isRecord(v) && v.schema === 1 && Array.isArray(v.nodes) && Array.isArray(v.edges);

export function fromQaFactoryGraph(input: unknown): ScreenGraphParse {
  if (!isQaFactoryGraph(input)) return { ok: false, errors: ['QA Factory 그래프(schema 1)가 아님'] };
  const g = input as Record<string, unknown>;
  const app = isRecord(g.app) ? g.app : {};
  const platform: GraphPlatform = app.platform === 'ios' || app.platform === 'web' || app.platform === 'fake' ? app.platform : 'android';
  const own = isRecord(app[platform]) ? app[platform] : {};
  const id = str(own.package) || str(own.bundle_id) || str(own.url) || str(own.start_url);
  const place = (v: unknown): string => (v === OLD_OUTSIDE ? OUTSIDE_APP : str(v));

  // 이동·기록에만 남은 조작도 화면의 조작으로 싣는다(기록의 조작 수에는 상한이 있었다)
  const extra = new Map<string, OldAction[]>();
  const edges = list(g.edges).filter(isRecord), history = list(g.history).filter(isRecord);
  for (const e of [...edges, ...history]) if (e.action !== undefined) extra.set(str(e.source), [...(extra.get(str(e.source)) ?? []), readAction(e.action)]);

  const graph: ScreenGraph = {
    schema: SCREEN_GRAPH_SCHEMA,
    app: { platform, ...(str(app.name) ? { name: str(app.name) } : {}), ...(id ? { id } : {}) },
    root: str(g.root), steps: num(g.steps),
    screens: list(g.nodes).filter(isRecord).filter((n) => n.id !== OLD_OUTSIDE).map((n) => convertScreen(n, extra.get(str(n.id)) ?? [], platform)),
    moves: edges.map((e) => ({ from: place(e.source), to: place(e.target), action: actionId(oldActionId(readAction(e.action))), count: num(e.count) || 1 })),
    history: history.map((h): GraphEvent => (h.launch ? { launch: true, reset: h.reset === true, arrived: place(h.arrived) } : { from: place(h.source), action: actionId(oldActionId(readAction(h.action))), arrived: place(h.arrived) })),
  };
  return parseScreenGraph(graph);
}
