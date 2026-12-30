// 지어낸 책 읽기 앱: 탭 이름이 화면 제목이고, 담아 두기를 켜고 끌 수 있고, 이름 없는 아이콘 버튼이 있다.
// 그래프는 담아 둔 책이 하나 있을 때 탐색한 기록이다. 앱은 그 뒤 담아 둔 것을 비운 채 뜰 수 있다.
import type { GraphElement, GraphScreen, ScreenGraph, SemanticNode } from '@sinclair/protocol';
import { FakeEngine } from '@sinclair/protocol/testing';

const TABS = ['둘러보기', '서재', '주제'];
/** 실제 기기의 탭: 탭 노드에는 이름이 없고 안에 글자가 따로 있다 */
const tab = (label: string, on: boolean): GraphElement[] => [
  { key: `|tab|${label}`, role: 'tab', does: ['tap'], find: { text: label, exact: true }, ...(on ? { states: { selected: true } } : {}) },
  { key: `|in-tab|${label}`, role: 'text', text: label },
];
const button = (name: string): GraphElement => ({ key: `|button|${name}`, role: 'button', name, does: ['tap'], find: { role: 'button', name, exact: true } });
const words = (text: string): GraphElement => ({ key: `|text|${text}`, role: 'text', text, find: { text, exact: true, ...(TABS.includes(text) ? { nth: 0 } : {}) } });
const inTab = (e: GraphElement): boolean => e.key.startsWith('|in-tab|');
/** 위에서부터 한 줄씩. 탭 안의 글자는 그 탭 자리에 */
const placed = (elements: readonly GraphElement[]): GraphElement[] => { let y = 0; return elements.map((e) => ({ ...e, rect: { x: 0, y: inTab(e) ? y : (y += 100), width: 100, height: 50 } })); };
const icon: GraphElement = { key: '|button|', role: 'button', does: ['tap'], find: { role: 'button', near: { label: '주제', up: 1 } } };
const field: GraphElement = { key: 'q|textbox|', role: 'textbox', testId: 'q', does: ['type'], find: { testId: 'q' } };
const KEEP = { on: button('담기 취소'), off: button('담기') };
/** 책 카드 하나: 담아 둔 책이 있을 때만 서재에 보인다 */
const book = (kept: boolean): GraphElement[] => [button('책 열기'), kept ? KEEP.on : KEEP.off, button('소설 고르기')];
const bar = (on: string): GraphElement[] => TABS.flatMap((t) => tab(t, t === on));
const tabOf = (label: string): GraphElement => tab(label, false)[0]!;

export const READER = 'com.example.reader';
/** 화면의 이름 → 보이는 것 */
export const SCREENS = {
  explore: [words('오늘의 책'), button('검색'), button('설정'), ...book(true), ...bar('둘러보기')],
  shelf: [words('서재'), button('검색'), button('설정'), ...book(true), ...bar('서재')],
  shelfEmpty: [words('서재'), button('검색'), button('설정'), words('담아 둔 책이 없어요'), ...bar('서재')],
  search: [words('최근 검색어'), button('뒤로 가기'), field],
  topics: [words('주제'), icon, button('과학'), button('역사'), ...bar('주제')],
  science: [words('과학'), button('뒤로 가기'), button('책 열기'), KEEP.on],
  novels: [words('소설'), button('뒤로 가기'), button('모두 보기')],
  history: [words('역사'), button('뒤로 가기'), button('고대'), button('중세'), button('근대'), ...bar('주제')],
  people: [words('인물'), button('뒤로 가기'), button('나이 순'), ...bar('둘러보기')],
} satisfies Record<string, GraphElement[]>;

const tap = (e: GraphElement, label = e.name || e.key.split('|').pop() || e.role) => ({ id: `tap:${e.key}`, tool: 'tap' as const, label, element: e.key, ...(e.find ? { find: e.find } : {}) });
const scr = (id: string, title: string, elements: GraphElement[], extra: Partial<GraphScreen> = {}): GraphScreen => {
  const on = elements.filter((e) => e.states?.selected).map((e) => e.key.split('|').pop()!);
  return { id, title, depth: 1, visits: 1, fingerprints: [id], ...(on.length ? { selections: [on] } : {}), elements: placed(elements), actions: [...elements.filter((e) => e.does?.includes('tap')).map((e) => tap(e)), { id: 'back', tool: 'back', label: '뒤로' }], tried: [], ...extra };
};
const did = (from: string, e: GraphElement, arrived: string) => ({ from, action: `tap:${e.key}`, arrived });
/** 과학 화면에서 아래로 밀어야 나오는 것 */
const NOVELS = button('소설 고르기');

export function readerGraph(): ScreenGraph {
  const { explore, shelf, search, topics, science, novels } = SCREENS;
  const scroll = { id: 'scroll:list', tool: 'scroll' as const, label: '스크롤', element: 'list' };
  const history: ScreenGraph['history'] = [
    { launch: true, reset: false, arrived: 's1' }, did('s1', tabOf('서재'), 's2'), did('s2', button('검색'), 's3'), did('s3', button('뒤로 가기'), 's4'),
    { launch: true, reset: false, arrived: 's1' }, did('s1', tabOf('주제'), 's5'), did('s5', icon, 's3'),
    { launch: true, reset: false, arrived: 's1' }, did('s1', tabOf('주제'), 's5'), did('s5', button('과학'), 's6'),
    // 담기를 껐다 켜 보고, 밀어서 나온 것을 눌렀다
    did('s6', KEEP.on, 's6'), did('s6', KEEP.off, 's6'), { from: 's6', action: 'scroll:list', arrived: 's6' }, did('s6', NOVELS, 's7'),
  ];
  const moves = history.flatMap((h) => ('launch' in h || h.from === h.arrived ? [] : [{ from: h.from, to: h.arrived, action: h.action, count: 1 }]));
  return {
    schema: 'sg-1', app: { platform: 'fake', id: READER, name: '책장' }, root: 's1', steps: 10, moves: moves.filter((m, i) => moves.findIndex((x) => x.from === m.from && x.action === m.action) === i), history,
    screens: [
      scr('s1', '오늘의 책', explore), scr('s2', '서재', shelf, { visits: 4, selections: [['서재'], ['담기 취소', '서재']] }), scr('s3', '최근 검색어', search),
      // 검색에서 돌아오는 도중에 기록돼, 검색 화면의 것이 아직 남아 있는 서재
      scr('s4', '서재', [...shelf, ...search.slice(1)]),
      scr('s5', '주제', topics),
      scr('s6', '과학', [...science, { key: 'list', role: 'list', does: ['scroll'] }], { actions: [...science.filter((e) => e.does).map((e) => tap(e)), tap(KEEP.off), scroll, tap(NOVELS), { id: 'back', tool: 'back', label: '뒤로' }] }),
      scr('s7', '소설', novels),
    ],
  };
}

/**
 * 탭은 그 탭에서 마지막에 본 화면을 다시 연다. '인물'(s9)로 가는 이동은 '역사'(s8)에서 둘이 기록됐다: 시대를 모두 고르고 누른 '인물 보기' 와,
 * 둘러보기 탭에 '인물' 을 열어 둔 채 누른 그 탭. 다른 화면에서 그 탭은 '오늘의 책' 으로 갔다
 */
export function tabbedGraph(): ScreenGraph {
  const g = readerGraph();
  const people = button('인물 보기'), first = tabOf('둘러보기');
  const more: ScreenGraph['history'] = [
    did('s2', first, 's1'), { launch: true, reset: false, arrived: 's1' }, did('s1', tabOf('주제'), 's5'), did('s5', first, 's1'), did('s1', tabOf('주제'), 's5'), did('s5', button('역사'), 's8'),
    did('s8', button('고대'), 's8'), did('s8', button('중세'), 's8'), did('s8', button('근대'), 's8'), did('s8', people, 's9'), did('s8', first, 's9'),
  ];
  g.screens.push(scr('s8', '역사', SCREENS.history, { actions: [...SCREENS.history, people].filter((e) => e.does).map((e) => tap(e)) }), scr('s9', '인물', SCREENS.people, { selections: [['둘러보기'], ['주제']] }));
  g.history.push(...more);
  for (const h of more) if (!('launch' in h) && h.from !== h.arrived && !g.moves.some((m) => m.from === h.from && m.action === h.action)) g.moves.push({ from: h.from, to: h.arrived, action: h.action, count: 1 });
  return g;
}

/** 그 화면의 트리. 탭과 글자가 든 버튼은 실제 기기처럼 안에 글자 노드를 따로 둔다 */
export const treeOf = (elements: readonly GraphElement[]): SemanticNode => ({
  ref: '@', role: 'root', children: placed(elements).flatMap((e, i, all): SemanticNode[] => {
    if (inTab(e)) return [];
    const inner = all[i + 1];
    return [{
      ref: `@${i}`, role: e.role, rect: e.rect!, ...(e.name ? { name: e.name } : {}), ...(e.text ? { text: e.text } : {}), ...(e.testId ? { testId: e.testId } : {}), ...(e.states ? { states: e.states } : {}),
      ...(inner && inTab(inner) ? { children: [{ ref: `@${i}.0`, role: 'text', text: inner.text!, rect: inner.rect! }] } : {}),
    }];
  }),
});

type At = keyof Omit<typeof SCREENS, 'shelfEmpty'>;
/** kept: 책을 담아 두었나. scrollable: 과학 화면을 밀면 '소설 고르기' 가 나온다 */
export class ReaderEngine extends FakeEngine {
  private stack: At[] = ['explore'];
  private low = false;
  /** 이 화면의 이 버튼은 기록과 달리 엉뚱한 화면을 연다 */
  astray: ReadonlyArray<readonly [At, string]> = [];
  constructor(public kept: boolean) {
    super({ root: { ref: '@', role: 'root' }, onTap: (n) => this.go(n), onScroll: () => { this.low = this.at === 'science'; return this.tree(); } });
    const { restart } = this.session;
    Object.assign(this.session, { restart: async (t?: string) => { await restart(t); this.stack = ['explore']; this.low = false; this.setRoot(this.tree()); } });
  }
  private get at(): At { return this.stack.at(-1)!; }
  private tree(): SemanticNode {
    const swap = (e: GraphElement): GraphElement => (e === KEEP.on || e.key === KEEP.on.key ? (this.kept ? KEEP.on : KEEP.off) : e);
    const shown = this.at === 'shelf' ? (this.kept ? SCREENS.shelf : SCREENS.shelfEmpty) : this.at === 'science' && this.low ? [words('과학'), button('뒤로 가기'), NOVELS] : SCREENS[this.at];
    const root = treeOf(shown.map(swap));
    if (this.at === 'science') root.children!.push({ ref: '@list', role: 'list' });
    if (this.at === 'history') root.children!.push({ ref: '@people', role: 'button', name: '인물 보기' });
    if (this.at === 'topics') { const [icon] = root.children!.splice(1, 1); root.children![0] = { ref: '@top', role: 'group', children: [root.children![0]!, icon!] }; }
    return root;
  }
  private go(n: SemanticNode): SemanticNode {
    const label = n.name ?? n.text ?? ''; // 탭은 안의 글자를 누른다
    const tabs: Record<string, At> = { 둘러보기: 'explore', 서재: 'shelf', 주제: 'topics' };
    if (this.astray.some(([at, what]) => at === this.at && what === label)) this.stack.push('novels');
    else if (n.ref.endsWith('.0')) this.stack = [tabs[label]!];
    else if (label === '담기' || label === '담기 취소') this.kept = !this.kept;
    else if (label === '검색' || !label) this.stack.push('search');
    else if (label === '뒤로 가기') this.stack.pop();
    else if (label === '과학') { this.stack.push('science'); this.low = false; }
    else if (label === '역사') this.stack.push('history');
    else if (label === '인물 보기') this.stack.push('people');
    else if (label === '소설 고르기' && this.at === 'science') this.stack.push('novels');
    return this.tree();
  }
}
