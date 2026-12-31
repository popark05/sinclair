// 화면 흐름에 보일 이름. 기록의 제목(title)이 화면을 말해 주지 않거나('본문 바로가기' 링크, 그림 파일 이름, 진행률) 이 화면의 것이 아니면(상표, 다른 탭, 읽을 글) 화면에 적힌 머리글이나 눌러서 온 버튼의 이름을 쓴다.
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
/** 역할 이름만 적힌 것. 이름 없는 그림 버튼은 이렇게 읽힌다 */
const ROLE_NAME = /^(button|link|image|img|icon|view|group|text|tab|list|item|checkbox|unlabell?ed|undefined|null|버튼|링크|이미지|그림|아이콘)$/i;
/** 볼 때마다 바뀌는 값: 45%, 3 / 10, 72°F, 12:30, 켜짐, 불러오는 중. '404' 같은 번호만은 제목일 수 있다 */
const VALUE = /^[-+]?\d[\d.,]*\s?(%|퍼센트|°\s?[cf]?|km|mi|kwh|mph)$|^\d+\s?(\/|of)\s?\d+$|^\d{1,2}:\d{2}(:\d{2})?(\s?[ap]m)?$|^(on|off|loading|켜짐|꺼짐|로딩 ?중|불러오는 ?중)(\.{3}|…)?$/i;
/** 화면을 말해 주지 않는 글자인가 */
export const saysNothing = (t: string): boolean => { const s = t.trim(); return !/[\p{L}\p{N}]/u.test(s) || SKIP_LINK.test(s) || ROLE_NAME.test(s) || VALUE.test(s) || /^(©|copyright\b)/i.test(s) || isFileName(s); };
/** 제목 앞에 붙은 화면 번호나 코드: 'ACC_010 내 정보', '[M-12] 내 정보' */
const withoutCode = (t: string): string => t.trim().replace(/^(?:\[[A-Z0-9_.-]*\d[A-Z0-9_.-]*\]|(?=[A-Z0-9_]*_)[A-Z0-9_]{3,})[\s:.-]+(?=\S)/, '');
/** 무엇이 열리는지 말하지 않는 버튼 */
const PLAIN_ACT = /^(닫기|확인|취소|다음|이전|완료|저장|계속|건너뛰기|더 ?보기|자세히( 보기)?|예|네|아니요|허용|close|ok(ay)?|cancel|next|done|save|continue|skip|more|view more|see (more|all)|learn more|submit|yes|no|allow|got it|x)$/i;
/** 제목이 아니라 읽을 글: 문장으로 끝난다 */
const isSentence = (t: string): boolean => /[.!。]$|(니다|[어아여해려워돼예세까네]요)[.!?]?$/.test(t.trim());

const MAX_TITLE = 40;
/** 이만큼의 화면에 똑같이 적혀 있으면 상표나 머리글이다 */
const REPEATED = 3;
/** 제목은 화면의 위쪽에 있다 */
const TITLE_AREA = 0.4;
type Rect = NonNullable<GraphElement['rect']>;
const wordOf = (e: GraphElement): string => (e.name || e.text || '').trim();
const isPlain = (e: GraphElement): boolean => !e.does?.length && !e.states?.selected;
const isWord = (e: GraphElement): boolean => isPlain(e) && (e.role === 'heading' || e.text !== undefined);
const holds = (a: Rect, b: Rect): boolean => a.x <= b.x && a.y <= b.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** 화면에 적힌 글자 가운데 제목으로 볼 것을 위에서부터. 버튼과 입력칸 안의 글자는 뺀다 */
function writtenTitles(s: GraphScreen, isCommon: (word: string) => boolean): { headings: string[]; words: string[] } {
  const buttons = new Set(s.actions.map((a) => a.label.trim())), controls = s.elements.flatMap((e) => (e.does?.some((d) => d !== 'scroll') && e.rect ? [e.rect] : []));
  const top = (e: GraphElement): number => e.rect?.y ?? Number.MAX_SAFE_INTEGER;
  const all = s.elements.filter((e) => {
    const t = wordOf(e), r = e.rect;
    return isWord(e) && /\p{L}/u.test(t) && [...t].length <= MAX_TITLE && !saysNothing(t) && !buttons.has(t) && !isCommon(t) && !(r && controls.some((c) => holds(c, r)));
  }).toSorted((a, b) => top(a) - top(b));
  return {
    headings: all.filter((e) => e.role === 'heading').map(wordOf),
    words: all.filter((e) => e.role !== 'heading' && !isSentence(wordOf(e)) && !!e.rect && !!s.size?.height && e.rect.y < s.size.height * TITLE_AREA).map(wordOf),
  };
}

function build(graph: ScreenGraph): Map<string, ShownName> {
  const first = firstMoves(graph), screens = new Map(graph.screens.map((s) => [s.id, s]));
  /** 글자 → 그 글자가 적힌 화면과 자리 */
  const written = new Map<string, Array<{ s: GraphScreen; rect: Rect | undefined }>>(), locations = new Map<string, Set<string>>();
  for (const s of graph.screens) {
    locations.set(s.title, (locations.get(s.title) ?? new Set()).add(s.location ?? ''));
    for (const e of s.elements) if (isWord(e)) { const w = wordOf(e), at = written.get(w); if (at) at.push({ s, rect: e.rect }); else written.set(w, [{ s, rect: e.rect }]); }
  }
  const isCommon = (word: string): boolean => new Set(written.get(word)?.map((x) => x.s.id)).size >= REPEATED;
  const pressed = (id: string): string | undefined => { const m = first.get(id), a = m?.action === undefined ? undefined : screens.get(m.from)?.actions.find((x) => x.id === m.action); return a && a.tool === 'tap' && !saysNothing(a.label) ? actionLabel(a) : undefined; };
  /** 눌러서 온 버튼이 이 화면의 이름이 될 만한가 */
  const opener = (id: string): string | undefined => { const by = pressed(id); return by && !PLAIN_ACT.test(by.trim()) && !isSentence(by) && [...by].length <= MAX_TITLE ? by : undefined; };
  /**
   * 뜻은 있지만 이 화면의 제목이 아닌 것 같은 글자인가. 누른 버튼이나 고른 탭과 같은 이름이면 제목이 맞다.
   * 다른 제목의 여러 화면에서도 같은 자리에 있는 것(상표, 고르지 않은 탭), 주소가 다른 여러 화면의 제목인 것(사이트 이름), 버튼·입력칸의 글, 읽을 글, 아래쪽의 글, 주소의 토막
   */
  const isDoubtful = (s: GraphScreen, t: string): boolean => {
    const by = pressed(s.id);
    if ((by && same(by, t)) || s.elements.some((e) => e.states?.selected && same(wordOf(e), t))) return false;
    if ((locations.get(t)?.size ?? 0) >= REPEATED) return true;
    const here = s.elements.filter((e) => wordOf(e) === t), plain = here.filter(isPlain);
    if (!here.length) return !!s.location && s.location.split('/').filter(Boolean).at(-1) === t;
    const near = Math.max(8, (s.size?.height ?? 0) * 0.01);
    const elsewhere = new Set((written.get(t) ?? []).flatMap((x) => (x.s.title !== t && x.rect && plain.some((e) => e.rect && Math.abs(e.rect.x - x.rect!.x) <= near && Math.abs(e.rect.y - x.rect!.y) <= near) ? [x.s.id] : [])));
    if (elsewhere.size >= REPEATED) return true;
    if (plain.some((e) => e.role === 'heading')) return false;
    const fields = s.elements.flatMap((e) => (e.does?.some((d) => d !== 'scroll') && e.rect ? [e.rect] : [])), free = plain.filter((e) => !e.rect || !fields.some((f) => holds(f, e.rect!)));
    return !free.length || isSentence(t) || free.every((e) => !!e.rect && !!s.size?.height && e.rect.y >= s.size.height * TITLE_AREA);
  };
  const names = new Map<string, string>();
  const named = (s: GraphScreen): string => {
    // 글자가 하나도 없는 화면의 제목은 'screen' 으로 적힌다
    const titles = [s.title, ...otherTitles(s)].filter((t) => !saysNothing(t) && (t !== 'screen' || s.elements.some((e) => wordOf(e) === t)));
    const sure = titles.find((t) => !isDoubtful(s, t)), rest = titles.length > 1 ? ` 외 ${titles.length - 1}개` : '';
    if (sure) return withoutCode(sure) + rest;
    // 시작 화면은 앱이나 사이트의 이름이 제목이어도 된다
    if (titles[0] && s.id === graph.root) return withoutCode(titles[0]) + rest;
    const { headings, words } = writtenTitles(s, isCommon), by = opener(s.id);
    const found = headings[0] ?? (titles[0] ? by : words[0] ?? by);
    if (found) return withoutCode(found);
    if (titles[0]) return withoutCode(titles[0]) + rest;
    const from = first.get(s.id)?.from, act = pressed(s.id);
    if (act) return `‘${act}’ 누른 뒤`;
    return from === undefined ? s.title || s.id : `${nameOf(from)} 다음 화면`;
  };
  const nameOf = (id: string): string => { let n = names.get(id); if (n === undefined) names.set(id, n = named(screens.get(id)!)); return n; };
  const count = new Map<string, number>();
  for (const s of graph.screens) { const n = nameOf(s.id); count.set(n, (count.get(n) ?? 0) + 1); }
  return new Map(graph.screens.map(({ id }): [string, ShownName] => {
    const name = nameOf(id);
    if (count.get(name) === 1 || id === graph.root) return [id, { name }];
    const by = pressed(id), parent = first.get(id)?.from, before = parent === undefined ? undefined : nameOf(parent);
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
