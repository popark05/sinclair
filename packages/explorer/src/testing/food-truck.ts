// Apple 의 공개 예제 앱 Food Truck 을 실제 iPhone 에서 탐색한 기록(2026-12-31, 조작 191번)의 모양을 흉내 낸 앱.
// 도넛 편집은 재료를 고르는 버튼이 셋이고, 버튼의 이름에 지금 고른 값이 붙는다('Topping, Sprinkles'). 누르면 고르는 메뉴가 화면을 덮고, 고르면 편집 화면으로 돌아온다.
// 메뉴는 고른 것이 보이게 밀려서 열린다: 토핑 25개 가운데 11개만 보이고, 무엇을 골라 두었는지에 따라 보이는 것이 다르다.
import type { SemanticNode } from '@sinclair/protocol';
import { StackApp } from './apps.ts';

const FLAVORS = ['Blueberry', 'Chocolate', 'Sour Apple', 'Spicy Sauce', 'Strawberry', 'Sugar', 'Lemon'];
export const CHOICES = {
  Dough: ['Blueberry Dough', 'Chocolate Dough', 'Sour Candy', 'Strawberry Dough', 'Plain', 'Powdered Dough', 'Lemonade'],
  Glaze: ['None', 'Blueberry Spread', 'Chocolate Glaze', 'Sour Candy Glaze', 'Spicy Spread', 'Strawberry Glaze', 'Lemon Spread', 'Rainbow Glaze'],
  Topping: ['None', 'Sprinkles', 'Powdered Sugar', 'Star Sprinkles', ...['Lattice', 'Lines', 'Drizzle'].flatMap((kind) => FLAVORS.map((f) => `${f} ${kind}`))],
} as const;
type Part = keyof typeof CHOICES;
const PARTS = Object.keys(CHOICES) as Part[];
/** 메뉴에 한 번에 보이는 수 */
const SHOWN = 11;

interface Donut { name: string; flavor: string; Dough: string; Glaze: string; Topping: string }
const donut = (name: string, flavor: string, dough: string, glaze: string, topping: string): Donut => ({ name, flavor, Dough: dough, Glaze: glaze, Topping: topping });
const MENU = ['Truck', 'Orders', 'Social Feed', 'Sales History', 'Donuts', 'Donut Editor', 'Cupertino', 'San Francisco', 'London'] as const;
const PLACES: Readonly<Record<string, string>> = { Truck: 'truck', Orders: 'orders', 'Social Feed': 'feed', 'Sales History': 'sales', Donuts: 'gallery', 'Donut Editor': 'editor:0', Cupertino: 'city:Cupertino', 'San Francisco': 'city:San Francisco', London: 'city:London' };

export class FoodTruckApp extends StackApp {
  donuts: Donut[] = [];
  private readonly onPress = new Map<string, () => void>();
  /** 제목 메뉴를 열었다 닫으면 다시 열 때까지 내비게이션 막대의 이름이 트리에서 사라진다(실기) */
  nameless = false;
  ready = new Set<string>();
  private n = 0;
  constructor() { super('menu', 'com.example.foodtruck'); }

  override launch(reset: boolean): void {
    this.donuts = [donut('New Donut', 'Plain', 'Plain', 'Chocolate Glaze', 'Sprinkles'), donut('Daytime', 'Salty', 'Blueberry Dough', 'Rainbow Glaze', 'None'), donut('Fire Zest', 'Spicy', 'Sour Candy', 'Spicy Spread', 'Spicy Sauce Drizzle'), donut('Superstar', 'Sweet', 'Lemonade', 'Lemon Spread', 'Star Sprinkles')];
    this.nameless = false;
    super.launch(reset);
    this.stack = ['menu', 'truck'];
    this.setRoot(this.tree());
  }
  /** 화면의 종류: 도넛이 달라도 편집 화면은 편집 화면이다. 뒤로 버튼이 메뉴로 가는지 도넛 목록으로 가는지는 가른다 */
  kind(at = this.at): string { return !at ? 'outside' : at.startsWith('editor') ? `editor<${this.parent(at)}` : at.startsWith('pick') ? at.split(':').slice(0, 2).join(':') : at; }
  private parent(at: string): string { const before = this.stack[this.stack.indexOf(at) - 1] ?? 'menu'; return this.title(before); }
  title(at: string): string { const [k, a] = at.split(':'); return { menu: 'Food Truck', truck: 'Truck', orders: 'Orders', feed: 'Social Feed', plus: 'Social Feed+', sales: 'Sales History', gallery: 'Donuts', city: a!, order: `Order#${a}`, editor: this.donuts[Number(a)]?.name ?? '' }[k!] ?? ''; }

  override tree(): SemanticNode { return { ref: '@', role: 'root', name: 'Food Truck', rect: { x: 0, y: 0, width: 414, height: 896 }, children: this.at ? this.nodes(this.at) : [] }; }
  nodes(at: string): SemanticNode[] {
    this.n = 0;
    this.onPress.clear();
    const [kind, arg] = at.split(':'), out: SemanticNode[] = [];
    let y = 100;
    const node = (role: string, name: string, extra: Partial<SemanticNode> = {}, to?: () => void): SemanticNode => {
      const ref = `n${this.n++}`, made: SemanticNode = { ref, role, name, rect: { x: 16, y, width: 380, height: 44 }, ...extra };
      if (to) this.onPress.set(ref, to);
      return made;
    };
    const words = (t: string): void => { out.push(node('text', t, { text: t })); y += 30; };
    const button = (name: string, to: () => void, extra: Partial<SemanticNode> = {}): void => { out.push(node('button', name, extra, to)); y += 50; };
    const go = (to: string) => () => { this.nameless = false; this.stack.push(to); };
    const bar = (title: string): void => {
      const back = this.stack.length > 1 ? [node('button', this.parent(at), { rect: { x: 8, y: 48, width: 90, height: 44 } }, () => { this.stack.pop(); })] : [];
      const named = kind === 'editor' && !this.nameless ? [node('button', title, { rect: { x: 150, y: 48, width: 120, height: 44 } }, go(`title:${arg}`))] : [];
      out.push({ ref: `n${this.n++}`, role: 'group', rect: { x: 0, y: 44, width: 414, height: 52 }, ...(kind === 'editor' && this.nameless ? {} : { testId: title }), children: [...back, ...named] });
    };
    const list = (): void => { out.push(node('list', '', { rect: { x: 0, y: 96, width: 414, height: 800 } })); };
    if (kind === 'pick') {
      const part = arg as Part, d = this.donuts[Number(at.split(':')[2])]!, all = CHOICES[part], on = (all as readonly string[]).indexOf(d[part]);
      const first = Math.max(0, Math.min(all.length - SHOWN, on - 4));
      list();
      for (const o of all.slice(first, first + SHOWN)) button(o, () => { d[part] = o; this.stack.pop(); }, o === d[part] ? { states: { selected: true } } : {});
      return out;
    }
    if (kind === 'title') { list(); button('My Action', () => { this.stack.pop(); this.nameless = true; }); return out; }
    bar(this.title(at));
    if (kind === 'menu') { list(); for (const m of MENU) button(m, go(PLACES[m]!)); }
    if (kind === 'truck') { button('New Orders', go('orders')); button('Forecast', go('city:San Francisco')); button('Donuts', go('gallery')); button('Social Feed', go('feed')); }
    if (kind === 'orders') { out.push(node('searchbox', 'Search')); y += 50; list(); for (const o of ['1224', '1223', '1222']) button(`Order#${o}`, go(`order:${o}`)); }
    if (kind === 'order') { words('Status'); words(this.ready.has(arg!) ? 'Ready' : 'Placed'); if (!this.ready.has(arg!)) button('Prepare', () => { this.ready.add(arg!); }); }
    if (kind === 'feed') { words('Food Truck posts'); button('Get Started', go('plus')); }
    if (kind === 'plus') { words('Get more out of your truck'); button('Close', () => { this.stack.pop(); }); }
    if (kind === 'sales') { words('Sales Report'); for (const w of ['2 Weeks', 'Month', 'Year']) button(w, () => {}); }
    if (kind === 'city') { words('Recommended Parking Spot'); words('Forecast'); }
    if (kind === 'gallery') { list(); button('Create Donut', go('editor:0')); for (const [i, d] of this.donuts.entries()) if (i) button(`${d.name}, ${d.flavor}`, go(`editor:${i}`)); }
    if (kind === 'editor') {
      const d = this.donuts[Number(arg)]!;
      list();
      if (this.nameless) words('Donut');
      out.push(node('textbox', 'Donut Name', { value: d.name })); y += 50;
      for (const part of PARTS) button(`${part}, ${d[part]}`, go(`pick:${part}:${arg}`));
    }
    return out;
  }
  tapped({ ref }: SemanticNode): void { this.tree(); this.onPress.get(ref)?.(); }
  override async perform(...[ref, action, arg]: Parameters<StackApp['perform']>): Promise<void> {
    await super.perform(ref, action, arg);
    const at = this.at;
    if (at?.startsWith('editor') && (action === 'type' || action === 'clear')) { this.keyboardShown = false; this.donuts[Number(at.split(':')[1])]!.name = action === 'type' ? arg ?? '' : ''; this.nameless = false; this.setRoot(this.tree()); }
  }
}
