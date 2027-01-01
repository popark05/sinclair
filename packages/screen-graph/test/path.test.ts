// 화면까지 가는 길과 지금 화면 알아보기(path.ts).
import { describe, expect, it } from 'vitest';
import type { GraphElement, ScreenGraph, SemanticNode } from '@sinclair/protocol';
import { pathTo, placesOf, readScreenGraph, restartScreen, routeTo } from '../src/index.ts';
import { flatTree } from '../src/find.ts';
import { shopGraphText } from './shop.ts';
import { readerGraph, SCREENS, tabbedGraph, treeOf } from './reader.ts';

const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('\n'));
const graph: ScreenGraph = read.value;
const titled = (t: string) => graph.screens.find((s) => s.title === t)!;

describe('pathTo', () => {
  it('떠나는 화면을 바꿀 수 있고, 다시 띄우면 뜨는 화면은 기록에서 안다', () => {
    expect(restartScreen(graph)).toBe(titled('오늘의 상품').id);
    expect(restartScreen({ ...graph, history: graph.history.slice(0, 1) })).toBe(graph.root);
    const steps = (from?: string) => { const r = pathTo(graph, titled('내 정보').id, from ? { from } : {}); return r.ok ? r.path.steps.map((s) => s.label) : r.reason; };
    expect(steps()).toEqual(['여행', '요리', '운동', '완료', '내 정보']);
    expect(steps(restartScreen(graph))).toEqual(['내 정보']);
  });

  it('누르지 않을 버튼은 돌아가고, 돌아갈 길이 없으면 까닭을 말한다(이름 전체, 대소문자 무시)', () => {
    const g: ScreenGraph = { ...graph, screens: graph.screens.map((s) => ({ ...s, actions: s.actions.map((a) => (a.label === '내 정보' ? { ...a, label: 'My Page' } : a)) })) };
    const orders = titled('주문 내역').id, from = restartScreen(g);
    expect(pathTo(g, orders, { from, avoid: ['my'] }).ok).toBe(true);
    expect(pathTo(g, orders, { from, avoid: [' my page '] })).toMatchObject({ ok: false, reason: expect.stringContaining('누르지 않을 버튼') });
    // 미리 해 두는 조작(고르기)도 누르는 것이다
    expect(pathTo(graph, titled('오늘의 상품').id, { avoid: ['요리'] })).toEqual({ ok: false, reason: '누르지 않을 버튼을 눌러야만 갈 수 있음: 요리' });
    expect(routeTo(graph, orders)).toHaveLength(3);
  });
});

/** 기록한 요소들을 기기가 주는 트리처럼: 버튼 자리 안의 글자는 그 버튼의 자식이다 */
function treeAt(elements: readonly GraphElement[]): SemanticNode {
  const flat = flatTree(elements).children!, inside = (o: GraphElement, i: GraphElement): boolean => o !== i && !!o.rect && !!i.rect && o.rect.x <= i.rect.x && o.rect.y <= i.rect.y && i.rect.x + i.rect.width <= o.rect.x + o.rect.width && i.rect.y + i.rect.height <= o.rect.y + o.rect.height;
  const isControl = (e: GraphElement): boolean => !!e.states?.selected || !!e.does?.includes('tap');
  const owner = elements.map((e) => (isControl(e) ? -1 : elements.findIndex((o) => isControl(o) && inside(o, e))));
  return { ref: 'root', role: 'root', children: flat.flatMap((n, i) => (owner[i]! >= 0 ? [] : [{ ...n, children: flat.filter((_, j) => owner[j] === i) }])) };
}

describe('placesOf', () => {
  const places = placesOf(graph);
  it('기록된 화면은 모두 자기 자신으로 알아본다', () => {
    for (const s of graph.screens) {
      const root = treeAt(s.elements);
      expect([places.nearest(root)?.id, places.isAt(root, s.id)], s.title).toEqual([s.id, true]);
      expect(graph.screens.filter((o) => places.isAt(root, o.id)).map((o) => o.title), s.title).toEqual([s.title]);
    }
  });
  it('요소 하나가 없어도 그 화면이고, 모르는 화면은 어느 것도 아니다', () => {
    for (const s of graph.screens.filter((x) => x.elements.length > 4)) for (let i = 0; i < s.elements.length; i++) expect(places.isAt(treeAt(s.elements.filter((_, j) => j !== i)), s.id), `${s.title} - ${s.elements[i]!.key}`).toBe(true);
    const unknown: SemanticNode = { ref: 'r', role: 'root', children: [{ ref: 'a', role: 'text', text: '처음 보는 화면' }] };
    expect(places.nearest(unknown)).toBeUndefined();
    expect(places.isAt(unknown, graph.root)).toBe(false);
  });
});

// 실기 iPhone 에서 도넛의 메뉴를 열어 둔 화면을, 앱과 이름이 같은 'Food Truck' 화면으로 봤다: 트리의 맨 바깥 노드에는 앱의 이름이 적혀 있다
it('맨 바깥 노드에 적힌 앱의 이름은 화면의 글자로 치지 않는다', () => {
  const shelf = titled('오늘의 상품'), unknown: SemanticNode = { ref: 'r', role: 'root', name: shelf.title, children: [{ ref: 'a', role: 'button', name: '처음 보는 버튼' }, { ref: 'b', role: 'button', name: '또 다른 버튼' }] };
  expect(placesOf(graph).nearest(unknown)).toBeUndefined();
});

// 실기에서 '서재' 에 있는데 첫 화면으로 보아 멈췄다: 탭 이름이 제목이라 제목을 확인에서 빼고, 담아 둔 것이 없어 버튼이 줄자 버튼 몇 개가 같은 첫 화면이 이겼다
describe('같은 버튼을 나눠 가진 화면들(탭 이름이 제목인 앱)', () => {
  const g = readerGraph();
  const places = placesOf(g);
  const at = (elements: Parameters<typeof treeOf>[0]) => { const root = treeOf(elements); return g.screens.filter((s) => places.isAt(root, s.id)).map((s) => s.id); };

  it('내용이 달라져도 제목과 고른 탭으로 알아본다', () => {
    expect(places.nearest(treeOf(SCREENS.shelfEmpty))?.title).toBe('서재');
    expect(at(SCREENS.shelfEmpty)).toEqual(['s2', 's4']);
    expect(at(SCREENS.explore)).toEqual(['s1']);
    expect(at(SCREENS.topics)).toEqual(['s5']);
    expect(at(SCREENS.search)).toEqual(['s3']);
  });

  it('넘어오는 도중에 기록돼 앞 화면의 것이 섞인 화면은, 그것을 뺀 화면과 같은 곳이다', () => {
    expect(at(SCREENS.shelf)).toEqual(['s2', 's4']);
    // 앞 화면의 것이 아닌 버튼이 더 있으면 다른 화면이다(담은 것이 있는 장바구니와 빈 장바구니)
    const own = readerGraph();
    const s4 = own.screens.find((s) => s.id === 's4')!;
    s4.elements.push({ key: '|button|주문하기', role: 'button', name: '주문하기', does: ['tap'], find: { role: 'button', name: '주문하기', exact: true } });
    expect(placesOf(own).isAt(treeOf(SCREENS.shelf), 's4')).toBe(false);
  });

  it('껐다 켜는 조작은 필요할 때만 하는 준비로 두고, 이름 없는 버튼은 어디로 가는지로 부른다', () => {
    const steps = (id: string) => { const r = pathTo(g, id); if (!r.ok) throw new Error(r.reason); return r.path.steps; };
    expect(steps('s7').map((s) => [s.label, s.tool, s.setup])).toEqual([['주제', 'tap', undefined], ['과학', 'tap', undefined], ['담기 취소', 'tap', 'ready'], ['담기', 'tap', 'ready'], ['소설 고르기', 'scrollIntoView', undefined], ['소설 고르기', 'tap', undefined]]);
    const nameless = { ...g, moves: g.moves.filter((m) => m.from !== 's2') }; // 검색 화면으로 가는 길이 이름 없는 버튼뿐
    const r = pathTo({ ...nameless, moves: nameless.moves.filter((m) => m.action !== 'tap:|button|검색') }, 's3');
    expect(r.ok && r.path.steps.map((s) => s.label)).toEqual(['주제', "이름 없는 버튼('최근 검색어'로 감)"]);
  });

  it('앞서 연 화면에 따라 가는 곳이 달라지는 탭은, 조작이 더 많아도 다른 길이 있으면 쓰지 않는다', () => {
    const g9 = tabbedGraph();
    const labels = (graph: ScreenGraph) => { const r = pathTo(graph, 's9'); return r.ok ? r.path.steps.map((s) => s.label) : r.reason; };
    expect(labels(g9)).toEqual(['주제', '역사', '고대', '중세', '근대', '인물 보기']);
    // 그 길뿐이면 그 길로라도 간다
    expect(labels({ ...g9, moves: g9.moves.filter((m) => !m.action.endsWith('인물 보기')) })).toEqual(['주제', '역사', '둘러보기']);
  });

  it("그림에만 '뒤로' 라고 적힌 이름 없는 버튼도, 온 곳으로 돌아갈 뿐이라 다른 길이 있으면 쓰지 않는다", () => {
    const back = readerGraph();
    const s3 = back.screens.find((s) => s.id === 's3')!;
    const rect = { x: 0, y: 900, width: 100, height: 100 }, find = { role: 'button', near: { label: '검색', up: 1, offset: -1 } };
    s3.elements.push({ key: '|button|#9', role: 'button', does: ['tap'], rect, find }, { key: '|image|뒤로 가기', role: 'image', name: '뒤로 가기', rect: { x: 20, y: 920, width: 60, height: 60 } });
    s3.actions.push({ id: 'tap:|button|#9', tool: 'tap', label: 'button', element: '|button|#9', find });
    const plain = { role: 'button', name: '모음집', exact: true };
    for (const [from, to, action] of [['s6', 's8', 'tap:|button|모음집'], ['s3', 's8', 'tap:|button|#9']] as const) back.moves.push({ from, to, action, count: 1 });
    const s6 = back.screens.find((s) => s.id === 's6')!;
    s6.elements.push({ key: '|button|모음집', role: 'button', name: '모음집', does: ['tap'], find: plain });
    s6.actions.push({ id: 'tap:|button|모음집', tool: 'tap', label: '모음집', element: '|button|모음집', find: plain });
    back.screens.push({ ...back.screens[6]!, id: 's8', title: '모음집', elements: [{ key: '|text|모음집', role: 'text', text: '모음집', find: { text: '모음집', exact: true } }], actions: [] });
    const r = pathTo({ ...back, moves: back.moves.filter((m) => m.to !== 's8' || m.from === 's3') }, 's8');
    expect(r.ok && r.path.steps.at(-1)!.move!.from).toBe('s3'); // 그 길뿐이면 그 길로라도 간다
    const other = pathTo(back, 's8');
    expect(other.ok && other.path.steps.at(-1)!.move!.from).toBe('s6');
  });

  it('지나지 않을 이동을 빼고 다시 찾는다', () => {
    const first = pathTo(g, 's3');
    if (!first.ok) throw new Error(first.reason);
    const move = first.path.steps.at(-1)!.move!;
    expect(move).toEqual({ from: 's2', action: 'tap:|button|검색' });
    const other = pathTo(g, 's3', { without: [move] });
    expect(other.ok && other.path.steps.map((s) => s.label)).toEqual(['주제', "이름 없는 버튼('최근 검색어'로 감)"]);
    expect(pathTo(g, 's3', { without: [move, { from: 's1', action: 'tap:|tab|주제' }] }).ok).toBe(false);
  });

  it('화면을 하나 더 지나도 준비 조작이 없는 길로 간다', () => {
    const long = readerGraph();
    const link = (from: string, to: string, name: string): void => {
      const find = { role: 'button', name, exact: true }, key = `|button|${name}`, s = long.screens.find((x) => x.id === from)!;
      s.elements.push({ key, role: 'button', name, does: ['tap'], find });
      s.actions.push({ id: `tap:${key}`, tool: 'tap', label: name, element: key, find });
      long.moves.push({ from, to, action: `tap:${key}`, count: 1 });
    };
    long.screens.push({ ...long.screens[6]!, id: 's8', title: '모음집', elements: [], actions: [] });
    link('s3', 's8', '모음집'); // 서재 → 검색 → 모음집 → 소설: 네 번 누르지만 껐다 켤 것이 없다
    link('s8', 's7', '소설 모음');
    const r = pathTo(long, 's7');
    expect(r.ok && r.path.steps.map((s) => s.label)).toEqual(['서재', '검색', '모음집', '소설 모음']);
  });
});

// 실기의 앱 안 웹 페이지에서, 메뉴를 연 화면에 도착했는데 메뉴 뒤의 페이지로 보아 멈췄다: 문서 제목은 메뉴가 덮어도 트리에 남고, 메뉴 화면의 제목은 여러 화면에 같이 있는 '본문으로' 였다
describe('페이지를 덮는 메뉴(앱 안의 웹)', () => {
  const FULL = { x: 0, y: 0, width: 400, height: 800 };
  const row = (i: number) => ({ x: 0, y: 40 + i * 40, width: 400, height: 30 });
  const page = (title: string): GraphElement => ({ key: `|webview|${title}`, role: 'webview', text: title, rect: FULL, does: ['scroll'] });
  const skip: GraphElement = { key: '|text|본문으로', role: 'text', text: '본문으로', rect: { x: 0, y: 0, width: 80, height: 20 }, find: { text: '본문으로', exact: true } };
  const btn = (name: string, i: number, rect = row(i)): GraphElement => ({ key: `|button|${name}`, role: 'button', name, does: ['tap'], rect, find: { role: 'button', name, exact: true } });
  const some = (names: string[], from = 1): GraphElement[] => names.map((n, i) => btn(n, i + from));
  const TITLE = '한빛 자전거 새 모델';
  const back = [page(TITLE), skip, btn('메뉴 열기', 0), ...some(['시승 신청', '모델 보기', '가격표 받기', '매장 찾기'], 12)];
  const items = some(['전시장', '구매 안내', '오너 안내', '브랜드 이야기', '상담', '자주 묻는 질문']);
  /** 메뉴를 담은, 누를 수 있는 판이 페이지를 다 덮는다 */
  const panel: GraphElement = { key: 'menu|button|', role: 'button', testId: 'menu', does: ['tap'], rect: FULL, find: { testId: 'menu' } };
  const scr = (id: string, title: string, elements: GraphElement[]) => ({ id, title, depth: 1, visits: 1, fingerprints: [id], elements, actions: elements.filter((e) => e.does?.includes('tap')).map((e) => ({ id: `tap:${e.key}`, tool: 'tap' as const, label: e.name ?? 'menu', element: e.key, find: e.find! })), tried: [] });
  const build = (menu: GraphElement[]): ScreenGraph => ({
    schema: 'sg-1', app: { platform: 'android', id: 'com.example.bike' }, root: 's1', steps: 3, history: [{ launch: true, reset: false, arrived: 's1' }], moves: [],
    screens: [scr('s1', '본문으로', [page('한빛'), skip, ...some(['전기 자전거', '도심 자전거', '소식'])]), scr('s2', TITLE, back), scr('s3', '본문으로', menu), scr('s4', '본문으로', [page('모델 비교'), skip, ...some(['산악', '도로', '접이식', '비교하기'])])],
  });
  // 실기의 모양: 메뉴 화면의 기록에 뒤 페이지의 것이 모두 들어 있고, 이름 없는 버튼(막)이 페이지를 다 덮으며, 앞의 열 개는 두 화면이 같다
  const head = some(['새 소식', '모델', '구매', '이벤트', '고객 지원', '회사 소개', '채용', '약관', '문의', '사이트 맵'], 1);
  const long = [page('한빛'), { ...skip }, { key: `|heading|${TITLE}`, role: 'text', text: TITLE, rect: row(11), find: { text: TITLE, exact: true } }, btn('메뉴 열기', 0), ...head];
  const backdrop: GraphElement = { key: '|button|', role: 'button', does: ['tap'], rect: { ...FULL, y: 20, height: 780 } };
  const live = (elements: GraphElement[]): SemanticNode => ({ ref: 'r', role: 'root', rect: FULL, children: flatTree(elements).children!.map((n, i) => ({ ...n, rect: elements[i]!.rect! })) });
  const at = (g: ScreenGraph, root: SemanticNode) => { const p = placesOf(g); return [p.nearest(root)?.id, ...g.screens.filter((s) => p.isAt(root, s.id)).map((s) => s.id)]; };
  const open = [...back.slice(0, 3), panel, ...items];

  it('메뉴 화면의 기록에 뒤 페이지가 통째로 들어 있어도, 열려 있으면 메뉴 화면만, 닫혀 있으면 뒤 페이지만 맞다', () => {
    const over = [long[0]!, backdrop, ...long.slice(1), ...items];
    const g = build(over);
    g.screens[1] = scr('s2', TITLE, long);
    g.screens[3] = scr('s4', '본문으로', [page('한빛'), backdrop, skip, btn('메뉴 열기', 0), ...head.slice(0, 5), { ...long[2]! }, ...some(['산악', '도로', '접이식', '비교하기'], 14)]);
    expect(at(g, live(over))).toEqual(['s3', 's3']);
    expect(at(g, live(long))).toEqual(['s2', 's2']);
    // 앞의 열 개 가운데 하나가 달라졌거나 불러오는 중이어도
    for (const e of [...head, ...items]) expect(at(g, live(over.filter((x) => x.key !== e.key))), e.key).toEqual(['s3', 's3']);
    for (const e of head) expect(at(g, live(long.filter((x) => x.key !== e.key))), e.key).toEqual(['s2', 's2']);
    // 막이 페이지를 감싼 트리로 와도 제목을 읽는다
    const wrapped = live(over);
    wrapped.children = [{ ...wrapped.children![1]!, children: wrapped.children!.filter((_, i) => i !== 1) }];
    expect(at(g, wrapped)).toEqual(['s3', 's3']);
  });

  it('메뉴 화면의 제목이 버튼 안에만 있어도, 이름 하나가 달라졌다고 다른 화면으로 보지 않는다', () => {
    // 건너뛰기 링크: 버튼과 그 안의 글자. 메뉴 화면에서는 이것이 제목이 된다
    const link = [btn('본문으로', 0, skip.rect!), { ...skip }];
    const title: GraphElement = { key: `|text|${TITLE}`, role: 'text', text: TITLE, rect: row(11), find: { text: TITLE, exact: true } };
    const page2 = [page('한빛'), ...link, btn('메뉴 열기', 0), ...head, title, ...some(['시승 신청', '모델 보기'], 14)];
    const over = [page2[0]!, backdrop, ...page2.slice(1), ...items];
    const g = build(over);
    g.screens[1] = scr('s2', TITLE, page2);
    // 같은 머리글을 가진 다른 화면. 머리글에 '이벤트' 가 없다
    g.screens[3] = scr('s4', '본문으로', [page('한빛'), backdrop, ...link, btn('메뉴 열기', 0), ...head.filter((e) => e.name !== '이벤트'), ...items.slice(0, 2), ...some(['산악', '도로', '접이식'], 14)]);
    const nested = (els: GraphElement[]): SemanticNode => { const r = live(els), i = els.findIndex((e) => e.name !== undefined && els[els.indexOf(e) + 1]?.key === skip.key); const [text] = r.children!.splice(i + 1, 1); r.children![i] = { ...r.children![i]!, children: [text!] }; return r; };
    expect(at(g, nested(over))).toEqual(['s3', 's3']);
    expect(at(g, nested(page2))).toEqual(['s2', 's2']);
    for (const e of over.filter((x) => x.name)) expect(at(g, nested(over.map((x) => (x.key === e.key ? { ...x, name: '바뀐 이름' } : x)))), e.key).toEqual(['s3', 's3']);
    for (const e of page2.filter((x) => x.name)) expect(at(g, nested(page2.map((x) => (x.key === e.key ? { ...x, name: '바뀐 이름' } : x)))), e.key).toEqual(['s2', 's2']);
    // 메뉴가 트리에서 먼저 오면 앞의 열 개가 메뉴의 것이다. 메뉴의 이름 둘이 달라져도 뒤의 페이지가 이기지 않는다
    const many = [...items, ...some(['시승', '중고 매장', '부품', '커뮤니티', '언어', '로그인'], 7)];
    const first = [page2[0]!, backdrop, ...link, btn('메뉴 열기', 0), ...many, ...page2.slice(4)], h = build(first);
    h.screens[1] = g.screens[1]!;
    expect(at(h, nested(first))).toEqual(['s3', 's3']);
    many.forEach((e, n) => expect(at(h, nested(first.map((x) => (x.key === e.key || x.key === many[(n + 1) % many.length]!.key ? { ...x, name: `바뀐 이름 ${x.name}` } : x)))), e.key).toEqual(['s3', 's3']));
  });

  it.each([
    ['판이 문서 제목의 자리까지 덮는다', open],
    ['문서 제목이 메뉴 화면의 기록에는 없다', [skip, btn('메뉴 열기', 0), ...items]],
  ])('메뉴를 연 화면은 메뉴 화면이고 뒤의 페이지가 아니다: %s', (_, menu) => {
    const g = build(menu);
    expect(at(g, live(open))).toEqual(['s3', 's3']);
    // 메뉴 아래로 뒤 페이지의 버튼이 조금 보여도 그렇다
    expect(at(g, live([...open, ...back.slice(3, 5)]))).toEqual(['s3', 's3']);
    // 메뉴의 버튼 하나가 달라져도 그렇다
    expect(at(g, live(open.filter((e) => e.name !== '상담')))).toEqual(['s3', 's3']);
    // 메뉴를 닫으면 뒤의 페이지다. 화면 밖이나 크기 없이 트리에 남은 메뉴는 열린 것이 아니다
    expect(at(g, live(back))).toEqual(['s2', 's2']);
    expect(at(g, live([...back, ...items.map((e) => ({ ...e, rect: { ...e.rect!, x: -400 } }))]))).toEqual(['s2', 's2']);
    expect(at(g, live([...back, ...items.map((e) => ({ ...e, rect: { ...e.rect!, height: 0 } }))]))).toEqual(['s2', 's2']);
  });
});
