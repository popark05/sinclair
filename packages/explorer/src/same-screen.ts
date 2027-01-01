// 고른 값이나 넣은 글만 다른 화면은 같은 화면이다: 재료만 다른 도넛 편집, 고른 것에 따라 다른 곳까지 밀려 열리는 메뉴.
// 값이 붙는 버튼('Topping, Sprinkles')을 하나도 모르고 제목이 칸에 담긴 글인 적도 없으면 아무것도 바꾸지 않는다: 그런 것이 없는 앱에서는 전과 똑같이 가른다.
import type { GraphAction, GraphScreen, ScreenGraph } from '@sinclair/protocol';
import { choosersOf, ValueButtons } from '@sinclair/screen-graph';
import { likeness, signatureOf, signatureOfKey, type SeenElement, type View } from './view.ts';

/** 이만큼 닮아야 제목이 달라도(칸에 담긴 글이라) 같은 화면이다 */
const ALIKE = 0.6;
/** 다른 화면에서 연 메뉴는 고를 것이 이만큼 겹쳐야 같은 메뉴다 */
const SAME_CHOICES = 0.5;
/** 칸의 글을 바꾸면 그 글을 이름으로 단 버튼까지 이만큼 달라진다 */
const MAX_RENAMED = 3;

const fields = (v: View): Map<string, string> => new Map(v.elements.flatMap((e) => (e.does.includes('type') && !e.node.states?.secure && e.node.value?.trim() ? [[e.key, e.node.value.trim()] as const] : [])));
/** 제목이 이 화면의 칸에 담긴 글인가: 이름을 고치는 화면의 제목은 그 이름이다 */
export const titledByField = (v: View): boolean => [...fields(v).values()].includes(v.title);
const choicesOf = (elements: Iterable<{ label: string }>): Set<string> => new Set([...elements].map((e) => e.label));

export class SameScreens {
  readonly values: ValueButtons;
  /** 화면 → 글이 담겨 있던 칸들과, 그 가운데 그 글이 제목이던 칸들. 글은 기억하지 않는다 */
  private readonly filled = new Map<string, Set<string>>();
  private readonly titling = new Map<string, Set<string>>();
  private made: { at: string; choosers: Map<string, Set<string>>; shapes: Map<string, ReadonlySet<string>> } | undefined;

  constructor(private readonly graph: ScreenGraph, private readonly signatures: ReadonlyMap<string, ReadonlySet<string>>) { 
    this.values = ValueButtons.of(graph);
    // 이어서 할 때: 넣어 본 글이 그 화면의 제목이 된 적이 있으면, 그 칸의 글이 제목이다
    for (const s of graph.screens) for (const a of s.actions) if (a.tool === 'type' && a.element !== undefined && a.text && s.tried.includes(a.id) && s.titles?.includes(a.text)) { this.note(this.filled, s.id, a.element); this.note(this.titling, s.id, a.element); }
  }
  private note(to: Map<string, Set<string>>, id: string, key: string): void { to.set(id, (to.get(id) ?? new Set()).add(key)); }

  private get now(): NonNullable<SameScreens['made']> {
    const at = `${this.values.size} ${this.graph.moves.length}`;
    return this.made?.at === at ? this.made : (this.made = { at, choosers: choosersOf(this.graph, this.values), shapes: new Map() });
  }
  /** 값이 붙는 버튼이 연, 고르는 화면인가 */
  isChooser(id: string): boolean { return this.now.choosers.has(id); }

  /** 고르는 화면에서 하나를 골라, 그것을 연 적이 있는 화면으로 돌아간 조작인가 */
  returns(id: string, action: string): boolean { return this.isChooser(id) && this.graph.moves.some((m) => m.from === id && m.action === action && this.graph.moves.some((o) => o.from === m.to && o.to === id)); }

  /** 지금 화면에서 그 요소. 고른 값이 달라져 이름이 바뀐 버튼도 찾는다 */
  elementOf(view: View, key: string): SeenElement | undefined { return view.elements.find((e) => e.key === key) ?? (this.values.baseOf(key) === undefined ? undefined : view.elements.find((e) => this.values.same(e.key, key))); }
  /** 값만 다른 같은 버튼을 누르는 것이 이미 적혀 있으면 그 조작 */
  known(screen: GraphScreen, a: GraphAction): GraphAction | undefined {
    if (a.element === undefined || this.values.baseOf(a.element) === undefined) return undefined;
    return screen.actions.find((x) => x.tool === a.tool && x.element !== undefined && this.values.same(x.element, a.element!));
  }

  /** 고르는 화면에서 하나를 골라(pressed) 이 화면에 왔다: 그것을 연 버튼에 방금 고른 값이 붙어 있으면, 값이 붙는 버튼이다 */
  learn(from: GraphScreen, pressed: SeenElement, view: View): void {
    for (const m of this.graph.moves) {
      if (m.to !== from.id) continue;
      const key = this.graph.screens.find((s) => s.id === m.from)?.actions.find((a) => a.id === m.action && a.tool === 'tap')?.element;
      const name = key === undefined || this.values.baseOf(key) !== undefined ? undefined : ValueButtons.opens(key, from.selections!.flat());
      if (name !== undefined) this.values.learn(key!, name, pressed.label, view.elements.filter((e) => e.does.includes('tap')).map((e) => e.key));
    }
  }

  met(screen: GraphScreen, view: View): void {
    for (const [key, text] of fields(view)) {
      this.note(this.filled, screen.id, key);
      if (text === view.title) this.note(this.titling, screen.id, key);
    }
  }

  /** 값을 뺀 조작 대상들 */
  private shapeOf(s: GraphScreen): ReadonlySet<string> {
    if (!this.values.size) return this.signatures.get(s.id)!;
    const { shapes } = this.now;
    const made = shapes.get(s.id) ?? new Set(s.elements.filter((e) => e.does?.length || e.states?.selected || e.states?.checked).map((e) => this.values.baseOf(e.key) ?? signatureOfKey(e.key, e.does?.includes('type') ?? false)));
    shapes.set(s.id, made);
    return made;
  }
  private shapeNow(v: View): ReadonlySet<string> { return this.values.size ? new Set(v.elements.filter((e) => e.does.length || e.selected).map((e) => this.values.baseOf(e.key) ?? signatureOf(e))) : v.signature; }
  likeness(s: GraphScreen, view: View): ReturnType<typeof likeness> { return likeness(this.shapeOf(s), this.shapeNow(view)); }

  /** 이 제목이 그 화면의 것일 수 있는가: 본 적 있는 제목이거나, 제목이 칸에 담긴 글인 닮은 화면이다 */
  titleFits(view: View, s: GraphScreen): boolean {
    if (s.titles!.includes(view.title)) return true;
    const had = this.filled.get(s.id);
    return !!had && [...fields(view)].some(([key, text]) => had.has(key) && (text === view.title || !!this.titling.get(s.id)?.has(key))) && this.likeness(s, view).labels >= ALIKE;
  }

  /** 고른 값이나 넣은 글만 다른 아는 화면. places 는 고른 탭이 같은 화면들 */
  find(view: View, acted: { screen: GraphScreen; action: GraphAction; before: View; pressed: SeenElement | undefined } | undefined, places: readonly GraphScreen[]): GraphScreen | undefined {
    if (view.loading) return undefined;
    return (acted?.pressed && this.chooser(view, acted.screen, acted.pressed)) ?? (acted?.action.tool === 'type' ? this.renamed(view, acted.screen, acted.before, acted.action.element!) : undefined) ?? this.form(view, places);
  }

  /** 같은 버튼이 연 고르는 화면. 고른 것이 달라 다른 곳까지 밀려 있거나 다른 것이 골라져 있어도 */
  private chooser(view: View, from: GraphScreen, pressed: SeenElement): GraphScreen | undefined {
    const base = this.values.baseOf(pressed.key);
    if (base === undefined || ValueButtons.opens(pressed.key, view.selection) === undefined) return undefined;
    const now = choicesOf(view.elements.filter((e) => e.does.includes('tap')));
    const fits = (s: GraphScreen): boolean => {
      if (this.graph.moves.some((m) => m.to === s.id && m.from === from.id && this.values.baseOf(from.actions.find((a) => a.id === m.action)!.element ?? '') === base)) return true;
      const known = choicesOf(s.actions.filter((a) => a.tool === 'tap')), both = [...now].filter((x) => known.has(x)).length;
      return both >= SAME_CHOICES * Math.min(now.size, known.size);
    };
    return this.graph.screens.find((s) => this.now.choosers.get(s.id)?.has(base) && fits(s));
  }

  /** 담겨 있던 글을 고치니 제목이 그 글이 됐을 뿐인 화면. 빈 칸에 찾을 말을 넣어 열린 결과 화면은 아니다 */
  private renamed(view: View, from: GraphScreen, before: View, field: string): GraphScreen | undefined {
    if (!fields(before).has(field) || fields(view).get(field) !== view.title) return undefined;
    const a = this.shapeNow(before), b = this.shapeNow(view), both = [...a].filter((x) => b.has(x)).length;
    return both && a.size + b.size - 2 * both <= MAX_RENAMED ? from : undefined;
  }

  /** 값을 빼면 조작 대상이 모두 같은 화면 */
  private form(view: View, places: readonly GraphScreen[]): GraphScreen | undefined {
    if (!view.elements.some((e) => this.values.baseOf(e.key) !== undefined)) return undefined;
    const now = this.shapeNow(view);
    return places.find((s) => { const was = this.shapeOf(s); return was.size === now.size && [...now].every((x) => was.has(x)) && s.location === (view.location || undefined) && this.titleFits(view, s); });
  }
}
