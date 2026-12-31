// 화면 흐름에 보일 이름. 기록의 제목(title)이 화면을 말해 주지 않으면('본문 바로가기' 링크, 그림 파일 이름, 기호) 화면에 적힌 글자나 눌러서 온 버튼의 이름을 쓴다.
// 보이는 이름만 바꾼다: 기록의 title 은 탐색과 세션이 같은 화면인지 가릴 때 쓰므로 그대로 둔다. 순수 함수.
import type { GraphElement, GraphScreen, ScreenGraph } from '@sinclair/protocol';
import { firstMoves } from './map-layout.ts';
import { actionLabel, otherTitles } from './model.ts';

export interface ShownName { name: string; /** 같은 이름의 화면이 또 있을 때만: 어디서 왔는지 */ from?: string }

/** 본문이나 메뉴로 건너뛰는 링크. 웹 페이지의 맨 위에 숨어 있어 제목으로 잡히기 쉽다 */
const SKIP_LINK = /^(본문|주 ?메뉴|메뉴|콘텐츠|컨텐츠)(으로)? ?(바로 ?가기|건너뛰기)$|^(skip|go|jump) to (the )?(main |page )?(content|navigation|menu)$|^(ir|saltar) al (contenido|menú)( principal)?$|^(aller|passer) au (contenu|menu)( principal)?$/i;
const IMAGE_FILE = /\.(png|jpe?g|svg|webp|gif|avif)$/i;
/** 낱말을 - 나 _ 로 이은 그림 이름(main-logo-dark, hero_01). 'Wi-Fi' 나 'Sign-in' 은 아니다 */
const isFileName = (t: string): boolean => IMAGE_FILE.test(t) || (/^[\w.-]+$/.test(t) && (t.includes('_') || (t === t.toLowerCase() && ((t.match(/-/g)?.length ?? 0) >= 2 || /(^|-)(logo|icon|img|image|banner|hero|bg)(-|$)/.test(t)))));
/** 화면을 말해 주지 않는 글자인가 */
export const saysNothing = (t: string): boolean => { const s = t.trim(); return !/[\p{L}\p{N}]/u.test(s) || SKIP_LINK.test(s) || /^(©|copyright\b)/i.test(s) || isFileName(s); };

const MAX_TITLE = 40;
/** 이만큼의 화면에 똑같이 적혀 있으면 상표나 머리글이다 */
const REPEATED = 3;
/** 제목은 화면의 위쪽에 있다 */
const TITLE_AREA = 0.4;
const wordOf = (e: GraphElement): string => (e.name || e.text || '').trim();
const isWord = (e: GraphElement): boolean => !e.does?.length && !e.states?.selected && (e.role === 'heading' || e.text !== undefined);

/** 화면에 적힌 글자 가운데 제목으로 볼 것: 머리글이 먼저, 그다음 위쪽의 맨 위 글자 */
function writtenTitle(s: GraphScreen, repeated: (word: string) => boolean): string | undefined {
  const buttons = new Set(s.actions.map((a) => a.label.trim())), controls = s.elements.flatMap((e) => (e.does?.includes('tap') && e.rect ? [e.rect] : []));
  const words = s.elements.filter((e) => {
    const t = wordOf(e), r = e.rect;
    if (!isWord(e) || !/\p{L}/u.test(t) || [...t].length > MAX_TITLE || saysNothing(t) || buttons.has(t) || repeated(t)) return false;
    if (r && controls.some((c) => c.x <= r.x && c.y <= r.y && r.x + r.width <= c.x + c.width && r.y + r.height <= c.y + c.height)) return false;
    return e.role === 'heading' || (!!r && !!s.size?.height && r.y < s.size.height * TITLE_AREA);
  });
  const headings = words.filter((e) => e.role === 'heading'), y = (e: GraphElement): number => e.rect?.y ?? Number.MAX_SAFE_INTEGER;
  const top = (headings.length ? headings : words).reduce<GraphElement | undefined>((a, b) => (!a || y(b) < y(a) ? b : a), undefined);
  return top && wordOf(top);
}

function build(graph: ScreenGraph): Map<string, ShownName> {
  const first = firstMoves(graph), screens = new Map(graph.screens.map((s) => [s.id, s]));
  const seen = new Map<string, number>();
  let counted = false;
  // 고칠 이름이 있을 때만 센다
  const repeated = (word: string): boolean => {
    if (!counted) { counted = true; for (const s of graph.screens) for (const w of new Set(s.elements.filter(isWord).map(wordOf))) seen.set(w, (seen.get(w) ?? 0) + 1); }
    return (seen.get(word) ?? 0) >= REPEATED;
  };
  const pressed = (id: string): string | undefined => { const m = first.get(id), a = m?.action === undefined ? undefined : screens.get(m.from)?.actions.find((x) => x.id === m.action); return a && a.tool === 'tap' && !saysNothing(a.label) ? actionLabel(a) : undefined; };
  const named = (s: GraphScreen): string => {
    // 글자가 하나도 없는 화면의 제목은 'screen' 으로 적힌다
    const [title, ...others] = [s.title, ...otherTitles(s)].filter((t) => !saysNothing(t) && (t !== 'screen' || s.elements.some((e) => wordOf(e) === t)));
    if (title) return `${title}${others.length ? ` 외 ${others.length}개` : ''}`;
    return writtenTitle(s, repeated) ?? pressed(s.id) ?? (s.title || s.id);
  };
  const names = new Map(graph.screens.map((s) => [s.id, named(s)])), same = new Map<string, number>();
  for (const n of names.values()) same.set(n, (same.get(n) ?? 0) + 1);
  return new Map([...names].map(([id, name]): [string, ShownName] => {
    if (same.get(name) === 1 || id === graph.root) return [id, { name }];
    const by = pressed(id), parent = first.get(id)?.from, before = parent === undefined ? undefined : names.get(parent);
    const from = by && by !== name ? `‘${by}’에서` : before && before !== name ? `${before}에서` : undefined;
    return [id, { name, ...(from ? { from } : {}) }];
  }));
}

const made = new WeakMap<ScreenGraph, Map<string, ShownName>>();
/** 화면 id → 보일 이름. 같은 그래프면 한 번만 만든다 */
export function shownNames(graph: ScreenGraph): ReadonlyMap<string, ShownName> {
  let names = made.get(graph);
  if (!names) made.set(graph, names = build(graph));
  return names;
}
export const shownName = (graph: ScreenGraph, id: string): string => shownNames(graph).get(id)?.name ?? id;
