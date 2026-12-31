// 지도: 화면 카드와 처음 간 길. 화면을 고르면 그 화면의 이동이 모두 나온다. 화면이 많으면 멀리서는 약한 곳이 보이는 작은 네모로 접히고, 확대하는 만큼 그 자리에서 그림이 든 카드로 펼쳐진다.
// 순서(flow)를 주면 그 순서만 한 줄로.
// 고른 것의 상세와 할 일은 앱이 옆에 따로 둔다(ScreenGraphView 와 다르다). 색은 앱이 .sm 에 --sg-* 로 준다.
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isGuess, type GraphElement, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { curve, fitView, MAX_SHOT_RATIO, reveal, shotHeight, type Box, type Boxes, type Room, type View } from './layout.ts';
import { leftOn, mostLeft } from './left.ts';
import { firstMoves, nodeOfProblem, placeScreens, problemOf, type Place } from './map-layout.ts';
import { actionLabel, movesOf, PROBLEM_TEXT, screenName, short } from './model.ts';
import { shownName, shownNames } from './names.ts';
import { useCanvas } from './useCanvas.ts';
import { TEST_TEXT, type WeakSpot } from './weak.ts';

/** 순서의 한 칸: 화면과 거기서 누른 것. 앱이 꺼진 곳(node 가 `!번째`)이면 acts 가 없다 */
export interface FlowStep { node: string; acts: Array<{ label: string; /** 기록의 조작 id: 그림에서 어디인지 두른다 */ action?: string }> }
export interface ScreenMapProps {
  graph: ScreenGraph;
  imageUrl(screen: GraphScreen): string | undefined;
  /** imageUrl 이 줄인 그림이면, 크게 확대했을 때 보이는 카드에 쓸 원본 */
  sharpUrl?(screen: GraphScreen): string | undefined;
  /** 고른 자리: 화면 id 나 앱이 꺼진 곳 */
  selected?: string | undefined;
  onSelect(node: string | undefined): void;
  /** 카드의 오류 표시를 누름(graph.problems 의 번째) */
  onSelectProblem(problem: number): void;
  /** 지금 기기가 있는 화면 */
  here?: string | undefined;
  /** 이번에 새로 찾은 화면들 */
  fresh?: ReadonlySet<string>;
  /** 화면이 많을 때 색과 이름으로 보일 곳 */
  weak?: readonly WeakSpot[];
  /** 이것만 한 줄로 보인다 */
  flow?: readonly FlowStep[] | undefined;
  /** 밖에서 전체 보기를 하려면: 그리는 동안 여기에 넣어 둔다 */
  fitRef?: { current: (() => void) | null };
}

/** 화면이 이보다 많으면 큰 지도다: 약한 곳을 따로 보이고, 다 넣었을 때 카드를 알아볼 수 없으면 작은 네모로 접는다 */
export const MAX_CARDS = 24;
export const isBigMap = (graph: ScreenGraph): boolean => graph.screens.length > MAX_CARDS;

/** text: 이름 두 줄 */
const CARD = { width: 176, pad: 8, shot: 146, text: 62 };
const TILE = 54, CRASH = 86;
const FLOW_GAP = 56;
/** 네모 안의 글자가 읽히기 시작하는 배율 */
const NEAR = 0.3;
/** 다 넣은 배율이 이보다 작으면 카드의 그림을 알아볼 수 없다 */
const MIN_CARDS = 0.34;
/** 접힌 네모가 펼쳐지기 시작하는 배율과 다 펼쳐진 배율 */
const UNFOLD = [0.5, 0.72] as const;
/** 이보다 크게 보면 원본 그림을 쓴다: 줄인 그림(폭 480)이 2배 화면에서 또렷한 한계 */
const SHARP = 1.5;
const FLOW_ACTS = 3;

/** 접힌 것과 펼친 것은 높이만 다르다: 같은 열, 같은 차례라 그 사이의 어느 때에도 겹치지 않는다 */
const placed = (g: ScreenGraph, height: number, crashHeight: number): Map<string, Place> => placeScreens(g, { width: CARD.width, height, crashHeight, colGap: 120, rowGap: 40, maxRows: 4 });
/** 배율 → 상자들. 접거나 펴는 사이가 아니면 늘 같은 것을 준다 */
function unfolding(tiles: ReadonlyMap<string, Place>, cards: ReadonlyMap<string, Place>): (k: number) => ReadonlyMap<string, Place> {
  let last: { t: number; boxes: ReadonlyMap<string, Place> } | undefined;
  return (k) => {
    const t = Math.min(1, Math.max(0, (k - UNFOLD[0]) / (UNFOLD[1] - UNFOLD[0])));
    if (t === 0 || t === 1) return t ? cards : tiles;
    if (last?.t !== t) last = { t, boxes: new Map([...tiles].map(([id, a]) => { const b = cards.get(id)!; return [id, { ...a, y: a.y + (b.y - a.y) * t, h: a.h + (b.h - a.h) * t }]; })) };
    return last.boxes;
  };
}
/** 그림은 위쪽만 보인다. 가로로 긴 화면(웹)이면 카드도 낮다 */
const shotIn = (s: GraphScreen): number => Math.min(CARD.shot, shotHeight(s));
const cardHeight = (g: ScreenGraph): number => Math.max(0, ...g.screens.map(shotIn)) + CARD.text + CARD.pad * 2;

export function ScreenMap(props: ScreenMapProps) {
  const { graph, flow } = props;
  const cards = useMemo(() => placed(graph, cardHeight(graph), CRASH), [graph]);
  const tiles = useMemo(() => (isBigMap(graph) ? placed(graph, TILE, TILE) : undefined), [graph]);
  const steps = useMemo(() => (flow ? flowBoxes(graph, flow) : undefined), [graph, flow]);
  // 보는 것이 바뀌면 처음부터 다시 맞춘다
  return steps ? <Canvas key="flow" {...props} cards={steps} scene="flow" /> : <Canvas key="map" {...props} cards={cards} tiles={tiles} scene="map" />;
}

const fitIn = (boxes: Boxes, [w, h]: Room, side: number, pad: number, max: number): View => {
  const v = fitView(boxes, w - side * 2, h - 44, pad, max);
  const all = [...boxes.values()], top = Math.min(...all.map((x) => x.y)), bottom = Math.max(...all.map((x) => x.y + x.h));
  return { ...v, x: v.x + side, y: (h - 44 - (bottom - top) * v.k) / 2 - top * v.k + 6 };
};

function Canvas({ cards, tiles, scene, ...p }: ScreenMapProps & { cards: Boxes; tiles?: ReadonlyMap<string, Place> | undefined; scene: 'map' | 'flow' }) {
  const { graph, selected, onSelect, weak = [] } = p;
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Room>([0, 0]);
  const folds = !!tiles && fitIn(cards, size, 0, 36, 0.95).k < MIN_CARDS;
  const boxesAt = useMemo(() => (folds ? unfolding(tiles!, cards as ReadonlyMap<string, Place>) : undefined), [folds, tiles, cards]);
  const fit = (_: Boxes, room: Room): View => {
    const v = folds ? fitIn(tiles!, room, 0, 24, UNFOLD[0]) : fitIn(cards, room, 0, 36, 0.95);
    return folds && v.k <= NEAR ? fitIn(tiles!, room, 88, 24, UNFOLD[0]) : v; // 이름이 네모 밖으로 나올 만큼 멀면 그 자리를 남긴다
  };
  const { view, setView, viewport, room, zoom, fitAll, touched, handlers } = useCanvas({ boxes: cards, ...(boxesAt ? { boxesAt } : {}), focus: selected, onPress: onSelect, fit });
  const boxes = boxesAt?.(view.k) ?? cards, folded = folds && boxes === tiles;
  const imageUrl = useSharpNear(p.imageUrl, p.sharpUrl, boxes, view, size);
  const { fitRef } = p;
  useEffect(() => { if (!fitRef) return; fitRef.current = fitAll; return () => { fitRef.current = null; }; });
  // 처음과, 지도가 자라거나 창 크기가 바뀔 때. 사람이 움직였으면 그대로 둔다
  useLayoutEffect(() => {
    const measure = (): void => setSize((was) => { const now = room(); return was.join() === now.join() ? was : now; });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(viewport.current!);
    return () => ro.disconnect();
  }, [room, viewport]);
  useLayoutEffect(() => { if (!touched.current) fitAll(); }, [cards, tiles, size]); // eslint-disable-line react-hooks/exhaustive-deps
  // 옆의 목록에서 고른 것이면 보이는 곳으로. 닫으면 초점을 카드로 돌려준다
  const before = useRef(selected);
  useEffect(() => {
    const was = before.current;
    before.current = selected;
    if (selected !== undefined && cards.has(selected)) setView((v) => reveal(v, (boxesAt?.(v.k) ?? cards).get(selected)!, ...room()));
    else if (selected === undefined && was !== undefined && document.activeElement === document.body) root.current?.querySelector<HTMLElement>(`[data-screen="${CSS.escape(was)}"]`)?.focus();
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="sm" ref={root} onKeyDown={(e) => { if (e.key === 'Escape' && selected !== undefined) { e.stopPropagation(); onSelect(undefined); } }}>
      <div className="sm-viewport" ref={viewport} role="group" tabIndex={0} aria-label="화면 흐름. 화살표로 옮기고 + 와 - 로 확대·축소, 0 은 전체 보기" {...handlers}>
        <div className="sm-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, '--k': view.k } as CSSProperties}>
{scene === 'flow' ? <Flow {...p} flow={p.flow!} boxes={boxes} imageUrl={imageUrl} /> : <Nodes {...p} weak={weak} boxes={boxes as ReadonlyMap<string, Place>} folded={folded} still={boxes === cards} near={view.k > NEAR} imageUrl={imageUrl} />}
        </div>
      </div>
      <div className="sm-zoom" role="toolbar" aria-label="화면 흐름 크기">
        <button type="button" aria-label="축소" title="축소" onClick={() => zoom(0.8)}><Glyph d="M4 8h8" /></button>
        <button type="button" aria-label="확대" title="확대" onClick={() => zoom(1.25)}><Glyph d="M4 8h8M8 4v8" /></button>
        <button type="button" aria-label="전체 보기" title="전체 보기" onClick={fitAll}><Glyph d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></button>
      </div>
      <Legend graph={graph} weak={weak} folded={folded} loose={scene === 'map'} />
    </div>
  );
}

/** 이만큼 움직이지 않으면 멈춘 것으로 본다 */
const REST_MS = 150;
/**
 * 크게 보면 보이는 카드의 그림만 원본으로. 모두 바꾸면 보이지 않는 원본까지 메모리에 올린다.
 * 확대하거나 끄는 도중에 바꾸면 원본을 푸느라 90ms 쯤 끊기므로 멈춘 뒤에 바꾼다. 보이는 카드가 그대로면 같은 함수를 준다
 */
function useSharpNear(small: ScreenMapProps['imageUrl'], sharp: ScreenMapProps['sharpUrl'], boxes: Boxes, v: View, [w, h]: Room): ScreenMapProps['imageUrl'] {
  const isIn = (b: Box): boolean => v.x + (b.x + b.w) * v.k > 0 && v.x + b.x * v.k < w && v.y + (b.y + b.h) * v.k > 0 && v.y + b.y * v.k < h;
  // 순서만 보기에서 두 번째로 지나는 자리의 이름은 `화면 번째` 다
  const seen = sharp && v.k > SHARP ? [...boxes].flatMap(([id, b]) => (isIn(b) ? [id.split(' ')[0]!] : [])).join(' ') : '';
  const [rested, setRested] = useState('');
  useEffect(() => { const t = setTimeout(() => setRested(seen), REST_MS); return () => clearTimeout(t); }, [seen, v]);
  return useMemo(() => { const near = new Set(rested.split(' ')); return rested && sharp ? (s) => (near.has(s.id) ? sharp(s) : undefined) ?? small(s) : small; }, [rested, small, sharp]);
}

const at = (b: Box): CSSProperties => ({ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h });
const Glyph = ({ d }: { d: string }) => <svg className="sm-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;

/** 지금 지도에 있는 표시만 설명한다 */
function Legend({ graph, weak, folded, loose }: { graph: ScreenGraph; weak: readonly WeakSpot[]; folded: boolean; loose: boolean }) {
  const has = (tone: WeakSpot['tone']): boolean => weak.some((w) => w.tone === tone);
  const problems = graph.problems ?? [];
  const some = useMemo(() => [mostLeft(graph).size > 0, graph.screens.some((s) => leftOn(graph, s.id).own.length)] as const, [graph]);
  const [dotted, isLost] = useMemo(() => { const first = firstMoves(graph), all = [...first.values()]; return [all.some((m) => m.outside) ? '점선은 앱 밖을 거쳤거나 누른 버튼이 기록되지 않은 이동' : all.some((m) => m.action === undefined) ? '점선은 누른 버튼이 기록되지 않은 이동' : '', graph.screens.some((s) => s.id !== graph.root && !first.has(s.id))] as const; }, [graph]);
  const items: Array<[show: boolean, cls: string, sign: string, text: string]> = [
    [some[0], 'sm-count', '', '버튼이 많이 남은 곳'],
    [!folded && some[1], '', '', '숫자는 안 눌러 본 버튼 수'],
    [problems.some((p) => !isGuess(p)), 'sm-sure', '!', '오류'], [problems.some(isGuess), 'sm-guess', '?', '추측'],
    [folded ? has('failed') : weak.some((w) => w.test === 'failed'), 'sm-test', '×', '테스트 실패'], [folded ? has('untested') : weak.some((w) => w.test === 'none'), 'sm-test', '–', '테스트 없음'],
    [loose && !!dotted, '', '', dotted],
    [loose && isLost, '', '', '선이 없으면 온 길이 기록되지 않은 화면'],
  ];
  const shown = items.filter(([show]) => show);
  return shown.length ? <ul className="sm-legend" aria-label="표시 설명">{shown.map(([, cls, sign, text]) => <li key={text} className={cls ? undefined : 'sm-legend-note'}>{cls ? <i className={`sm-mark ${cls}`} aria-hidden="true">{sign}</i> : null}{text}</li>)}</ul> : null;
}

type SceneProps<B extends Boxes = Boxes> = Omit<ScreenMapProps, 'flow'> & { boxes: B };

/** 앞자리에서 옆 열로 가는 선 */
function branch(a: Box, b: Place): string {
  const x1 = b.left ? a.x : a.x + a.w, x2 = b.left ? b.x + b.w : b.x, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, q = (x2 - x1) / 2;
  return `M${x1},${y1}C${x1 + q},${y1} ${x2 - q},${y2} ${x2},${y2}`;
}
const Markers = ({ id }: { id: string }) => <defs>{/* 크기는 선의 굵기를 따르지 않는다: 온 길은 굵다 */([['', 14], ['-on', 21], ['-bad', 18]] as const).map(([k, size]) => <marker key={k} id={id + k} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth={size} markerHeight={size} orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className={`sm-arrow${k}`} /></marker>)}</defs>;

type NodesProps = SceneProps<ReadonlyMap<string, Place>> & { /** 작은 네모로 접혔다 */ folded: boolean; /** 다 펼쳐졌다 */ still: boolean; near: boolean };
/** 화면마다 버튼 하나. 접히고 펴져도 같은 버튼이라 초점이 남는다 */
const Nodes = memo(function Nodes({ graph, imageUrl, selected, onSelectProblem, here, fresh, weak = [], boxes, folded, still, near }: NodesProps) {
  const arrow = `sm-${useId().replace(/\W/g, '')}`;
  const touching = useMemo(() => (selected === undefined ? [] : movesOf(graph).filter(({ move, action }) => action.tool !== 'back' && move.from !== move.to && (move.from === selected || move.to === selected) && boxes.has(move.to))), [graph, selected, boxes]);
  const named = new Map(graph.screens.map((s) => [s.id, s])), names = shownNames(graph), most = useMemo(() => mostLeft(graph), [graph]), first = useMemo(() => firstMoves(graph), [graph]);
  /** 시작 화면부터 고른 곳까지 온 길. 길이 하나도 없으면(시작 화면, 온 길을 모르는 화면) 나머지를 흐리게 하지 않는다 */
  const way = new Set<string>();
  for (let at = selected; at !== undefined && boxes.has(at) && !way.has(at); at = boxes.get(at)!.from) way.add(at);
  const beside = new Set(touching.flatMap(({ move }) => [move.from, move.to])), isDim = (id: string): boolean => way.size > 1 && !way.has(id) && !beside.has(id);
  const pressedFor = (id: string): string | undefined => { const i = problemOf(id), m = i === undefined ? first.get(id) : { from: graph.problems![i]!.from!, action: graph.problems![i]!.action }, a = named.get(m?.from ?? '')?.actions.find((x) => x.id === m?.action); return a && actionLabel(a); };
  /** 처음 간 길. 고른 화면에 닿는 것은 아래에서 이름과 함께 그린다 */
  const tree = [...boxes].flatMap(([id, b]) => (b.from && (way.has(id) || !touching.some((t) => t.move.from === b.from && t.move.to === id)) ? [{ id, isWay: way.has(id), dim: way.size > 1 && !way.has(id), d: branch(boxes.get(b.from)!, b), bad: problemOf(id) !== undefined, unpressed: b.unpressed }] : []));
  const spots = new Map(weak.map((w) => [w.node, w]));
  const problems = (graph.problems ?? []).flatMap((p, i) => { const node = nodeOfProblem(graph, i); return node ? [{ p, i, node }] : []; });
  return (
    <>
      {/* 선은 눈으로 보는 것이고, 같은 내용이 옆의 상세에 글로 있다 */}
      <svg className="sm-lines" aria-hidden="true">
        <Markers id={arrow} />
        {tree.filter((l) => !l.isWay).map((l) => <path key={l.id} d={l.d} className={`sm-line${folded ? ' sm-line-thin' : l.bad ? ' sm-line-bad' : ''}${l.unpressed ? ' sm-line-unpressed' : ''}${l.dim ? ' sm-dim' : ''}`} {...(folded ? {} : { markerEnd: `url(#${arrow}${l.bad ? '-bad' : ''})` })} />)}
        {tree.filter((l) => l.isWay).map((l) => {
          const a = boxes.get(boxes.get(l.id)!.from!)!, b = boxes.get(l.id)!, label = pressedFor(l.id);
          return <g key={l.id} data-way={l.id}><path d={l.d} className={`sm-line sm-line-way${l.bad ? ' sm-line-bad' : ''}${l.unpressed ? ' sm-line-unpressed' : ''}`} markerEnd={`url(#${arrow}${l.bad ? '-bad' : '-on'})`} />{folded || !label ? null : <text x={(a.x + a.w / 2 + b.x + b.w / 2) / 2} y={(a.y + a.h / 2 + b.y + b.h / 2) / 2 - 10} textAnchor="middle" className="sm-line-label">{short(label, still ? 10 : 7)}</text>}</g>;
        })}
        {touching.filter(({ move }) => !(way.has(move.to) && boxes.get(move.to)!.from === move.from)).map(({ move, action }, i) => {
          const a = boxes.get(move.from)!, b = boxes.get(move.to)!, c = curve(a, b), straight = b.from === move.from;
          const mid = straight ? [(a.x + a.w / 2 + b.x + b.w / 2) / 2, (a.y + a.h / 2 + b.y + b.h / 2) / 2] : c.mid;
          return <g key={i} data-move={`${move.from}>${move.to}`}><path d={straight ? branch(a, b) : c.d} className="sm-line sm-line-on" markerEnd={`url(#${arrow}-on)`} />{still ? <text x={mid[0]} y={mid[1]! - 8} textAnchor="middle" className="sm-line-label">{short(actionLabel(action), 10)}</text> : null}</g>;
        })}
      </svg>
      {[...boxes].map(([id, box]) => {
        const s = named.get(id), w = spots.get(id), cls = `${id === selected ? ' sm-selected' : ''}${id === here ? ' sm-here' : ''}${fresh?.has(id) ? ' sm-fresh' : ''}${way.size > 1 && way.has(id) ? ' sm-way' : ''}${isDim(id) ? ' sm-dim' : ''}`, n = names.get(id);
        if (folded) return tile({ id, name: n?.name ?? PROBLEM_TEXT.crash, from: n?.from, spot: w, isStart: id === graph.root, pressed: id === selected, near, box, cls });
        if (!s) return crashCard({ key: id, graph, node: id, style: at(box), cls, pressed: id === selected });
        const left = leftOn(graph, id).own.length, own = problems.filter((x) => x.node === id);
        return (
          <button key={id} type="button" className={`sm-card${cls}`} data-screen={id} aria-pressed={id === selected} style={at(box)}
            aria-label={[n!.name, n!.from ?? '', id === graph.root ? '시작 화면' : '', fresh?.has(id) ? '새로 찾음' : '', ...own.map((x) => PROBLEM_TEXT[x.p.kind]), w?.test ? TEST_TEXT[w.test] : '', left ? `안 눌러 본 버튼 ${left}개${s.outOfReach ? ', 지금은 누를 수 없음' : ''}` : ''].filter(Boolean).join(', ')}>
            {id === graph.root ? <span className="sm-start">시작</span> : null}
            {/* 펼쳐지는 동안은 그림이 위에서부터 드러난다 */}
            <Shot image={imageUrl(s)} height={Math.min(shotIn(s), Math.max(0, box.h - CARD.text - CARD.pad * 2))} />
            <span className={`sm-name${n!.from ? ' sm-one' : ''}`}>{n!.name}</span>
            {n!.from ? <span className="sm-from">{n!.from}</span> : null}
            {w?.test ? <span className={`sm-mark sm-test${left ? ' sm-above' : ''}`}>{w.test === 'failed' ? '×' : '–'}</span> : null}
            {left ? <span className={`sm-mark sm-count${s.outOfReach ? ' sm-off' : most.has(id) ? '' : ' sm-few'}`}>{left}</span> : null}
          </button>
        );
      })}
      {/* 오류 표시는 카드와 따로 누른다(버튼 안에 버튼을 둘 수 없다) */}
      {folded ? null : problems.filter((x) => problemOf(x.node) === undefined).map(({ p, i, node }) => {
        const b = boxes.get(node)!, nth = problems.filter((x) => x.node === node).findIndex((x) => x.i === i), sure = !isGuess(p);
        return <button key={i} type="button" className={`sm-mark sm-on-card ${sure ? 'sm-sure' : 'sm-guess'}${isDim(node) ? ' sm-dim' : ''}`} style={{ transform: `translate(${b.x + b.w}px, ${b.y}px) translate(-50%, -50%) translateX(${-115 * nth}%)` }}
          aria-label={`${names.get(node)!.name}: ${PROBLEM_TEXT[p.kind]}`} title={PROBLEM_TEXT[p.kind]} onClick={(e) => { e.stopPropagation(); onSelectProblem(i); }}>{sure ? '!' : '?'}</button>;
      })}
      {!still ? null : problems.map(({ p, i, node }) => {
        const b = boxes.get(node)!, by = named.get(p.from ?? '')?.actions.find((a) => a.id === p.action);
        return by && problems.find((x) => x.node === node)?.i === i ? <span key={i} className="sm-after" style={{ transform: `translate(${b.x}px, ${b.y + b.h}px)`, width: b.w }}>‘{short(actionLabel(by), 10)}’ 누른 뒤</span> : null;
      })}
    </>
  );
});

// 아래 둘은 부품이 아니라 함수다: 접히고 펴질 때 같은 key 의 같은 button 이라야 새로 만들어지지 않는다
function crashCard({ key, graph, node, style, cls, pressed }: { key: string; graph: ScreenGraph; node: string; style: CSSProperties; cls: string; pressed: boolean }) {
  const from = graph.screens.find((s) => s.id === graph.problems?.[problemOf(node)!]?.from);
  return <button key={key} type="button" className={`sm-card sm-crash${cls}`} data-screen={node} aria-pressed={pressed} aria-label={`${from ? `${shownName(graph, from.id)}에서 ` : ''}${PROBLEM_TEXT.crash}`} style={style}>{Number(style.height) < CRASH * 0.9 ? null : <i className="sm-mark sm-sure" aria-hidden="true">!</i>}<span className="sm-name">{PROBLEM_TEXT.crash}</span></button>;
}

function tile({ id, name, from, spot, isStart, pressed, near, box, cls }: { id: string; name: string; from: string | undefined; spot: WeakSpot | undefined; isStart: boolean; pressed: boolean; near: boolean; box: Place; cls: string }) {
  // 버튼만 남은 곳은 가장 많은 몇 곳만 눈에 띄게 한다
  const w = spot && (spot.tone !== 'untried' || spot.most) ? spot : undefined;
  return (
    <button key={id} type="button" className={`sm-tile${w ? ` sm-tone-${w.tone}` : ''}${cls}${box.left ? ' sm-left' : ''}`} data-screen={id} aria-pressed={pressed} style={at(box)} tabIndex={w || isStart || pressed ? 0 : -1}
      aria-label={[name, from ?? '', isStart ? '시작 화면' : '', ...(spot?.reasons.map((r) => r.text) ?? [])].filter(Boolean).join(', ')}>
      {near || isStart ? <span className="sm-tile-name">{near && isStart ? name : isStart ? '시작' : `${name}${w ? ` ${w.sign}` : ''}`}</span> : w ? <><span className="sm-tile-sign">{w.sign}</span><span className="sm-tile-out">{name}</span></> : null}
    </button>
  );
}

function flowBoxes(graph: ScreenGraph, flow: readonly FlowStep[]): Map<string, Box> {
  const shots = new Map(graph.screens.map((s) => [s.id, shotHeight(s)]));
  const h = Math.max(120, ...flow.map((f) => shots.get(f.node) ?? 0)) + CARD.text + CARD.pad * 2;
  // 같은 화면을 두 번 지나면 두 번째부터는 자리 이름이 다르다
  return new Map(flow.map((f, i) => { const crash = problemOf(f.node) !== undefined, height = crash ? CRASH : h; return [flowKey(flow, i), { x: i * (CARD.width + FLOW_GAP), y: crash ? (h - CRASH) / 2 : 0, w: CARD.width, h: height + (crash ? 0 : 60) }]; }));
}
const flowKey = (flow: readonly FlowStep[], i: number): string => (flow.findIndex((f) => f.node === flow[i]!.node) === i ? flow[i]!.node : `${flow[i]!.node} ${i}`);

function Flow({ graph, imageUrl, selected, flow, boxes }: SceneProps & { flow: readonly FlowStep[] }) {
  const arrow = `sm-${useId().replace(/\W/g, '')}`, named = new Map(graph.screens.map((s) => [s.id, s]));
  const main = Math.max(...flow.map((f, i) => (problemOf(f.node) === undefined ? boxes.get(flowKey(flow, i))!.h - 60 : 0)));
  return (
    <>
      <svg className="sm-lines" aria-hidden="true">
        <Markers id={arrow} />
        {flow.slice(1).map((_, i) => { const a = boxes.get(flowKey(flow, i))!, b = boxes.get(flowKey(flow, i + 1))!; return <path key={i} d={`M${a.x + a.w + 4},${main / 2}H${b.x - 5}`} className="sm-line sm-line-on" markerEnd={`url(#${arrow}-on)`} />; })}
      </svg>
      {flow.map((f, i) => {
        const key = flowKey(flow, i), b = boxes.get(key)!, s = named.get(f.node), cls = f.node === selected ? ' sm-selected' : '';
        if (!s) return crashCard({ key, graph, node: f.node, style: at(b), cls, pressed: f.node === selected });
        const rects = f.acts.flatMap((a) => elementOf(s, a.action)?.rect ?? []);
        return (
          <div key={key} className="sm-step" style={at(b)}>
            <button type="button" className={`sm-card${cls}`} data-screen={f.node} aria-pressed={f.node === selected} aria-label={`${i + 1}. ${shownName(graph, s.id)}`} style={{ width: b.w, height: main }}>
              <Shot image={imageUrl(s)} height={shotHeight(s)}>{s.size?.width && s.size.height ? rects.map((r, n) => <i key={n} className="sm-target sm-target-on" style={onShot(s.size!, r)} />) : null}</Shot>
              <span className="sm-name">{shownName(graph, s.id)}</span>
            </button>
            {f.acts.length ? <span className="sm-acts">{f.acts.slice(-FLOW_ACTS).map((a, n) => <span key={n}>‘{short(a.label, 10)}’</span>)}</span> : null}
          </div>
        );
      })}
    </>
  );
}

type Size = NonNullable<GraphScreen['size']>;
/** 아주 긴 그림은 위쪽만 보인다(shotHeight 와 같은 비율) */
const shownHeight = (s: Size): number => Math.min(s.height, s.width * MAX_SHOT_RATIO);
const onShot = (s: Size, r: NonNullable<GraphElement['rect']>): CSSProperties => { const h = shownHeight(s); return { left: `${(r.x / s.width) * 100}%`, top: `${(r.y / h) * 100}%`, width: `${(r.width / s.width) * 100}%`, height: `${(r.height / h) * 100}%` }; };
const elementOf = (s: GraphScreen, action: string | undefined): GraphElement | undefined => { const key = s.actions.find((a) => a.id === action)?.element; return key === undefined ? undefined : s.elements.find((e) => e.key === key); };

function Shot({ image, height, children }: { image: string | undefined; height: number; children?: ReactNode }) {
  const [broken, setBroken] = useState<string>();
  if (!height) return null;
  return <span className="sm-shot" style={{ height }}>{image && image !== broken ? <img src={image} alt="" draggable={false} onError={() => setBroken(image)} /> : <span className="sm-no-shot">그림 없음</span>}{children}</span>;
}

/** 목록 옆의 기호. 지도의 표시와 같은 모양 */
export function MapMark({ tone, sign, title, isQuiet = false }: { tone: WeakSpot['tone']; sign: string; title?: string; /** 버튼이 남았지만 많이 남은 몇 곳은 아니다 */ isQuiet?: boolean }) {
  return <i className={`sm-mark ${{ sure: 'sm-sure', guess: 'sm-guess', failed: 'sm-test', untested: 'sm-test', untried: isQuiet ? 'sm-count sm-few' : 'sm-count' }[tone]}`} {...(title ? { role: 'img', 'aria-label': title, title } : { 'aria-hidden': true })}>{sign}</i>;
}

/** 상세의 화면 그림. 조작의 대상을 두른다(untried: 아직 안 눌러 본 것, bad: 오류를 낸 것, pointed: 지금 가리킨 것). 처음 본 화면에 없던 대상(스크롤 뒤에 나타남)은 자리를 모른다 */
export function ScreenShot({ screen: s, name, image, outline = [], tone = 'untried', pointed }: { screen: GraphScreen; /** 보일 이름 */ name?: string; image: string | undefined; outline?: readonly string[]; tone?: 'untried' | 'bad'; pointed?: string | undefined }) {
  const { size } = s;
  if (!size?.width || !size.height) return null;
  const mark = (action: string, cls: string): ReactNode => { const r = elementOf(s, action)?.rect; return r ? <i key={`${cls} ${action}`} className={`sm-target ${cls}`} style={onShot(size, r)} /> : null; };
  return (
    <span className="sm-shot sm-detail-shot" role="img" aria-label={`${name ?? screenName(s)} 화면`} style={{ aspectRatio: `${size.width} / ${shownHeight(size)}` }}>
      {image ? <img src={image} alt="" draggable={false} /> : <span className="sm-no-shot">그림 없음</span>}
      {outline.map((a) => mark(a, `sm-target-${tone}`))}{pointed ? mark(pointed, 'sm-target-on') : null}
    </span>
  );
}
