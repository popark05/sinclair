// 자리와 선의 계산(순수 함수). 카드 크기는 화면 크기에서 정해지므로 그려 보지 않고 안다.
import { OUTSIDE_APP, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { leavesApp, movesOf, type DrawnMove } from './model.ts';

export interface Box { x: number; y: number; w: number; h: number }
export interface View { x: number; y: number; k: number }
/** 지도가 보이는 자리의 폭과 높이 */
export type Room = readonly [width: number, height: number];
export type Boxes = ReadonlyMap<string, Box>;

export const CARD_W = 180;
/** 카드 안쪽 여백(양쪽) */
export const CARD_PAD = 16;
/** 그림 아래 글자 두 줄 */
export const CARD_TEXT = 52;
const COL_GAP = 140, ROW_GAP = 48;
/** 한 열에 두는 화면 수. 같은 거리의 화면이 더 많으면 옆 열로 넘긴다 */
const MAX_ROWS = 3;
const OUTSIDE_H = 64;
/** 끝까지 이어 찍은 웹 화면처럼 아주 긴 그림이 열을 잡아먹지 않게 */
export const MAX_SHOT_RATIO = 2.5;
export const MIN_ZOOM = 0.1, MAX_ZOOM = 2.5;

export const shotHeight = (s: GraphScreen): number => (s.size?.width ? Math.round((CARD_W - CARD_PAD) * Math.min(s.size.height / s.size.width, MAX_SHOT_RATIO)) : 0);
export const cardHeight = (s: GraphScreen): number => shotHeight(s) + CARD_PAD + CARD_TEXT;

/** 시작 화면에서 먼 순서로 왼쪽에서 오른쪽. 앱 밖은 맨 오른쪽 */
export function layoutGraph(graph: ScreenGraph): Map<string, Box> {
  const boxes = new Map<string, Box>();
  let column = 0;
  const putColumn = (cards: Array<{ id: string; h: number }>): void => {
    let y = 0;
    for (const c of cards) { boxes.set(c.id, { x: column * (CARD_W + COL_GAP), y, w: CARD_W, h: c.h }); y += c.h + ROW_GAP; }
    column++;
  };
  for (const depth of [...new Set(graph.screens.map((s) => s.depth))].sort((a, b) => a - b)) {
    const cards = graph.screens.filter((s) => s.depth === depth).map((s) => ({ id: s.id, h: cardHeight(s) }));
    for (let i = 0; i < cards.length; i += MAX_ROWS) putColumn(cards.slice(i, i + MAX_ROWS));
  }
  if (leavesApp(graph)) putColumn([{ id: OUTSIDE_APP, h: OUTSIDE_H }]);
  return boxes;
}

type Point = readonly [number, number];
/** 두 카드를 잇는 3차 곡선과 그 가운데 */
export function curve(a: Box, b: Box): { d: string; mid: Point } {
  let p: [Point, Point, Point, Point];
  if (b.x > a.x + a.w) { // 앞으로: 오른쪽 변에서 왼쪽 변으로
    const s: Point = [a.x + a.w, a.y + a.h / 2], e: Point = [b.x, b.y + b.h / 2], dx = Math.max(40, (e[0] - s[0]) / 2);
    p = [s, [s[0] + dx, s[1]], [e[0] - dx, e[1]], e];
  } else if (b.x + b.w < a.x) { // 되돌아감: 앞으로 가는 선과 겹치지 않게 아래로 휜다
    const s: Point = [a.x, a.y + a.h / 2 + 24], e: Point = [b.x + b.w, b.y + b.h / 2 + 24], dx = Math.max(40, (s[0] - e[0]) / 2);
    p = [s, [s[0] - dx, s[1] + 70], [e[0] + dx, e[1] + 70], e];
  } else { // 같은 열(자기 자신 포함): 오른쪽으로 돌아간다
    const own = a === b ? 14 : 0;
    const s: Point = [a.x + a.w, a.y + a.h / 2 - own], e: Point = [b.x + b.w, b.y + b.h / 2 + own], bulge = 60 + Math.abs(e[1] - s[1]) / 6;
    p = [s, [s[0] + bulge, s[1]], [e[0] + bulge, e[1]], e];
  }
  const mid = (i: 0 | 1): number => (p[0][i] + 3 * p[1][i] + 3 * p[2][i] + p[3][i]) / 8;
  return { d: `M${p[0].join()}C${p[1].join()} ${p[2].join()} ${p[3].join()}`, mid: [mid(0), mid(1)] };
}

export interface Line extends DrawnMove { d: string; label: Point; /** 고른 화면에 닿는 이동 */ on: boolean; back: boolean }
/** 그릴 선들. 뒤로 가기는 화면마다 있어 켰을 때와 고른 화면에 닿을 때만 그린다 */
export function linesOf(graph: ScreenGraph, boxes: Boxes, opts: { showBack: boolean; selected?: string | undefined }): Line[] {
  const pairs = new Map<string, number>();
  return movesOf(graph).flatMap(({ move, action }): Line[] => {
    const on = opts.selected !== undefined && (move.from === opts.selected || move.to === opts.selected), back = action.tool === 'back';
    const a = boxes.get(move.from), b = boxes.get(move.to);
    if (!a || !b || (back && !opts.showBack && !on)) return [];
    // 두 화면 사이의 이동이 여럿이면 선은 겹치고 글자만 아래로 나란히
    const pair = `${move.from}>${move.to}`, nth = pairs.get(pair) ?? 0;
    pairs.set(pair, nth + 1);
    const c = curve(a, b);
    return [{ move, action, d: c.d, label: [c.mid[0], c.mid[1] - 5 + nth * 14], on, back }];
  });
}

const clamp = (k: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
/** 모두 보이게. 화면이 적어도 max 배보다 키우지 않는다 */
export function fitView(boxes: Boxes, width: number, height: number, pad = 48, max = 1.2): View {
  const all = [...boxes.values()];
  const left = Math.min(0, ...all.map((b) => b.x)), top = Math.min(0, ...all.map((b) => b.y));
  const w = Math.max(1, ...all.map((b) => b.x + b.w - left)), h = Math.max(1, ...all.map((b) => b.y + b.h - top));
  const k = clamp(Math.min(max, (width - pad * 2) / w, (height - pad * 2) / h));
  return { k, x: Math.max(pad, (width - w * k) / 2) - left * k, y: pad - top * k };
}
/** (mx, my) 아래의 것이 그대로 있게 키우고 줄인다 */
export function zoomAt(v: View, factor: number, mx: number, my: number): View {
  const k = clamp(v.k * factor);
  return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k };
}
/**
 * 배율에 따라 상자의 높이와 세로 자리가 달라지는 지도에서 키우고 줄인다(가로는 같다). (mx, my) 에 가장 가까운 상자의 같은 곳이 그대로 있게 한다:
 * 상자가 펼쳐지며 이웃이 밀려나도 보던 것은 움직이지 않는다
 */
export function zoomUnfolding(v: View, factor: number, mx: number, my: number, boxesAt: (k: number) => Boxes): View {
  const next = zoomAt(v, factor, mx, my), was = boxesAt(v.k), now = boxesAt(next.k);
  if (was === now) return next;
  const x = (mx - v.x) / v.k, y = (my - v.y) / v.k;
  const out = (at: number, from: number, size: number): number => Math.max(from - at, 0, at - from - size);
  let near: string | undefined, best = Infinity;
  for (const [id, b] of was) { const d = Math.hypot(out(x, b.x, b.w), out(y, b.y, b.h)); if (d < best) { best = d; near = id; } }
  const a = near === undefined ? undefined : was.get(near), b = near === undefined ? undefined : now.get(near);
  if (!a || !b) return next;
  const to = y < a.y ? b.y - (a.y - y) : y > a.y + a.h ? b.y + b.h + (y - a.y - a.h) : b.y + ((y - a.y) / a.h) * b.h;
  return { ...next, y: my - to * next.k };
}
/** 카드가 보이는 곳 밖이면 가장 조금 옮겨 보이게(키보드로 옮겨 갈 때) */
export function reveal(v: View, b: Box, width: number, height: number, pad = 24): View {
  const shift = (at: number, size: number, room: number): number => (at < pad ? pad - at : at + size > room - pad ? Math.max(pad - at, room - pad - at - size) : 0);
  const dx = shift(v.x + b.x * v.k, b.w * v.k, width), dy = shift(v.y + b.y * v.k, b.h * v.k, height);
  return dx || dy ? { ...v, x: v.x + dx, y: v.y + dy } : v;
}
const showsAll = (v: View, boxes: Boxes, [width, height]: Room): boolean => [...boxes.values()].every((b) => v.x + b.x * v.k >= 0 && v.y + b.y * v.k >= 0 && v.x + (b.x + b.w) * v.k <= width && v.y + (b.y + b.h) * v.k <= height);
/** 상세가 열려 자리가 좁아졌을 때. 모두 보이던 카드가 가려지면 줄여서 계속 모두 보이게 하고, 이미 일부만 보고 있었으면 그대로 둔다 */
export function narrow(v: View, boxes: Boxes, before: Room, now: Room): View {
  return showsAll(v, boxes, before) && !showsAll(v, boxes, now) ? fitView(boxes, ...now, 48, Math.min(1.2, v.k)) : v;
}
