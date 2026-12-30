// 예시 상점(지어낸 앱): fixtures/shop-app.json 을 읽어 FakeEngine 위에서 움직인다. shop-graph.qa-factory.json 은 같은 앱을 QA Factory 의 탐색기로 돌아 얻은 진짜 기록이다.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SemanticNode } from '@sinclair/protocol';
import { FakeEngine } from '@sinclair/protocol/testing';

export interface ShopNode {
  cls: string; role: string; id?: string; text?: string; desc?: string; bounds: [number, number, number, number]; clickable?: boolean; scrollable?: boolean; editable?: boolean; selected?: boolean; children?: ShopNode[];
  /** 누르면 갈 화면('@back'·'@external' 포함) */ go?: string;
  sets?: string; toggles?: string; needs?: string; needs_text?: boolean; ends_first_run?: boolean;
}
export interface Shop { package: string; start: { first: string; later: string }; screens: Record<string, { activity: string; nodes: ShopNode[] }> }

const read = (name: string): string => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');
export const shop = (): Shop => JSON.parse(read('shop-app.json')) as Shop;
export const shopGraphText = (): string => read('shop-graph.qa-factory.json');

/** 모든 노드를 훑어 바꾼다(false 를 돌려주면 지운다) */
export function change(app: Shop, screen: string, each: (n: ShopNode) => boolean | void): Shop {
  const walk = (nodes: ShopNode[]): ShopNode[] => nodes.filter((n) => each(n) !== false).map((n) => (n.children ? { ...n, children: walk(n.children) } : n));
  app.screens[screen]!.nodes = walk(app.screens[screen]!.nodes);
  return app;
}

const TOP = new Set(['home', 'saved', 'me']);

/** Android 헬퍼의 트리처럼: content-desc 는 이름, 글자는 text, 입력 칸의 글자는 value */
export class ShopEngine extends FakeEngine {
  private firstRun = true;
  private flags = new Set<string>();
  private typedText = '';
  private stack: string[] = [];
  constructor(private readonly app: Shop) {
    super({ root: { ref: 'home-screen', role: 'root' }, onTap: (n) => this.tapped(n.ref) });
    const launch = (reset: boolean): void => {
      if (reset) { this.firstRun = true; this.flags.clear(); }
      this.flags.delete('picked'); this.typedText = ''; this.stack = [this.firstRun ? app.start.first : app.start.later]; this.setRoot(this.tree());
    };
    const { open, restart, reset } = this.session;
    Object.assign(this.session, {
      open: async (t?: string) => { await open(t); launch(false); },
      restart: async (t?: string) => { await restart(t); launch(false); },
      reset: async (t?: string, o?: Parameters<typeof reset>[1]) => { await reset(t, o); launch(true); },
    });
  }
  private enabled(n: ShopNode): boolean { return !(n.needs && !this.flags.has(n.needs)) && !(n.needs_text && !this.typedText); }
  private tree(): SemanticNode {
    const node = (n: ShopNode, ref: string): SemanticNode => ({
      ref, role: n.role, rect: { x: n.bounds[0], y: n.bounds[1], width: n.bounds[2] - n.bounds[0], height: n.bounds[3] - n.bounds[1] },
      ...(n.id ? { testId: n.id } : {}), ...(n.desc ? { name: n.desc } : {}), ...(n.editable ? (this.typedText ? { value: this.typedText } : {}) : n.text ? { text: n.text } : {}),
      states: { ...(n.selected ? { selected: true } : {}), ...(n.toggles ? { checked: this.flags.has(n.toggles) } : {}), ...(this.enabled(n) ? {} : { disabled: true }) },
      ...(n.children ? { children: n.children.map((c, i) => node(c, `${ref}.${i}`)) } : {}),
    });
    const at = this.stack.at(-1);
    return at ? { ref: '@', role: 'root', children: this.app.screens[at]!.nodes.map((n, i) => node(n, `@${i}`)) } : { ref: '@', role: 'root' };
  }
  /** 좌표로 누르는 기기처럼: 글자를 눌러도 그것을 담은 버튼이 눌린다 */
  private tapped(ref: string): SemanticNode {
    const chain: ShopNode[] = [];
    let nodes = this.app.screens[this.stack.at(-1)!]!.nodes;
    for (const i of ref.slice(1).split('.')) { const n = nodes[Number(i)]!; chain.unshift(n); nodes = n.children ?? []; }
    const n = chain.find((c) => c.clickable);
    if (n && this.enabled(n)) {
      if (n.sets) this.flags.add(n.sets);
      if (n.toggles && !this.flags.delete(n.toggles)) this.flags.add(n.toggles);
      if (n.ends_first_run) this.firstRun = false;
      if (n.go === '@back') this.stack.pop();
      else if (n.go === '@external') this.stack = [];
      else if (n.go) { if (TOP.has(n.go)) this.stack = [n.go]; else this.stack.push(n.go); }
    }
    return this.tree();
  }
  override async perform(...[ref, action, arg]: Parameters<FakeEngine['perform']>): Promise<void> {
    await super.perform(ref, action, arg);
    if (action === 'type') { this.typedText += arg ?? ''; this.setRoot(this.tree()); }
  }
}
