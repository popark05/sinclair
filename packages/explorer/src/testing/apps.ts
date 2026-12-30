// 지어낸 앱을 흉내 내는 엔진 둘: 단추 목록으로 적은 작은 앱(ButtonApp)과 예시 상점(shop, screen-graph 의 fixtures/shop-app.json).
import * as fs from 'node:fs';
import type { Observation, ObserveOptions, SemanticNode } from '@sinclair/protocol';
import { FakeEngine } from '@sinclair/protocol/testing/fake-engine';

export const OUT = '<external>';
/** 화면 → 제목, [단추 이름, 갈 곳]. null 은 아무 일 없음, OUT 은 앱 밖 */
export type Buttons = Record<string, [title: string, buttons: Array<[label: string, to: string | null]>]>;

/** QA Factory 의 시험용 가짜 앱(DEMO_APP)과 같은 앱 */
export const DEMO: Buttons = {
  home: ['For you', [['Interests', 'interests'], ['Saved', 'saved'], ['Search', 'search'], ['Settings', 'settings'], ['Open article', 'article']]],
  interests: ['Interests', [['For you', 'home'], ['Saved', 'saved'], ['Topic: Compose', 'topic']]],
  saved: ['Saved', [['For you', 'home'], ['Interests', 'interests']]],
  search: ['Search', [['Recent: Compose', 'topic']]],
  settings: ['Settings', [['Dark theme', null], ['Licenses', 'licenses'], ['Privacy policy', OUT]]],
  licenses: ['Open source licenses', []],
  topic: ['Compose', [['Follow', null], ['Open article', 'article']]],
  article: ['Article', [['Share', OUT], ['Bookmark', null]]],
};

/** 화면이 쌓이고 뒤로 가면 걷히는 앱의 공통 부분. 앱 밖에서는 다른 앱이 앞에 있다 */
export abstract class StackApp extends FakeEngine {
  stack: string[] = [];
  outside = false;
  launches = 0;
  constructor(readonly start: string, readonly appId = 'com.example.app') {
    super({ root: { ref: 'x', role: 'root' }, onTap: (n) => { this.tapped(n); return this.tree(); } });
    Object.assign(this.session, {
      /** 떠 있던 앱은 보던 화면 그대로 앞으로 온다 */
      open: async () => { if (!this.stack.length) return this.launch(false); this.sessionCalls.push('open'); this.outside = false; this.setRoot(this.tree()); },
      restart: async () => this.launch(false), reset: async () => this.launch(true),
      back: async () => { this.sessionCalls.push('back'); if (this.outside) this.outside = false; else this.stack.pop(); this.setRoot(this.tree()); },
    });
  }
  launch(reset: boolean): void { this.launches++; this.sessionCalls.push(reset ? 'reset' : 'restart'); this.stack = [this.start]; this.outside = false; this.setRoot(this.tree()); }
  get at(): string | undefined { return this.outside ? undefined : this.stack.at(-1); }
  abstract tapped(n: SemanticNode): void;
  abstract nodes(screen: string): SemanticNode[];
  tree(): SemanticNode { return { ref: '@', role: 'root', rect: { x: 0, y: 0, width: 360, height: 720 }, children: this.at ? this.nodes(this.at) : [] }; }
  override async observe(o?: ObserveOptions): Promise<Observation> {
    return { ...(await super.observe(o)), ...(o?.foreground ? { foreground: { app: this.at ? this.appId : 'com.example.launcher', keyboardShown: this.keyboardShown } } : {}) };
  }
}

export const text = (ref: string, words: string, y: number, extra: Partial<SemanticNode> = {}): SemanticNode => ({ ref, role: 'text', text: words, rect: { x: 16, y, width: 328, height: 40 }, ...extra });
export const button = (ref: string, words: string, y: number, extra: Partial<SemanticNode> = {}): SemanticNode => ({ ref, role: 'button', text: words, rect: { x: 16, y, width: 328, height: 56 }, ...extra });

export class ButtonApp extends StackApp {
  constructor(readonly app: Buttons = DEMO, start = 'home', readonly ids = true) { super(start); }
  nodes(screen: string): SemanticNode[] {
    const [title, buttons] = this.app[screen]!;
    return [text('title', title, 40), ...buttons.map(([label], i) => button(`b${i}`, label, 120 + i * 72, this.ids ? { testId: `btn_${label}` } : {}))];
  }
  go(to: string | null | undefined): void { if (to === OUT) this.outside = true; else if (to) this.stack.push(to); }
  tapped(n: SemanticNode): void { this.go(this.app[this.at!]?.[1][Number(n.ref.slice(1))]?.[1]); }
}

interface ShopNode {
  role: string; id?: string; text?: string; desc?: string; bounds: [number, number, number, number]; clickable?: boolean; editable?: boolean; selected?: boolean; children?: ShopNode[];
  go?: string; sets?: string; toggles?: string; needs?: string; needs_text?: boolean; ends_first_run?: boolean;
}
interface Shop { package: string; start: { first: string; later: string }; screens: Record<string, { nodes: ShopNode[] }> }
const TOP = new Set(['home', 'saved', 'me']);

/** 예시 상점: QA Factory 의 탐색기로 돈 같은 앱(첫 실행의 관심사 고르기, 탭 셋, 상품 상세 셋, 글자를 넣어야 켜지는 찾기) */
export class ShopApp extends StackApp {
  private readonly app = JSON.parse(fs.readFileSync(new URL('../../../screen-graph/test/fixtures/shop-app.json', import.meta.url), 'utf8')) as Shop;
  private firstRun = true;
  private flags = new Set<string>();
  private typedText = '';
  constructor() { super('home', 'com.example.shop'); }
  override launch(reset: boolean): void {
    if (reset) { this.firstRun = true; this.flags.clear(); }
    this.flags.delete('picked'); this.typedText = '';
    super.launch(reset);
    this.stack = [this.firstRun ? this.app.start.first : this.app.start.later];
    this.setRoot(this.tree());
  }
  private enabled(n: ShopNode): boolean { return !(n.needs && !this.flags.has(n.needs)) && !(n.needs_text && !this.typedText); }
  override tree(): SemanticNode { return { ...super.tree(), rect: { x: 0, y: 0, width: 1080, height: 2340 } }; }
  nodes(screen: string): SemanticNode[] {
    const node = (n: ShopNode, ref: string): SemanticNode => ({
      ref, role: n.role, rect: { x: n.bounds[0], y: n.bounds[1], width: n.bounds[2] - n.bounds[0], height: n.bounds[3] - n.bounds[1] },
      ...(n.id ? { testId: n.id } : {}), ...(n.desc ? { name: n.desc } : {}), ...(n.editable ? (this.typedText ? { value: this.typedText } : {}) : n.text ? { text: n.text } : {}),
      states: { ...(n.selected ? { selected: true } : {}), ...(n.toggles && this.flags.has(n.toggles) ? { checked: true } : {}), ...(this.enabled(n) ? {} : { disabled: true }) },
      ...(n.children ? { children: n.children.map((c, i) => node(c, `${ref}.${i}`)) } : {}),
    });
    return this.app.screens[screen]!.nodes.map((n, i) => node(n, `@${i}`));
  }
  tapped({ ref }: SemanticNode): void {
    const chain: ShopNode[] = [];
    let nodes = this.app.screens[this.at!]!.nodes;
    for (const i of ref.slice(1).split('.')) { const n = nodes[Number(i)]!; chain.unshift(n); nodes = n.children ?? []; }
    const n = chain.find((c) => c.clickable);
    if (!n || !this.enabled(n)) return;
    if (n.sets) this.flags.add(n.sets);
    if (n.toggles && !this.flags.delete(n.toggles)) this.flags.add(n.toggles);
    if (n.ends_first_run) this.firstRun = false;
    if (n.go === '@back') this.stack.pop();
    else if (n.go === '@external') this.outside = true;
    else if (n.go) { if (TOP.has(n.go)) this.stack = [n.go]; else this.stack.push(n.go); if (n.go === 'search') this.typedText = ''; }
  }
  override async perform(...[ref, action, arg]: Parameters<FakeEngine['perform']>): Promise<void> {
    await super.perform(ref, action, arg);
    if (action === 'type') this.typedText += arg ?? '';
    if (action === 'clear') this.typedText = '';
    if (action === 'type' || action === 'clear') { this.keyboardShown = false; this.setRoot(this.tree()); }
  }
}

/** 샘플 웹 상점(samples/web-shop)의 수정판을 engine-web 이 읽는 트리로 흉내 낸 것: 화면은 해시 경로, 장바구니는 다시 띄워도 남는다. 진짜 페이지는 explore-web.browser.test.ts 가 돈다 */
export class WebShopApp extends StackApp {
  cart: Record<string, number> = {};
  constructor() { super('/', 'http://127.0.0.1:4810/fixed/'); }
  override launch(reset: boolean): void { if (reset) this.cart = {}; super.launch(reset); }
  override tree(): SemanticNode { return { ...super.tree(), name: '샘플 상점' }; }
  nodes(at: string): SemanticNode[] {
    const count = Object.values(this.cart).reduce((a, n) => a + n, 0);
    const b = (ref: string, name: string, y: number, testId?: string, extra: Partial<SemanticNode> = {}): SemanticNode => button(ref, name, y, { name, ...(testId ? { testId } : {}), ...extra });
    const h = (t: string): SemanticNode => ({ ref: 'h', role: 'heading', name: t, text: t, rect: { x: 0, y: 0, width: 360, height: 40 } });
    if (at === '/') return [h('상품 목록'), ...['사과', '우유', '식빵'].flatMap((n, i) => [text(`n${i}`, `${n} 1,200원`, 60 + i * 50), b(`add:${n}`, `${n} 담기`, 60 + i * 50)]), b('open', `장바구니 (${count})`, 300, 'open_cart')];
    if (at === '/done') return [h('주문 완료'), text('paid', `결제 금액 ${count * 1200}원`, 60, { testId: 'paid' }), b('home', '처음으로', 120, 'home')];
    const lines = Object.entries(this.cart).flatMap(([n, q], i) => [text(`l${i}`, n, 60 + i * 50, { testId: 'line_name' }), b(`minus:${n}`, `${n} 빼기`, 60 + i * 50, 'minus'), text(`q${i}`, String(q), 60 + i * 50, { testId: 'qty' }), b(`plus:${n}`, `${n} 더하기`, 60 + i * 50, 'plus'), b(`remove:${n}`, `${n} 삭제`, 60 + i * 50)]);
    return [h('장바구니'), text('m', '장바구니는 창을 닫았다 열어도 그대로 남아요', 45), ...(lines.length ? lines : [text('e', '장바구니가 비어 있어요', 60)]),
      { ref: 'coupon', role: 'textbox', name: '쿠폰 코드', placeholder: '쿠폰 코드', testId: 'coupon', rect: { x: 0, y: 300, width: 200, height: 30 } }, b('apply', '쿠폰 적용', 300, 'apply_coupon'), text('sum', `합계 ${count * 1200}원`, 340, { testId: 'total' }),
      b('pay', '결제하기', 400, 'checkout', count ? {} : { states: { disabled: true } }), b('clear', '전체 삭제', 460, 'clear_cart'), b('keep', '계속 쇼핑', 520, 'keep_shopping')];
  }
  tapped({ ref }: SemanticNode): void {
    const [op, name] = ref.split(':') as [string, string | undefined];
    if (op === 'add' || op === 'plus') this.cart[name!] = (this.cart[name!] ?? 0) + 1;
    else if (op === 'minus') this.cart[name!] = Math.max(1, this.cart[name!]! - 1);
    else if (op === 'remove') delete this.cart[name!];
    else if (op === 'clear') this.cart = {};
    else if (op === 'open') this.stack.push('/cart');
    else if (op === 'keep') this.stack.push('/');
    else if (op === 'pay') this.stack.push('/done');
    else if (op === 'home') { this.cart = {}; this.stack.push('/'); }
  }
  override async observe(o?: ObserveOptions): Promise<Observation> {
    const seen = await super.observe(o);
    return { ...seen, location: this.at ? `http://127.0.0.1:4810/fixed/${this.at === '/' && this.stack.length === 1 ? '' : `#${this.at}`}` : 'about:blank', ...(o?.foreground ? { foreground: { ...(this.at ? { app: 'http://127.0.0.1:4810' } : {}), keyboardShown: false } } : {}) };
  }
}
