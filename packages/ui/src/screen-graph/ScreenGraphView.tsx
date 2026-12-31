// 화면 그래프: 왼쪽은 화면 카드와 이동 선(끌기·확대), 오른쪽은 고른 화면의 상세. 그래프·그림 주소·표시는 모두 앱이 준다.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { isGuess, OUTSIDE_APP, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { fitView, layoutGraph, linesOf, narrow, reveal, shotHeight, zoomAt, type Box, type Room, type View } from './layout.ts';
import { actionLabel, cardLabel, IMPACT_LABEL, OUTSIDE_NAME, problemCause, problemCount, problemFlag, problemLabel, problemsOn, screenName, short, untried, type ScreenMark } from './model.ts';
import { ScreenPanel } from './ScreenPanel.tsx';

export interface ScreenGraphViewProps {
  /** 바뀌면(다른 객체면) 자리를 새로 잡는다 */
  graph: ScreenGraph;
  /** 화면 그림의 주소. 없으면 undefined */
  imageUrl(screen: GraphScreen): string | undefined;
  /** 화면 id → 테스트 결과·변경 영향·재검증 */
  marks?: Readonly<Record<string, ScreenMark>>;
  selected?: string | undefined;
  onSelect(screen: string | undefined): void;
  /** 고른 화면의 상세 위쪽에 앱이 넣는 것(Studio 의 '여기서 세션 시작') */
  renderActions?(screen: GraphScreen): ReactNode;
  /** 오류(graph.problems 의 번째)가 난 순간의 기록. 주지 않으면 기록을 여는 자리가 없다 */
  loadLog?(problem: number): Promise<string | null>;
  /** 결과 링크. 없으면 보통 링크 */
  renderLink?(href: string, children: ReactNode): ReactNode;
}

/** 이보다 덜 움직였으면 끈 것이 아니라 누른 것 */
const DRAG_MIN = 4;
const PAN_STEP = 60, MOVE_STEP = 20;

export function ScreenGraphView({ graph, imageUrl, marks = {}, selected, onSelect, renderActions, loadLog, renderLink = (href, children) => <a href={href}>{children}</a> }: ScreenGraphViewProps) {
  const [boxes, setBoxes] = useState<ReadonlyMap<string, Box>>(() => layoutGraph(graph));
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [showBack, setShowBack] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean }>(undefined);
  const arrow = `sg-${useId().replace(/\W/g, '')}`;
  const room = (): Room => [viewport.current?.clientWidth ?? 0, viewport.current?.clientHeight ?? 0];

  const tidy = useCallback(() => { const next = layoutGraph(graph); setBoxes(next); setView(fitView(next, ...room())); }, [graph]);
  useLayoutEffect(tidy, [tidy]);
  const chosen = graph.screens.find((s) => s.id === selected);
  const last = useRef<{ graph: ScreenGraph; open: boolean }>(undefined);
  /** 상세가 열릴 때 줄였으면 그 전과 후. 닫을 때 그대로면 되돌린다 */
  const shrunk = useRef<{ from: View; to: View }>(undefined);
  useLayoutEffect(() => {
    const open = chosen !== undefined, was = last.current?.graph === graph ? last.current.open : undefined; // 그래프가 바뀌었으면 방금 자리를 새로 잡았다
    last.current = { graph, open };
    if (was === false && open) {
      const main = viewport.current!.parentElement!; // 상세가 없을 때 지도가 차지하던 자리
      const to = narrow(view, boxes, [main.clientWidth, main.clientHeight], room());
      if (to !== view) { shrunk.current = { from: view, to }; setView(to); }
    } else if (!open || was === undefined) {
      const s = shrunk.current;
      shrunk.current = undefined;
      if (s && was && s.to === view) setView(s.from);
    }
    // 이동 목록·링크로 고른 화면이면 보이는 곳으로
    const box = selected && boxes.get(selected);
    if (box) setView((v) => reveal(v, box, ...room()));
    /* 카드를 끌 때는 따라가지 않는다 */
  }, [selected, graph]);
  // React 의 onWheel 은 passive 라 페이지가 함께 스크롤된다
  useEffect(() => {
    const el = viewport.current!;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const id = (e.target as Element).closest<HTMLElement>('[data-screen]')?.dataset.screen;
    const box = id ? boxes.get(id) : undefined;
    drag.current = { ...(id && box ? { id, ox: box.x, oy: box.y } : { ox: view.x, oy: view.y }), sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_MIN) return;
      d.moved = true;
      viewport.current?.setPointerCapture?.(e.pointerId); // 누르기만 했을 때 잡으면 카드가 click 을 받지 못한다
    }
    if (d.id) { const { id } = d; setBoxes((all) => new Map(all).set(id, { ...all.get(id)!, x: d.ox + dx / view.k, y: d.oy + dy / view.k })); }
    else setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
  };
  const onClick = (e: { target: EventTarget }): void => {
    if (drag.current?.moved) return; // 끌기를 마친 것
    const id = (e.target as Element).closest<HTMLElement>('[data-screen]')?.dataset.screen;
    onSelect(id === OUTSIDE_APP ? undefined : id);
  };
  const zoom = (factor: number): void => { const [w, h] = room(); setView((v) => zoomAt(v, factor, w / 2, h / 2)); };
  const onKeyDown = (e: KeyboardEvent): void => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const id = (e.target as HTMLElement).dataset?.screen;
    if (by && e.shiftKey && id) setBoxes((all) => { const b = all.get(id)!; return new Map(all).set(id, { ...b, x: b.x + by[0]! * MOVE_STEP, y: b.y + by[1]! * MOVE_STEP }); });
    else if (by) setView((v) => ({ ...v, x: v.x - by[0]! * PAN_STEP, y: v.y - by[1]! * PAN_STEP }));
    else if (e.key === '+' || e.key === '=') zoom(1.25);
    else if (e.key === '-') zoom(0.8);
    else if (e.key === '0') setView(fitView(boxes, ...room()));
    else return;
    e.preventDefault();
  };
  /** 키보드로 옮겨 간 카드를 보이게. 마우스로 누를 때 움직이면 다른 것이 눌린다 */
  const onFocus = (e: { target: EventTarget }): void => {
    const el = e.target as HTMLElement, box = el.dataset?.screen ? boxes.get(el.dataset.screen) : undefined;
    if (box && !drag.current) setView((v) => reveal(v, box, ...room()));
  };
  const close = (): void => {
    const card = selected && root.current?.querySelector<HTMLElement>(`[data-screen="${selected}"]`);
    onSelect(undefined);
    if (card) card.focus();
  };

  const lines = useMemo(() => linesOf(graph, boxes, { showBack, selected }), [graph, boxes, showBack, selected]);
  const outside = boxes.get(OUTSIDE_APP);
  const problems = graph.problems ?? [];
  const flags = useMemo(() => new Map(graph.screens.map((s) => { const on = problemsOn(graph, s.id); return [s.id, { text: problemFlag(on), guess: on.every(isGuess) }]; })), [graph]);
  return (
    <div className="sg" ref={root} onKeyDown={(e) => { if (e.key === 'Escape' && selected) close(); }}>
      <div className="sg-bar" role="toolbar" aria-label="그래프 보기">
        <span className="sg-count">화면 {graph.screens.length}개 · 이동 {graph.moves.length}개 · 조작 {graph.steps}회</span>
        {problems.length ? <button type="button" className="sg-problems-open" aria-expanded={showProblems} onClick={() => setShowProblems(!showProblems)}>{problemCount(problems)}</button> : null}
        <label><input type="checkbox" checked={showBack} onChange={(e) => setShowBack(e.target.checked)} /> 뒤로 가기 이동 표시</label>
        <button type="button" onClick={() => zoom(0.8)} aria-label="축소">−</button>
        <button type="button" onClick={() => zoom(1.25)} aria-label="확대">+</button>
        <button type="button" onClick={() => setView(fitView(boxes, ...room()))}>전체 보기</button>
        <button type="button" onClick={tidy}>자동 정렬</button>
      </div>
      {showProblems && problems.length ? (
        <ul className="sg-problems" aria-label="탐색하며 만난 오류">
          {problems.map((p, i) => {
            const text = <><span className={`sg-pill ${isGuess(p) ? 'sg-pill-guess' : 'sg-pill-bad'}`}>{problemLabel(p)}</span> {problemCause(graph, p)} <span className="sg-muted">{p.summary}</span></>, at = p.from ?? p.screen;
            return <li key={i}>{at ? <button type="button" className="sg-row" onClick={() => onSelect(at)}>{text}</button> : <span className="sg-row">{text}</span>}</li>;
          })}
        </ul>
      ) : null}
      <div className="sg-main">
        <div className="sg-viewport" ref={viewport} role="group" tabIndex={0} aria-label="화면 그래프. 화살표로 옮기고 + 와 - 로 확대·축소, 0 은 전체 보기. 카드에서 Shift 와 화살표는 카드를 옮긴다"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { setTimeout(() => { drag.current = undefined; }); /* click 이 먼저 온다 */ }} onPointerCancel={() => { drag.current = undefined; }} onClick={onClick} onKeyDown={onKeyDown} onFocus={onFocus}>
          <div className="sg-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            {/* 선은 눈으로 보는 것이고, 같은 내용이 상세의 '나가는·들어오는 이동' 에 글로 있다 */}
            <svg className="sg-lines" aria-hidden="true">
              <defs>
                {['', '-on'].map((on) => <marker key={on} id={arrow + on} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className={`sg-arrow${on}`} /></marker>)}
              </defs>
              {lines.map((l, i) => <path key={i} d={l.d} data-move={`${l.move.from}>${l.move.to}`} className={`sg-line${l.back ? ' sg-line-back' : ''}${l.on ? ' sg-line-on' : ''}`} markerEnd={`url(#${arrow}${l.on ? '-on' : ''})`} />)}
              {lines.map((l, i) => <text key={i} x={l.label[0]} y={l.label[1]} textAnchor="middle" className={`sg-line-label${l.on ? ' sg-line-label-on' : ''}`}>{short(actionLabel(l.action))}</text>)}
            </svg>
            {graph.screens.map((s) => <Card key={s.id} screen={s} box={boxes.get(s.id)!} root={s.id === graph.root} selected={s.id === selected} mark={marks[s.id]} problem={flags.get(s.id)?.text ?? ''} guess={flags.get(s.id)?.guess ?? false} image={imageUrl(s)} />)}
            {outside ? <div className="sg-card sg-outside" data-screen={OUTSIDE_APP} style={at(outside)}><div className="sg-name">{OUTSIDE_NAME}</div><div className="sg-sub">브라우저, 공유, 홈 화면</div></div> : null}
          </div>
        </div>
        {chosen ? <ScreenPanel graph={graph} screen={chosen} mark={marks[chosen.id]} image={imageUrl(chosen)} onSelect={onSelect} onClose={close} renderLink={renderLink} actions={renderActions?.(chosen)} loadLog={loadLog} /> : null}
      </div>
    </div>
  );
}

const at = (b: Box) => ({ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h });

const Card = memo(function Card({ screen: s, box, root, selected, mark, problem, guess, image }: { screen: GraphScreen; box: Box | undefined; root: boolean; selected: boolean; mark: ScreenMark | undefined; /** 이 화면의 오류(없으면 빈 글) */ problem: string; /** 모두 짐작인가 */ guess: boolean; image: string | undefined }) {
  if (!box) return null; // 그래프가 막 바뀌어 자리를 잡기 전
  const left = untried(s).length;
  const cls = ['sg-card', root && 'sg-root', selected && 'sg-selected', mark?.result && `sg-result-${mark.result.state}`, mark?.impact && `sg-impact-${mark.impact.level}`, mark?.compare && `sg-compare-${mark.compare.tone}`, problem && (guess ? 'sg-doubt' : 'sg-broken')].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} data-screen={s.id} aria-pressed={selected} aria-label={cardLabel(s, root, mark, problem)} style={at(box)}>
      <span className="sg-id">{root ? '시작' : s.id}</span>
      {mark?.impact ? <span className="sg-flag sg-flag-impact">변경 영향 {IMPACT_LABEL[mark.impact.level]}</span> : null}
      {mark?.compare ? <span className="sg-flag sg-flag-compare">{mark.compare.label}</span> : null}
      {mark?.result ? <span className="sg-flag sg-flag-result">{mark.result.label}</span> : null}
      {problem ? <span className="sg-flag sg-flag-problem">{problem}</span> : null}
      <Shot image={image} height={shotHeight(s)} />
      <span className="sg-name">{screenName(s)}</span>
      <span className="sg-sub">{s.loading ? '로딩 중 기록 · ' : ''}방문 {s.visits}회{left ? <> · <span className="sg-todo">미시도 {left}{s.outOfReach ? '(지금은 할 수 없음)' : ''}</span></> : null}</span>
    </button>
  );
});

function Shot({ image, height }: { image: string | undefined; height: number }) {
  const [broken, setBroken] = useState<string>();
  if (!height) return null;
  return image && image !== broken ? <img className="sg-shot" src={image} alt="" loading="lazy" draggable={false} style={{ height }} onError={() => setBroken(image)} /> : <span className="sg-shot sg-no-shot" style={{ height }}>그림 없음</span>;
}
