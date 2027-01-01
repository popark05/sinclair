// 이름에 지금 고른 값이 붙는 버튼('Topping, Sprinkles')과, 그것이 여는 고르는 화면. iOS 의 고르기(Picker)가 이렇게 읽힌다.
// 값은 화면의 정체가 아니라 앱의 상태다: 고를 때마다 버튼의 이름이 달라지고 메뉴가 다른 곳까지 밀려 열려도 같은 버튼이고 같은 메뉴다.
//
// 이름의 생김새('낱말, 낱말')만으로는 정하지 않는다: 목록의 도넛 'Daytime, Salty' 도 그렇게 생겼다. 눌러서 열린 화면에 그 값이 골라져 있고,
// 거기서 하나를 고르니 그 값을 단 버튼이 있는 화면으로 돌아온 것을 본 뒤에만 그런 버튼으로 안다.
// 렌더러(브라우저)도 읽으므로 node 모듈을 쓰지 않는다.
import { isBackLabel, OUTSIDE_APP, type GraphMove, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';

const SEPARATORS = [', ', ': '];
/** key(`id|역할|글자#번째`)의 앞부분과 글자. 글자 속 숫자는 0 이다 */
const partsOf = (key: string): { kind: string; label: string } => { const [id = '', role = '', ...label] = key.replace(/#[1-9]\d*$/, '').split('|'); return { kind: `${id}|${role}`, label: label.join('|') }; };
/** key 에 적는 것과 같게 다듬은 글자 */
const plain = (label: string): string => label.replace(/\d+/g, '0').replace(/[|\s]+/g, ' ').trim();
/** '이름, 값' 에서 이름. 그 값으로 끝나지 않으면 undefined */
function nameBefore(label: string, value: string): string | undefined {
  const sep = value ? SEPARATORS.find((s) => label.endsWith(s + value) && label.length > s.length + value.length) : undefined;
  return sep && label.slice(0, -(sep.length + value.length)) + sep;
}
/** 화면에서 본 조작 대상들의 key */
const keysOf = (s: GraphScreen): string[] => [...s.elements.filter((e) => e.does?.includes('tap')).map((e) => e.key), ...s.actions.flatMap((a) => (a.tool === 'tap' && a.element ? [a.element] : []))];

export class ValueButtons {
  /** `id|역할` → 값 앞까지의 이름들('Topping, ') */
  private readonly names = new Map<string, Set<string>>();
  /** 늘 때마다 커진다: 이것으로 만든 것을 다시 만들 때 */
  size = 0;

  /** 누르면 이 값들이 골라진 화면이 열린 버튼인가. 그러면 값 앞까지의 이름 */
  static opens(pressedKey: string, selected: readonly string[]): string | undefined {
    const { label } = partsOf(pressedKey);
    return selected.map((v) => nameBefore(label, plain(v))).find((n) => n !== undefined);
  }

  /** 고르고 돌아온 화면에 그 값을 단 버튼이 있는가(keys). 그러면 그런 버튼으로 안다 */
  learn(pressedKey: string, name: string, picked: string, keys: Iterable<string>): boolean {
    const { kind } = partsOf(pressedKey), now = name + plain(picked);
    if (this.names.get(kind)?.has(name)) return true;
    for (const k of keys) {
      const p = partsOf(k);
      if (p.kind !== kind || p.label !== now) continue;
      this.names.set(kind, (this.names.get(kind) ?? new Set()).add(name));
      this.size++;
      return true;
    }
    return false;
  }

  /** 그런 버튼이면 값을 뺀 key('|button|Topping, '), 아니면 undefined */
  baseOf(key: string): string | undefined {
    if (!this.size) return undefined;
    const { kind, label } = partsOf(key);
    const name = [...(this.names.get(kind) ?? [])].filter((n) => label.startsWith(n)).sort((a, b) => b.length - a.length)[0];
    return name === undefined ? undefined : `${kind}|${name}`;
  }
  /** 값만 다른 같은 버튼인가 */
  same(a: string, b: string): boolean { return a === b || (this.size > 0 && this.baseOf(a) !== undefined && this.baseOf(a) === this.baseOf(b)); }

  /** 기록에서 */
  static of(graph: ScreenGraph): ValueButtons {
    const out = new ValueButtons(), screens = new Map(graph.screens.map((s) => [s.id, s]));
    for (const m of graph.moves) {
      const from = screens.get(m.from), to = screens.get(m.to), key = from?.actions.find((a) => a.id === m.action && a.tool === 'tap')?.element;
      const name = to && key !== undefined ? ValueButtons.opens(key, (to.selections ?? []).flat()) : undefined;
      if (name === undefined || out.baseOf(key!) !== undefined) continue;
      const picks = graph.moves.flatMap((back) => { const a = back.from === to!.id && back.to !== OUTSIDE_APP ? to!.actions.find((x) => x.id === back.action && x.tool === 'tap') : undefined; return a ? [{ ...a, to: back.to }] : []; });
      if (picks.some((p) => out.learn(key!, name, p.label, keysOf(screens.get(p.to)!)))) continue;
      // 이미 하나로 묶은 기록에는 고른 뒤의 이름이 따로 남지 않는다: 골라져 있던 것과 같은 종류의 다른 것을 골라, 눌렀던 화면으로 돌아갔으면 된다('돌아가기' 는 고른 것이 아니다)
      const on = new Set(to!.elements.flatMap((e) => (e.states?.selected ? [partsOf(e.key).kind] : [])));
      if (picks.some((p) => p.to === from!.id && p.element !== undefined && on.has(partsOf(p.element).kind) && !isBackLabel(p.label))) out.learn(key!, name, partsOf(key!).label.slice(name.length), [key!]);
    }
    return out;
  }
}

/** 이 화면을 연 고르는 버튼들(값을 뺀 key). 고르는 화면이 아니면 비어 있다. 다른 버튼으로도 오거나 앱을 띄우면 뜨는 화면은 아니다: 다른 화면에 메뉴가 잘못 섞여 적힌 옛 기록이 그렇다 */
export function choosersOf(graph: ScreenGraph, values: ValueButtons): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!values.size) return out;
  const screens = new Map(graph.screens.map((s) => [s.id, s])), others = new Set([graph.root, ...graph.history.flatMap((e) => ('launch' in e ? [e.arrived] : []))]);
  for (const m of graph.moves) {
    const action = screens.get(m.from)?.actions.find((a) => a.id === m.action), to = screens.get(m.to);
    const base = to && action?.tool === 'tap' && action.element !== undefined ? values.baseOf(action.element) : undefined;
    if (base !== undefined && ValueButtons.opens(action!.element!, (to!.selections ?? []).flat()) !== undefined) out.set(m.to, (out.get(m.to) ?? new Set()).add(base));
    else if (action?.tool === 'tap' && base === undefined && !isBackLabel(action.label)) others.add(m.to);
  }
  for (const id of others) out.delete(id);
  return out;
}

export interface Choosers { values: ValueButtons; /** 고르는 화면 → 그것을 연 버튼들 */ opened: ReadonlyMap<string, ReadonlySet<string>>; /** 고르고 돌아간 이동인가. 온 곳으로 돌아갈 뿐이라(뒤로와 같다) 다른 화면으로 가는 길이 아니다 */ returns(m: GraphMove): boolean }
const read = new WeakMap<ScreenGraph, { at: string; of: Choosers }>();
/** 기록에서 읽은 것. 기록이 그대로면 다시 만들지 않는다 */
export function choosersIn(graph: ScreenGraph): Choosers {
  const at = `${graph.moves.length} ${graph.screens.length}`, had = read.get(graph);
  if (had?.at === at) return had.of;
  const values = ValueButtons.of(graph), opened = choosersOf(graph, values), openers = new Set(graph.moves.flatMap((m) => (opened.has(m.to) ? [`${m.to}\n${m.from}`] : [])));
  const of: Choosers = { values, opened, returns: (m) => openers.has(`${m.from}\n${m.to}`) };
  read.set(graph, { at, of });
  return of;
}
