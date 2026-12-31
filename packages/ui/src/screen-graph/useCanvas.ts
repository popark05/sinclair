// 끌고 확대하는 자리: 지도(ScreenMap)와 Console 의 그래프(ScreenGraphView)가 같은 조작을 쓴다. 카드는 data-screen 을 가진 요소다.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fitView, reveal, zoomAt, type Boxes, type Room, type View } from './layout.ts';

/** 이보다 덜 움직였으면 끈 것이 아니라 누른 것 */
const DRAG_MIN = 4;
const PAN_STEP = 60, MOVE_STEP = 20;
const cardAt = (t: EventTarget): string | undefined => (t as Element).closest<HTMLElement>('[data-screen]')?.dataset.screen;

export interface CanvasOptions {
  boxes: Boxes;
  /** 카드를 끌거나 Shift 와 화살표로 옮긴다. 없으면 카드를 끌어도 지도가 움직인다 */
  onMove?: (id: string, to: { x: number; y: number }) => void;
  /** 카드(없으면 빈 곳)를 누름 */
  onPress: (id: string | undefined) => void;
  /** '전체 보기' 의 보기. 기본은 모두 보이게 */
  fit?: (boxes: Boxes, room: Room) => View;
}

export function useCanvas({ boxes, onMove, onPress, fit = (b, [w, h]) => fitView(b, w, h) }: CanvasOptions) {
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const viewport = useRef<HTMLDivElement>(null);
  /** 사람이 옮기거나 확대했다: 그 뒤로는 저절로 다시 맞추지 않는다 */
  const touched = useRef(false);
  const drag = useRef<{ id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean }>(undefined);
  const room = useCallback((): Room => [viewport.current?.clientWidth ?? 0, viewport.current?.clientHeight ?? 0], []);

  // React 의 onWheel 은 passive 라 페이지가 함께 스크롤된다
  useEffect(() => {
    const el = viewport.current!;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      touched.current = true;
      const r = el.getBoundingClientRect();
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const fitAll = (): void => { touched.current = false; setView(fit(boxes, room())); };
  const zoom = (factor: number): void => { touched.current = true; const [w, h] = room(); setView((v) => zoomAt(v, factor, w / 2, h / 2)); };
  const handlers = {
    onPointerDown(e: PointerEvent<HTMLDivElement>): void {
      if (e.button !== 0) return;
      const id = onMove && cardAt(e.target), box = id ? boxes.get(id) : undefined;
      drag.current = { ...(id && box ? { id, ox: box.x, oy: box.y } : { ox: view.x, oy: view.y }), sx: e.clientX, sy: e.clientY, moved: false };
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>): void {
      const d = drag.current;
      if (!d || !(e.buttons & 1)) return;
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_MIN) return;
        d.moved = true;
        viewport.current?.setPointerCapture?.(e.pointerId); // 누르기만 했을 때 잡으면 카드가 click 을 받지 못한다
      }
      if (d.id) onMove!(d.id, { x: d.ox + dx / view.k, y: d.oy + dy / view.k });
      else { touched.current = true; setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy })); }
    },
    onPointerUp(): void { setTimeout(() => { drag.current = undefined; }); /* click 이 먼저 온다 */ },
    onPointerCancel(): void { drag.current = undefined; },
    onClick(e: { target: EventTarget }): void { if (!drag.current?.moved /* 끌기를 마친 것 */) onPress(cardAt(e.target)); },
    onKeyDown(e: KeyboardEvent): void {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      const id = onMove && (e.target as HTMLElement).dataset?.screen;
      if (by && e.shiftKey && id) { const b = boxes.get(id)!; onMove!(id, { x: b.x + by[0]! * MOVE_STEP, y: b.y + by[1]! * MOVE_STEP }); }
      else if (by) { touched.current = true; setView((v) => ({ ...v, x: v.x - by[0]! * PAN_STEP, y: v.y - by[1]! * PAN_STEP })); }
      else if (e.key === '+' || e.key === '=') zoom(1.25);
      else if (e.key === '-') zoom(0.8);
      else if (e.key === '0') fitAll();
      else return;
      e.preventDefault();
    },
    /** 키보드로 옮겨 간 카드를 보이게. 마우스로 누를 때 움직이면 다른 것이 눌린다 */
    onFocus(e: { target: EventTarget }): void {
      const id = (e.target as HTMLElement).dataset?.screen, box = id ? boxes.get(id) : undefined;
      if (box && !drag.current) setView((v) => reveal(v, box, ...room()));
    },
  };
  return { view, setView, viewport, room, zoom, fitAll, touched, handlers };
}
