// 지도: 화면 카드와 처음 간 길. 화면을 고르면 그 화면의 이동이 모두 나온다. 화면이 많으면 멀리서도 약한 곳이 보이는 작은 네모로, 순서(flow)를 주면 그 순서만 한 줄로.
// 고른 것의 상세와 할 일은 앱이 옆에 따로 둔다(ScreenGraphView 와 다르다). 색은 앱이 .sm 에 --sg-* 로 준다.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isGuess, type GraphElement, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { curve, fitView, MAX_SHOT_RATIO, reveal, shotHeight, type Box, type Boxes, type Room, type View } from './layout.ts';
import { nodeOfProblem, placeScreens, problemOf, type Place } from './map-layout.ts';
import { actionLabel, movesOf, PROBLEM_TEXT, screenName, short, untried } from './model.ts';
import { useCanvas } from './useCanvas.ts';
import type { WeakSpot } from './weak.ts';

/** 순서의 한 칸: 화면과 거기서 누른 것. 앱이 꺼진 곳(node 가 `!번째`)이면 acts 가 없다 */
export interface FlowStep { node: string; acts: Array<{ label: string; /** 기록의 조작 id: 그림에서 어디인지 두른다 */ action?: string }> }
export interface ScreenMapProps {
  graph: ScreenGraph;
  imageUrl(screen: GraphScreen): string | undefined;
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
}

/** 화면이 이보다 많으면 카드 대신 작은 네모로 그린다 */
export const MAX_CARDS = 24;
export const isBigMap = (graph: ScreenGraph): boolean => graph.screens.length > MAX_CARDS;

const CARD = { width: 176, pad: 8, shot: 146, text: 42 };
const TILE = { width: 176, height: 54 };
const FLOW_GAP = 56;
/** 네모 안의 글자가 읽히기 시작하는 배율 */
const NEAR = 0.42;
const FLOW_ACTS = 3;

const placedCards = (g: ScreenGraph): Map<string, Place> => placeScreens(g, { width: CARD.width, height: cardHeight(g), crashHeight: 86, colGap: 110, rowGap: 40, maxRows: 4 });
const placedTiles = (g: ScreenGraph): Map<string, Place> => placeScreens(g, { width: TILE.width, height: TILE.height, crashHeight: TILE.height, colGap: 154, rowGap: 38, maxRows: 0 });
/** 그림은 위쪽만 보인다. 가로로 긴 화면(웹)이면 카드도 낮다 */
const shotIn = (s: GraphScreen): number => Math.min(CARD.shot, shotHeight(s));
const cardHeight = (g: ScreenGraph): number => Math.max(0, ...g.screens.map(shotIn)) + CARD.text + CARD.pad * 2;

export function ScreenMap(props: ScreenMapProps) {
  const { graph, flow } = props, big = isBigMap(graph);
  const places = useMemo(() => (big ? placedTiles(graph) : placedCards(graph)), [graph, big]);
  const steps = useMemo(() => (flow ? flowBoxes(graph, flow) : undefined), [graph, flow]);
  // 보는 것이 바뀌면 처음부터 다시 맞춘다
  return steps ? <Canvas key="flow" {...props} boxes={steps} scene="flow" /> : <Canvas key={big ? 'tiles' : 'cards'} {...props} boxes={places} scene={big ? 'tiles' : 'cards'} />;
}

type Scene = 'cards' | 'tiles' | 'flow';
function Canvas({ boxes, scene, ...p }: ScreenMapProps & { boxes: Boxes; scene: Scene }) {
  const { graph, selected, onSelect, weak = [] } = p;
  const root = useRef<HTMLDivElement>(null);
  /** 작은 네모의 이름은 네모 밖으로 나온다 */
  const side = scene === 'tiles' ? 88 : 0;
  const fit = (b: Boxes, [w, h]: Room): View => {
    const v = fitView(b, w - side * 2, h - 44, scene === 'tiles' ? 24 : 36, 0.95);
    const all = [...b.values()], top = Math.min(...all.map((x) => x.y)), bottom = Math.max(...all.map((x) => x.y + x.h));
    return { ...v, x: v.x + side, y: (h - 44 - (bottom - top) * v.k) / 2 - top * v.k + 6 };
  };
  const { view, setView, viewport, room, zoom, fitAll, touched, handlers } = useCanvas({ boxes, onPress: onSelect, fit });
  // 처음과, 지도가 자라거나 창 크기가 바뀔 때. 사람이 움직였으면 그대로 둔다
  const [size, setSize] = useState('');
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSize(room().join()));
    ro.observe(viewport.current!);
    return () => ro.disconnect();
  }, [room, viewport]);
  useLayoutEffect(() => { if (!touched.current) fitAll(); }, [boxes, size]); // eslint-disable-line react-hooks/exhaustive-deps
  // 옆의 목록에서 고른 것이면 보이는 곳으로. 닫으면 초점을 카드로 돌려준다
  const before = useRef(selected);
  useEffect(() => {
    const box = selected === undefined ? undefined : boxes.get(selected), was = before.current;
    before.current = selected;
    if (box) setView((v) => reveal(v, box, ...room()));
    else if (selected === undefined && was !== undefined && document.activeElement === document.body) root.current?.querySelector<HTMLElement>(`[data-screen="${CSS.escape(was)}"]`)?.focus();
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (b: Box): CSSProperties => ({ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h });
  return (
    <div className={`sm sm-${scene}`} ref={root} onKeyDown={(e) => { if (e.key === 'Escape' && selected !== undefined) { e.stopPropagation(); onSelect(undefined); } }}>
      <div className="sm-viewport" ref={viewport} role="group" tabIndex={0} aria-label="화면 지도. 화살표로 옮기고 + 와 - 로 확대·축소, 0 은 전체 보기" {...handlers}>
        <div className="sm-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, '--k': view.k } as CSSProperties}>
          {scene === 'flow' ? <Flow {...p} flow={p.flow!} boxes={boxes} at={at} /> : scene === 'tiles' ? <Tiles {...p} weak={weak} boxes={boxes as ReadonlyMap<string, Place>} at={at} near={view.k > NEAR} /> : <Cards {...p} boxes={boxes as ReadonlyMap<string, Place>} at={at} />}
        </div>
      </div>
      <div className="sm-zoom" role="toolbar" aria-label="지도 크기">
        <button type="button" aria-label="축소" title="축소" onClick={() => zoom(0.8)}><Glyph d="M4 8h8" /></button>
        <button type="button" aria-label="확대" title="확대" onClick={() => zoom(1.25)}><Glyph d="M4 8h8M8 4v8" /></button>
        <button type="button" aria-label="전체 보기" title="전체 보기" onClick={fitAll}><Glyph d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></button>
      </div>
      <Legend graph={graph} weak={weak} tiles={scene === 'tiles'} />
    </div>
  );
}

const Glyph = ({ d }: { d: string }) => <svg className="sm-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;

/** 지금 지도에 있는 표시만 설명한다 */
function Legend({ graph, weak, tiles }: { graph: ScreenGraph; weak: readonly WeakSpot[]; tiles: boolean }) {
  const has = (tone: WeakSpot['tone']): boolean => weak.some((w) => w.tone === tone);
  const problems = graph.problems ?? [];
  const items: Array<[show: boolean, cls: string, sign: string, text: string]> = [
    [tiles ? has('untried') : graph.screens.some((s) => untried(s).length), 'sm-count', '', tiles ? '버튼 많이 남음' : '안 눌러 본 버튼 수'],
    [problems.some((p) => !isGuess(p)), 'sm-sure', '!', '오류'], [problems.some(isGuess), 'sm-guess', '?', '추측'],
    [tiles && has('failed'), 'sm-test', '×', '테스트 실패'], [tiles && has('untested'), 'sm-test', '–', '테스트 없음'],
  ];
  const shown = items.filter(([show]) => show);
  return shown.length ? <ul className="sm-legend" aria-label="표시 설명">{shown.map(([, cls, sign, text]) => <li key={text}><i className={`sm-mark ${cls}`} aria-hidden="true">{sign}</i>{text}</li>)}</ul> : null;
}

type SceneProps<B extends Boxes = Boxes> = Omit<ScreenMapProps, 'flow'> & { boxes: B; at(b: Box): CSSProperties };

/** 앞자리에서 옆 열로 가는 선 */
function branch(a: Box, b: Place): string {
  const x1 = b.left ? a.x : a.x + a.w, x2 = b.left ? b.x + b.w : b.x, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, q = (x2 - x1) / 2;
  return `M${x1},${y1}C${x1 + q},${y1} ${x2 - q},${y2} ${x2},${y2}`;
}
const Markers = ({ id }: { id: string }) => <defs>{['', '-on', '-bad'].map((k) => <marker key={k} id={id + k} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className={`sm-arrow${k}`} /></marker>)}</defs>;

function Cards({ graph, imageUrl, selected, onSelectProblem, here, fresh, boxes, at }: SceneProps<ReadonlyMap<string, Place>>) {
  const arrow = `sm-${useId().replace(/\W/g, '')}`;
  const touching = useMemo(() => (selected === undefined ? [] : movesOf(graph).filter(({ move, action }) => action.tool !== 'back' && move.from !== move.to && (move.from === selected || move.to === selected) && boxes.has(move.to))), [graph, selected, boxes]);
  const named = new Map(graph.screens.map((s) => [s.id, s]));
  /** 처음 간 길. 고른 화면에 닿는 것은 아래에서 이름과 함께 그린다 */
  const tree = [...boxes].flatMap(([id, b]) => (b.from && !touching.some((t) => t.move.from === b.from && t.move.to === id) ? [{ id, d: branch(boxes.get(b.from)!, b), bad: problemOf(id) !== undefined }] : []));
  const problems = (graph.problems ?? []).flatMap((p, i) => { const node = nodeOfProblem(graph, i); return node ? [{ p, i, node }] : []; });
  return (
    <>
      {/* 선은 눈으로 보는 것이고, 같은 내용이 옆의 상세에 글로 있다 */}
      <svg className="sm-lines" aria-hidden="true">
        <Markers id={arrow} />
        {tree.map((l) => <path key={l.id} d={l.d} className={`sm-line${l.bad ? ' sm-line-bad' : ''}`} markerEnd={`url(#${arrow}${l.bad ? '-bad' : ''})`} />)}
        {touching.map(({ move, action }, i) => {
          const a = boxes.get(move.from)!, b = boxes.get(move.to)!, c = curve(a, b), straight = b.from === move.from;
          const mid = straight ? [(a.x + a.w / 2 + b.x + b.w / 2) / 2, (a.y + a.h / 2 + b.y + b.h / 2) / 2] : c.mid;
          return <g key={i} data-move={`${move.from}>${move.to}`}><path d={straight ? branch(a, b) : c.d} className="sm-line sm-line-on" markerEnd={`url(#${arrow}-on)`} /><text x={mid[0]} y={mid[1]! - 8} textAnchor="middle" className="sm-line-label">{short(actionLabel(action), 10)}</text></g>;
        })}
      </svg>
      {[...boxes].map(([id, box]) => {
        const s = named.get(id), cls = `${id === selected ? ' sm-selected' : ''}${id === here ? ' sm-here' : ''}${fresh?.has(id) ? ' sm-fresh' : ''}`;
        if (!s) return <CrashCard key={id} graph={graph} node={id} style={at(box)} cls={cls} pressed={id === selected} />;
        const left = untried(s).length, own = problems.filter((x) => x.node === id);
        return (
          <button key={id} type="button" className={`sm-card${cls}`} data-screen={id} aria-pressed={id === selected} style={at(box)}
            aria-label={[screenName(s), id === graph.root ? '시작 화면' : '', fresh?.has(id) ? '새로 찾음' : '', ...own.map((x) => PROBLEM_TEXT[x.p.kind]), left ? `안 눌러 본 버튼 ${left}개${s.outOfReach ? ', 지금은 누를 수 없음' : ''}` : ''].filter(Boolean).join(', ')}>
            {id === graph.root ? <span className="sm-start">시작</span> : null}
            <Shot image={imageUrl(s)} height={shotIn(s)} />
            <span className="sm-name">{screenName(s)}</span>
            {left ? <span className={`sm-mark sm-count${s.outOfReach ? ' sm-off' : ''}`}>{left}</span> : null}
          </button>
        );
      })}
      {/* 오류 표시는 카드와 따로 누른다(버튼 안에 버튼을 둘 수 없다) */}
      {problems.filter((x) => problemOf(x.node) === undefined).map(({ p, i, node }) => {
        const b = boxes.get(node)!, nth = problems.filter((x) => x.node === node).findIndex((x) => x.i === i), sure = !isGuess(p);
        return <button key={i} type="button" className={`sm-mark sm-on-card ${sure ? 'sm-sure' : 'sm-guess'}`} style={{ transform: `translate(${b.x + b.w}px, ${b.y}px) translate(-50%, -50%) translateX(${-115 * nth}%)` }}
          aria-label={`${named.get(node)!.title || node}: ${PROBLEM_TEXT[p.kind]}`} title={PROBLEM_TEXT[p.kind]} onClick={(e) => { e.stopPropagation(); onSelectProblem(i); }}>{sure ? '!' : '?'}</button>;
      })}
      {problems.map(({ p, i, node }) => {
        const b = boxes.get(node)!, by = named.get(p.from ?? '')?.actions.find((a) => a.id === p.action);
        return by && problems.find((x) => x.node === node)?.i === i ? <span key={i} className="sm-after" style={{ transform: `translate(${b.x}px, ${b.y + b.h}px)`, width: b.w }}>‘{short(actionLabel(by), 10)}’ 누른 뒤</span> : null;
      })}
    </>
  );
}

function CrashCard({ graph, node, style, cls, pressed }: { graph: ScreenGraph; node: string; style: CSSProperties; cls: string; pressed: boolean }) {
  const from = graph.screens.find((s) => s.id === graph.problems?.[problemOf(node)!]?.from);
  return <button type="button" className={`sm-card sm-crash${cls}`} data-screen={node} aria-pressed={pressed} aria-label={`${from ? `${screenName(from)}에서 ` : ''}${PROBLEM_TEXT.crash}`} style={style}><i className="sm-mark sm-sure" aria-hidden="true">!</i><span className="sm-name">{PROBLEM_TEXT.crash}</span></button>;
}

function Tiles({ graph, selected, weak = [], boxes, at, near }: SceneProps<ReadonlyMap<string, Place>> & { near: boolean }) {
  const spots = new Map(weak.map((w) => [w.node, w])), named = new Map(graph.screens.map((s) => [s.id, s]));
  return (
    <>
      <svg className="sm-lines" aria-hidden="true">{[...boxes].map(([id, b]) => (b.from ? <path key={id} d={branch(boxes.get(b.from)!, b)} className="sm-line sm-line-thin" /> : null))}</svg>
      {[...boxes].map(([id, b]) => {
        const w = spots.get(id), s = named.get(id), name = s ? screenName(s) : PROBLEM_TEXT.crash, start = id === graph.root;
        return (
          <button key={id} type="button" className={`sm-tile${w ? ` sm-tone-${w.tone}` : ''}${id === selected ? ' sm-selected' : ''}${b.left ? ' sm-left' : ''}`} data-screen={id} aria-pressed={id === selected} style={at(b)} tabIndex={w || start || id === selected ? 0 : -1}
            aria-label={[name, start ? '시작 화면' : '', ...(w?.reasons.map((r) => r.text) ?? [])].filter(Boolean).join(', ')}>
            {near || start ? <span className="sm-tile-name">{near && start ? name : start ? '시작' : `${name}${w ? ` ${w.sign}` : ''}`}</span> : w ? <><span className="sm-tile-sign">{w.sign}</span><span className="sm-tile-out">{name}</span></> : null}
          </button>
        );
      })}
    </>
  );
}

function flowBoxes(graph: ScreenGraph, flow: readonly FlowStep[]): Map<string, Box> {
  const shots = new Map(graph.screens.map((s) => [s.id, shotHeight(s)]));
  const h = Math.max(120, ...flow.map((f) => shots.get(f.node) ?? 0)) + CARD.text + CARD.pad * 2;
  // 같은 화면을 두 번 지나면 두 번째부터는 자리 이름이 다르다
  return new Map(flow.map((f, i) => { const crash = problemOf(f.node) !== undefined, height = crash ? 86 : h; return [flowKey(flow, i), { x: i * (CARD.width + FLOW_GAP), y: crash ? (h - 86) / 2 : 0, w: CARD.width, h: height + (crash ? 0 : 60) }]; }));
}
const flowKey = (flow: readonly FlowStep[], i: number): string => (flow.findIndex((f) => f.node === flow[i]!.node) === i ? flow[i]!.node : `${flow[i]!.node} ${i}`);

function Flow({ graph, imageUrl, selected, flow, boxes, at }: SceneProps & { flow: readonly FlowStep[] }) {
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
        if (!s) return <CrashCard key={key} graph={graph} node={f.node} style={at(b)} cls={cls} pressed={f.node === selected} />;
        const rects = f.acts.flatMap((a) => elementOf(s, a.action)?.rect ?? []);
        return (
          <div key={key} className="sm-step" style={at(b)}>
            <button type="button" className={`sm-card${cls}`} data-screen={f.node} aria-pressed={f.node === selected} aria-label={`${i + 1}. ${screenName(s)}`} style={{ width: b.w, height: main }}>
              <Shot image={imageUrl(s)} height={shotHeight(s)}>{s.size?.width && s.size.height ? rects.map((r, n) => <i key={n} className="sm-target sm-target-on" style={onShot(s.size!, r)} />) : null}</Shot>
              <span className="sm-name">{screenName(s)}</span>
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
export function MapMark({ tone, sign, title }: { tone: WeakSpot['tone']; sign: string; title?: string }) {
  return <i className={`sm-mark ${{ sure: 'sm-sure', guess: 'sm-guess', failed: 'sm-test', untested: 'sm-test', untried: 'sm-count' }[tone]}`} {...(title ? { role: 'img', 'aria-label': title, title } : { 'aria-hidden': true })}>{sign}</i>;
}

/** 상세의 화면 그림. 조작의 대상을 두른다(untried: 아직 안 눌러 본 것, bad: 오류를 낸 것, pointed: 지금 가리킨 것). 처음 본 화면에 없던 대상(스크롤 뒤에 나타남)은 자리를 모른다 */
export function ScreenShot({ screen: s, image, outline = [], tone = 'untried', pointed }: { screen: GraphScreen; image: string | undefined; outline?: readonly string[]; tone?: 'untried' | 'bad'; pointed?: string | undefined }) {
  const { size } = s;
  if (!size?.width || !size.height) return null;
  const mark = (action: string, cls: string): ReactNode => { const r = elementOf(s, action)?.rect; return r ? <i key={`${cls} ${action}`} className={`sm-target ${cls}`} style={onShot(size, r)} /> : null; };
  return (
    <span className="sm-shot sm-detail-shot" role="img" aria-label={`${screenName(s)} 화면`} style={{ aspectRatio: `${size.width} / ${shownHeight(size)}` }}>
      {image ? <img src={image} alt="" draggable={false} /> : <span className="sm-no-shot">그림 없음</span>}
      {outline.map((a) => mark(a, `sm-target-${tone}`))}{pointed ? mark(pointed, 'sm-target-on') : null}
    </span>
  );
}
