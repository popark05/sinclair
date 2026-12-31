// 지도(ScreenMap)의 자리: 화면마다 처음 간 이동 하나로 나무를 만들어 놓는다. 부모 순서대로 놓으므로 그 선끼리는 서로 넘지 않는다. 순수 함수.
import { isBackLabel, OUTSIDE_APP, type ScreenGraph } from '@sinclair/protocol';
import type { Box } from './layout.ts';

/** 처음 그 화면에 간 이동. action 이 없으면 from 다음에 나왔지만 누른 버튼이 기록에 없다(저절로 바뀌었거나 글자를 넣었다) */
export interface FirstMove { from: string; action?: string; /** 그 버튼으로 앱 밖에 나갔다가 돌아왔을 때 나왔다 */ outside?: true }
/**
 * 화면 id → 처음 간 이동. 앱을 켜거나 앱 밖에서 돌아와 처음 본 화면은, 나중에 버튼을 눌러 간 적이 있으면 그 이동으로 잇고 없으면 뺀다.
 * '뒤로' 로 간 것은 잇지 않는다: 어디서 오는 화면인지 말해 주지 않는다. 어떻게 왔는지 모르는 화면이라도 거기서 누른 것은 이동이다
 */
export function firstMoves(graph: ScreenGraph): Map<string, FirstMove> {
  const out = new Map<string, FirstMove>();
  const seen = new Set([graph.root]), screens = new Set(graph.screens.map((s) => s.id));
  for (const e of graph.history) {
    if (!('launch' in e) && screens.has(e.from)) seen.add(e.from);
    if (!e.arrived || e.arrived === OUTSIDE_APP || seen.has(e.arrived)) continue;
    seen.add(e.arrived);
    // 앱 밖에서 온 것은 어디서 왔는지 모른다
    if (!('launch' in e) && seen.has(e.from)) out.set(e.arrived, { from: e.from, action: e.action });
  }
  const parents = (id: string): Set<string> => { const up = new Set<string>(); for (let at: string | undefined = id; at !== undefined && !up.has(at); at = out.get(at)?.from) up.add(at); return up; };
  const isBack = (from: string, action: string): boolean => action === 'back' || isBackLabel(graph.screens.find((s) => s.id === from)?.actions.find((a) => a.id === action)?.label ?? '');
  for (const e of graph.history) if (!('launch' in e) && e.arrived !== graph.root && !isBack(e.from, e.action) && e.from !== OUTSIDE_APP && seen.has(e.arrived) && seen.has(e.from) && !out.has(e.arrived) && !parents(e.from).has(e.arrived)) out.set(e.arrived, { from: e.from, action: e.action });
  // 옛 기록에는 순서(history)가 없다: 이동으로 시작 화면에서부터 잇고, 닿지 않는 화면은 거기서부터 잇는다
  const spread = (): void => {
    for (let more = true; more;) {
      more = false;
      for (const m of graph.moves) if (m.to !== OUTSIDE_APP && !seen.has(m.to) && seen.has(m.from)) { seen.add(m.to); out.set(m.to, { from: m.from, action: m.action }); more = true; }
    }
  };
  spread();
  for (const s of graph.screens) if (!seen.has(s.id)) { seen.add(s.id); spread(); }
  for (const s of graph.screens) if (s.after !== undefined && s.id !== graph.root && !out.has(s.id) && !parents(s.after).has(s.id)) out.set(s.id, { from: s.after });
  joinStart(graph, out, isBack);
  return out;
}
/**
 * 시작 화면에서 이어지지 않는 무리를 기록에 있는 이동으로 잇는다. 앱 밖에서 돌아와 처음 본 화면과 거기서 간 화면들은, 나중에 시작 쪽에서 버튼을 눌러 그 가운데 하나로 간 적이 있으면 그 이동으로 잇는다.
 * 그런 이동이 없을 때만, 앱 밖에 나가기 바로 전의 화면에 잇는다(사이에 앱을 다시 켰으면 잇지 않는다). 둘 다 없으면 모르는 채로 둔다
 */
function joinStart(graph: ScreenGraph, out: Map<string, FirstMove>, isBack: (from: string, action: string) => boolean): void {
  const screens = new Set(graph.screens.map((s) => s.id)), joined = new Set([graph.root]);
  const reaches = (id: string): boolean => { const seen: string[] = []; for (let at: string | undefined = id; at !== undefined && !seen.includes(at); at = out.get(at)?.from) { if (joined.has(at)) { for (const x of seen) joined.add(x); return true; } seen.push(at); } return false; };
  const settle = (): boolean => { for (const id of screens) reaches(id); return joined.size < screens.size; };
  if (!settle()) return;
  const presses = [...graph.history.flatMap((e) => ('launch' in e ? [] : [{ from: e.from, to: e.arrived, action: e.action }])), ...graph.moves].filter((m) => screens.has(m.from) && screens.has(m.to) && !isBack(m.from, m.action));
  const detours: Array<FirstMove & { to: string }> = [];
  let left: { from: string; action: string } | undefined;
  for (const e of graph.history) {
    if ('launch' in e) { left = undefined; continue; }
    if (screens.has(e.from)) left = e.arrived === OUTSIDE_APP && !isBack(e.from, e.action) ? { from: e.from, action: e.action } : undefined;
    else if (left && screens.has(e.arrived)) { detours.push({ ...left, to: e.arrived, outside: true }); left = undefined; }
  }
  const crosses = (m: { from: string; to: string }): boolean => joined.has(m.from) && !joined.has(m.to);
  do {
    const press = presses.find(crosses), detour = press ? undefined : detours.find(crosses);
    if (press) out.set(press.to, { from: press.from, action: press.action });
    else if (detour) out.set(detour.to, { from: detour.from, action: detour.action!, outside: true });
    else return;
  } while (settle());
}
/** 버튼을 눌러 온 것이 아닌 화면은 어떻게 나왔나(after: 어느 화면 다음에 나왔는지만 안다). 눌러서 왔거나 시작 화면이면 undefined */
export function cameBy(graph: ScreenGraph, screen: string, first = firstMoves(graph)): 'after' | 'launch' | 'outside' | 'unknown' | undefined {
  const m = first.get(screen);
  if (screen === graph.root || m) return m?.outside ? 'outside' : m && m.action === undefined ? 'after' : undefined;
  const e = graph.history.find((x) => x.arrived === screen);
  return !e ? 'unknown' : 'launch' in e ? 'launch' : e.from === OUTSIDE_APP ? 'outside' : 'unknown';
}
/** 시작 화면에서 그 화면까지 처음 간 길의 이동들 */
export function firstPath(graph: ScreenGraph, screen: string): Array<FirstMove & { to: string }> {
  const first = firstMoves(graph), path: Array<FirstMove & { to: string }> = [];
  for (let to = screen, m = first.get(to); m; to = m.from, m = first.get(to)) path.unshift({ ...m, to });
  return path;
}

/** 앱이 꺼진 곳의 자리 이름. 화면 id 에는 쓸 수 없는 글자라 겹치지 않는다 */
export const crashNode = (problem: number): string => `!${problem}`;
export const problemOf = (node: string): number | undefined => (node.startsWith('!') ? Number(node.slice(1)) : undefined);
/** 오류를 어디에 보일까: 꺼진 것은 따로 한 자리, 나머지는 그 화면. 어느 화면인지 모르면 없다 */
export function nodeOfProblem(graph: ScreenGraph, i: number): string | undefined {
  const p = graph.problems?.[i];
  return p?.kind === 'crash' ? (p.from ? crashNode(i) : undefined) : p?.screen ?? p?.from;
}

export interface Place extends Box { /** 시작 화면의 왼쪽으로 뻗은 쪽 */ left: boolean; /** 이어진 앞자리. 시작 화면과, 어디서 왔는지 모르는 화면에는 없다 */ from?: string; /** 누르자마자 간 것이 아니다: 누른 버튼이 기록에 없거나, 앱 밖에 나갔다 돌아왔다 */ unpressed?: true }
export interface PlaceOptions { width: number; height: number; crashHeight: number; colGap: number; rowGap: number; /** 한 열이 이보다 길면 시작 화면의 양쪽으로 나눈다 */ maxRows: number }

export function placeScreens(graph: ScreenGraph, o: PlaceOptions): Map<string, Place> {
  const first = firstMoves(graph), kids = new Map<string, string[]>();
  const add = (parent: string, id: string): void => { kids.set(parent, [...(kids.get(parent) ?? []), id]); };
  for (const s of graph.screens) if (s.id !== graph.root) add(first.get(s.id)?.from ?? graph.root, s.id);
  (graph.problems ?? []).forEach((p, i) => { if (p.kind === 'crash' && p.from) add(p.from, crashNode(i)); });
  const heightOf = (id: string): number => (problemOf(id) === undefined ? o.height : o.crashHeight);
  const levelsOf = (top: string[]): string[][] => { const out: string[][] = []; for (let l = top; l.length; l = l.flatMap((id) => kids.get(id) ?? [])) out.push(l); return out; };
  const sizeOf = (id: string): number => 1 + (kids.get(id) ?? []).reduce((n, k) => n + sizeOf(k), 0);

  const top = kids.get(graph.root) ?? [];
  let sides: [right: string[], left: string[]] = [top, []];
  if (top.length > 1 && levelsOf(top).some((l) => l.length > o.maxRows)) {
    const load = [0, 0];
    sides = [[], []];
    for (const id of top.toSorted((a, b) => sizeOf(b) - sizeOf(a))) { const s = load[1]! < load[0]! ? 1 : 0; load[s]! += sizeOf(id); sides[s].push(id); }
  }
  const places = new Map<string, Place>([[graph.root, { x: 0, y: -o.height / 2, w: o.width, h: o.height, left: false }]]);
  const middle = (id: string): number => { const p = places.get(id)!; return p.y + p.h / 2; };
  sides.forEach((group, side) => {
    levelsOf(group).forEach((level, depth) => {
      // 부모 옆에 놓되, 겹치면 아래로 밀고 열 전체를 그만큼 되올린다
      const parentOf = (id: string): string => (problemOf(id) !== undefined ? graph.problems![problemOf(id)!]!.from! : first.get(id)?.from ?? graph.root);
      const pitch = o.height + o.rowGap, wanted: number[] = [], got: number[] = [];
      let bottom = -Infinity;
      level.forEach((id, i) => {
        const parent = parentOf(id), sisters = level.filter((x) => parentOf(x) === parent), h = heightOf(id);
        const want = middle(parent) + (sisters.indexOf(id) - (sisters.length - 1) / 2) * pitch - h / 2;
        wanted[i] = want;
        got[i] = Math.max(want, bottom + o.rowGap);
        bottom = got[i]! + h;
      });
      const lift = got.reduce((sum, y, i) => sum + y - wanted[i]!, 0) / level.length;
      level.forEach((id, i) => {
        const from = problemOf(id) !== undefined ? parentOf(id) : first.get(id)?.from;
        places.set(id, { x: (side ? -1 : 1) * (depth + 1) * (o.width + o.colGap), y: got[i]! - lift, w: o.width, h: heightOf(id), left: side === 1, ...(from ? { from } : {}), ...(from && problemOf(id) === undefined && (first.get(id)!.action === undefined || first.get(id)!.outside) ? { unpressed: true as const } : {}) });
      });
    });
  });
  return places;
}
