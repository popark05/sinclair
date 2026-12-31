import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runTests } from '@sinclair/runner';
import { locateInTree, screenOfTest, type GraphElement, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { flatTree } from '../src/find.ts';
import { GENERATED_MARK, graphId, placesOf, readScreenGraph, pathTo, routeTo, screenTests, type ScreenTestOptions } from '../src/index.ts';
import { readerGraph, ReaderEngine } from './reader.ts';
import { change, shop, ShopEngine, shopGraphText, type Shop } from './shop.ts';

const graphOf = (text = shopGraphText()): ScreenGraph => { const r = readScreenGraph(text); if (!r.ok) throw new Error(r.errors.join('\n')); return r.value; };
const idOf = (g: ScreenGraph, title: string): string => g.screens.find((s) => s.title === title)!.id;

// 만든 파일은 사용자의 테스트 폴더처럼 리포 밖에 두고, `@sinclair/runner` 는 node_modules 링크로 준다
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-'));
  fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
  fs.symlinkSync(fileURLToPath(new URL('../../runner', import.meta.url)), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function play(app: Shop, options: ScreenTestOptions = {}): Promise<{ engine: ShopEngine; passed: string[]; failed: Record<string, string> }> {
  const g = graphOf();
  const files = screenTests(g, options).tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
  const engine = new ShopEngine(app);
  const report = await runTests(files, { engine, timeoutMs: 300 });
  const title = (name: string): string => g.screens.find((s) => s.id === screenOfTest(name)?.screen)!.title;
  return { engine, passed: report.tests.filter((r) => r.result === 'passed').map((r) => title(r.name)), failed: Object.fromEntries(report.tests.filter((r) => r.result !== 'passed').map((r) => [title(r.name), r.error ?? ''])) };
}

const ALL = ['관심사 고르기', '오늘의 상품', '최근 검색어가 없어요', '린넨 셔츠', '찜한 상품', '내 정보', '알림 설정', '검색 결과', '주문 내역', '오픈소스 라이선스'];

describe('화면 그래프에서 만든 테스트(QA Factory 탐색기가 남긴 예시 상점 기록)', () => {
  it('같은 빌드에서는 모든 화면의 테스트가 통과한다', async () => {
    const r = await play(shop());
    expect(r.failed).toEqual({});
    expect(r.passed).toEqual(ALL);
    expect(r.engine.sessionCalls).toContain('reset');
  });

  it('문구 하나가 바뀐 빌드에서는 그 화면만 실패한다', async () => {
    const r = await play(change(shop(), 'orders', (n) => { if (n.text === '최근 주문이 없어요') n.text = '주문한 상품이 없어요'; }));
    expect(Object.keys(r.failed)).toEqual(['주문 내역']);
    expect(r.failed['주문 내역']).toContain('최근 주문이 없어요');
  });

  it('id 가 그대로인 버튼의 글자만 바뀌어도 그 화면이 실패한다', async () => {
    const r = await play(change(shop(), 'alarms', (n) => { if (n.toggles) n.text = '소식 받기'; }));
    expect(Object.keys(r.failed)).toEqual(['알림 설정']);
  });

  it('버튼이 없어진 빌드에서는 그 화면과, 그 버튼으로만 갈 수 있던 화면이 실패한다', async () => {
    const r = await play(change(shop(), 'me', (n) => !n.children?.some((c) => c.text === '주문 내역')));
    expect(Object.keys(r.failed).sort()).toEqual(['내 정보', '주문 내역'].sort());
  });

  it('내용(목록의 상품과 값)이 달라진 것은 실패가 아니다', async () => {
    const r = await play(change(shop(), 'home', (n) => { if (n.text?.endsWith('원')) n.text = '31,000원'; if (n.text === '머그컵') n.text = '유리컵'; }));
    expect(r.failed).toEqual({});
  });
});

it('넘어오는 도중에 기록돼 앞 화면의 버튼이 섞인 화면은, 섞이지 않게 기록된 같은 화면의 모습으로 확인한다', async () => {
  const files = screenTests(readerGraph()).tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
  const report = await runTests(files, { engine: new ReaderEngine(true), timeoutMs: 300 });
  expect(report.tests.filter((r) => r.result !== 'passed').map((r) => [r.name, r.error])).toEqual([]);
  expect(report.tests).toHaveLength(7);
  const code = (id: string): string => fs.readFileSync(path.join(dir, `${id}.sinclair.ts`), 'utf8');
  expect(code('s4')).toMatch(/뒤로 가기.*tap\(\); \/\/ s4/);
  expect(code('s4')).not.toMatch(/expect\(.*뒤로 가기/);
  expect(code('s3')).toMatch(/expect\(.*뒤로 가기/); // 정말 있는 화면에서는 그대로 확인한다
});

const el = (e: Partial<GraphElement> & { key: string }): GraphElement => ({ role: 'button', rect: { x: 0, y: 0, width: 10, height: 10 }, does: ['tap'], ...e });
const scr = (id: string, s: Partial<GraphScreen> = {}): GraphScreen => ({ id, title: id, depth: 0, visits: 1, fingerprints: [id], elements: [el({ key: `b-${id}`, text: `${id} 버튼`.replace(/\d/g, '가'), find: { text: `${id} 버튼`.replace(/\d/g, '가'), exact: true } })], actions: [], tried: [], ...s });
const graph = (g: Partial<ScreenGraph>): ScreenGraph => ({ schema: 'sg-1', app: { platform: 'android', id: 'com.example.a' }, root: 's1', steps: 0, screens: [], moves: [], history: [{ launch: true, reset: true, arrived: 's1' }], ...g });
const go = (label: string, extra: object = {}) => ({ id: `tap:${label}`, tool: 'tap' as const, label, element: label, find: { text: label, exact: true }, ...extra });

describe('screenTests', () => {
  it('첫 줄에 만든 표시, 이름에 화면과 그래프의 태그를 단다', () => {
    const g = graphOf();
    const t = screenTests(g).tests.find((x) => x.title === '주문 내역')!;
    expect(t.code.startsWith(`${GENERATED_MARK}\n`)).toBe(true);
    expect(t.code).toContain(`@screen-${t.screen} @graph-${graphId(g)}'`);
    expect(t.file).toBe(`${t.screen}.sinclair.ts`);
    expect(t.steps).toBe(3);
  });

  it('그래프 id: 필드 순서와 JSON 왕복에는 그대로, 내용이 달라지면 달라진다', () => {
    const g = graphOf();
    const shuffled = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(g)) as ScreenGraph).toReversed()) as unknown as ScreenGraph;
    expect(graphId(shuffled)).toBe(graphId(g));
    expect(graphId({ ...g, steps: g.steps + 1 })).not.toBe(graphId(g));
  });

  it('처음에는 꺼져 있던 버튼을 누르기 전에, 기록에서 먼저 한 조작을 한다', () => {
    const g = graphOf();
    const code = screenTests(g, { screens: [idOf(g, '검색 결과')] }).tests[0]!.code;
    const at = (s: string): number => { const i = code.indexOf(s); expect(i, s).toBeGreaterThan(0); return i; };
    expect(at("'여행'")).toBeLessThan(at("'완료'"));
    expect(at(".type('머그컵')")).toBeLessThan(at("'찾기'"));
  });

  it('시작: 데이터를 지우고 시작한 탐색이면 reset, iOS 는 늘 restart, 옵션이 이긴다', () => {
    const start = (p: 'android' | 'ios', o: ScreenTestOptions = {}): string => screenTests(graph({ app: { platform: p, id: 'com.example.a' }, screens: [scr('s1')] }), o).tests[0]!.code.match(/app\..*;/)![0];
    expect(start('android')).toBe("app.reset('com.example.a');");
    expect(start('android', { allow: ['notifications'] })).toBe("app.reset('com.example.a', { permissions: { notifications: 'allow' } });");
    expect(start('android', { start: 'restart', allow: ['notifications'], appId: 'com.example.b' })).toBe("app.restart('com.example.b');");
    expect(start('ios')).toBe("app.restart('com.example.a');");
  });

  it('불러오는 중에 본 화면, 뒤로·닫기로만 간 화면, 앱 밖으로 나가는 길은 만들지 않고 이유를 준다', () => {
    const g = graph({
      screens: [scr('s1', { actions: [go('닫기'), { id: 'back', tool: 'back', label: 'back' }, go('공유'), go('가기')] }), scr('s2'), scr('s3', { loading: true }), scr('s4')],
      moves: [{ from: 's1', to: 's2', action: 'tap:닫기', count: 1 }, { from: 's1', to: 's2', action: 'back', count: 1 }, { from: 's1', to: 'outside', action: 'tap:공유', count: 1 }, { from: 's1', to: 's4', action: 'tap:가기', count: 1 }],
    });
    const r = screenTests(g);
    expect(r.tests.map((t) => t.screen)).toEqual(['s1', 's4']);
    expect(r.skipped.map((s) => s.screen)).toEqual(['s2', 's3']);
    expect(routeTo(g, 's2')).toBeUndefined();
  });

  it('같은 조작이 여러 곳으로 간 적이 있으면 가장 자주 간 곳으로만 간다', () => {
    const g = graph({ screens: [scr('s1', { actions: [go('탭')] }), scr('s2'), scr('s3')], moves: [{ from: 's1', to: 's2', action: 'tap:탭', count: 1 }, { from: 's1', to: 's3', action: 'tap:탭', count: 4 }] });
    expect(routeTo(g, 's2')).toBeUndefined();
    expect(routeTo(g, 's3')).toHaveLength(1);
  });

  it('간 횟수가 같으면 먼저 간 곳을 믿고, 다른 길이 없는 화면에만 나머지를 쓴다', () => {
    const screens = [scr('s1', { actions: [go('보관함'), go('메뉴')] }), scr('s2'), scr('s3'), scr('s4', { actions: [go('담은 것')] })];
    const g = graph({ screens, moves: [{ from: 's1', to: 's2', action: 'tap:보관함', count: 1 }, { from: 's1', to: 's3', action: 'tap:보관함', count: 1 }] });
    const labels = (x: ScreenGraph, to: string) => routeTo(x, to)?.map((h) => h.action.label);
    expect([labels(g, 's2'), labels(g, 's3')]).toEqual([['보관함'], ['보관함']]);
    expect(labels({ ...g, moves: [...g.moves, { from: 's1', to: 's4', action: 'tap:메뉴', count: 1 }, { from: 's4', to: 's3', action: 'tap:담은 것', count: 1 }] }, 's3')).toEqual(['메뉴', '담은 것']);
  });

  it('탭이 마지막에 본 화면을 다시 연 이동이나 화면 안의 뒤로 버튼보다, 처음부터 갈 수 있는 길로 간다', () => {
    const tab = { selections: [['관심사']] };
    const g = graph({
      screens: [scr('s1', { actions: [go('검색'), go('보관함')] }), scr('s2', { actions: [go('관심사')] }), scr('s3', { actions: [go('관심사')] }), scr('s4', { ...tab, actions: [go('주제')] }), scr('s5', { ...tab, actions: [go('이웃')] }), scr('s6', { ...tab, actions: [go('Back')] })],
      moves: [['s1', 's2', '검색'], ['s2', 's4', '관심사'], ['s4', 's5', '주제'], ['s1', 's3', '보관함'], ['s3', 's5', '관심사'], ['s3', 's6', '관심사'], ['s5', 's6', '이웃'], ['s6', 's5', 'Back']].map(([from, to, l], i) => ({ from: from!, to: to!, action: `tap:${l}`, count: i === 4 ? 3 : 1 })),
    });
    const code = (id: string) => screenTests(g, { screens: [id] }).tests[0]!.code.match(/\/\/ s\d+/g)!.map((x) => x.slice(3));
    expect(code('s5')).toEqual(['s2', 's4', 's5']);
    expect(code('s6')).toEqual(['s2', 's4', 's5', 's6']);
  });

  it('여러 항목을 대신하는 화면에는, 확인할 모습인 처음 본 항목으로 가는 길로 간다', () => {
    // s1 의 칩은 다른 주제(기계 학습)를 열었고, 처음 본 것은 목록에서 연 '사진' 이다. 전에는 짧은 칩의 길로 가서 어긋났다
    const g = graph({
      screens: [scr('s1', { actions: [go('기계 학습 팔로우 중'), go('목록')] }), scr('s2', { actions: [go('사진')] }), scr('s3', { title: '사진', titles: ['사진', '기계 학습'] })],
      moves: [['s1', 's2', '목록'], ['s2', 's3', '사진'], ['s1', 's3', '기계 학습 팔로우 중']].map(([from, to, l]) => ({ from: from!, to: to!, action: `tap:${l}`, count: 1 })),
      history: [{ launch: true, reset: false, arrived: 's1' }, { from: 's1', action: 'tap:목록', arrived: 's2' }, { from: 's2', action: 'tap:사진', arrived: 's3' }, { from: 's1', action: 'tap:기계 학습 팔로우 중', arrived: 's3' }],
    });
    const labels = (x: ScreenGraph) => { const r = pathTo(x, 's3'); return r.ok ? r.path.steps.map((s) => s.label) : r.reason; };
    expect(labels(g)).toEqual(['목록', '사진']);
    // 다른 버튼이 같은 주제를 열었으면 짧은 길로 간다
    const same = JSON.parse(JSON.stringify(g).replaceAll('기계 학습 팔로우 중', '사진 팔로우 중')) as ScreenGraph;
    expect(labels(same)).toEqual(['사진 팔로우 중']);
  });

  it('갈 화면을 처음 모습으로 만드는 준비에, 앞서 바꾼 상태를 되돌린 것은 넣지 않는다', () => {
    const g = graph({
      screens: [scr('s1', { elements: [el({ key: '팔로우', text: '팔로우' }), el({ key: '사진', text: '사진' })], actions: [go('팔로우'), go('팔로우 취소'), go('사진')] }), scr('s2', { fingerprints: ['a', 'b'] })],
      moves: [{ from: 's1', to: 's2', action: 'tap:사진', count: 1 }],
      history: [{ launch: true, reset: false, arrived: 's1' }, { from: 's1', action: 'tap:팔로우 취소', arrived: 's1' }, { from: 's1', action: 'tap:사진', arrived: 's2' }],
    });
    const r = pathTo(g, 's2');
    expect(r.ok && r.path.steps.map((s) => s.label)).toEqual(['사진']);
  });

  it('스크롤한 뒤에 나타난 대상은 찾아 내려간 뒤 누른다', () => {
    const g = graph({
      screens: [scr('s1', { elements: [el({ key: 'list', role: 'list', does: ['scroll'], testId: 'feed', find: { testId: 'feed' } })], actions: [{ id: 'scroll:list', tool: 'scroll', label: 'scroll', element: 'list', find: { testId: 'feed' } }, go('아래 항목')] }), scr('s2')],
      moves: [{ from: 's1', to: 's2', action: 'tap:아래 항목', count: 1 }],
      history: [{ launch: true, reset: true, arrived: 's1' }, { from: 's1', action: 'scroll:list', arrived: 's1' }, { from: 's1', action: 'tap:아래 항목', arrived: 's2' }],
    });
    expect(screenTests(g, { screens: ['s2'] }).tests[0]!.code).toContain("await screen.getByText('아래 항목', { exact: true }).scrollIntoView();\n  await screen.getByText('아래 항목', { exact: true }).tap();");
  });

  it('늘 켜져 있는 버튼도, 글자를 넣은 뒤에만 넘어간 기록이면 글자를 먼저 넣는다', () => {
    const type = { id: 'type:칸', tool: 'type' as const, label: 'type', element: '칸', find: { testId: 'q' }, text: '가방' };
    const of = (history: ScreenGraph['history']) => screenTests(graph({ screens: [scr('s1', { elements: [el({ key: '찾기', text: '찾기' })], actions: [type, go('찾기')] }), scr('s2')], moves: [{ from: 's1', to: 's2', action: 'tap:찾기', count: 1 }], history }), { screens: ['s2'] }).tests[0]!.code;
    const launch = { launch: true as const, reset: true, arrived: 's1' };
    const typed = [{ from: 's1', action: 'type:칸', arrived: 's1' }, { from: 's1', action: 'tap:찾기', arrived: 's2' }];
    expect(of([launch, ...typed])).toContain("screen.getByTestId('q').type('가방')");
    expect(of([launch, ...typed, launch, { from: 's1', action: 'tap:찾기', arrived: 's2' }])).not.toContain('.type(');
  });

  it('칸 하나가 사라진 같은 제목의 화면을 넘어오는 도중의 화면으로 보지 않는다', () => {
    // Compose 의 버튼: 누를 노드에는 이름이 없고 안에 글자가 따로 있다. 실기(Now in Android)에서 '완료' 뒤의 첫 화면을 관심사 칸이 있는 모습으로 확인했다
    const drawn = (label: string, y: number, n = ''): GraphElement[] => [
      el({ key: `|button|${label}${n}`, rect: { x: 0, y, width: 90, height: 40 }, find: { text: label, exact: true } }), el({ key: `|text|${label}${n}`, role: 'text', text: label, does: [], rect: { x: 10, y: y + 5, width: 50, height: 20 }, find: { text: label, exact: true } }),
    ];
    const words = (text: string, y: number): GraphElement => el({ key: `|text|${text}`, role: 'text', text, does: [], rect: { x: 0, y, width: 90, height: 20 }, find: { text, exact: true } });
    const box = el({ key: '|checkbox|', role: 'checkbox', rect: { x: 0, y: 900, width: 20, height: 20 } });
    const news = el({ key: '|button|담기', name: '담기', rect: { x: 0, y: 800, width: 20, height: 20 }, find: { role: 'button', name: '담기', exact: true } });
    const title = words('오늘의 소식', 0), bar = drawn('보관함', 100);
    const g = graph({
      screens: [
        scr('s1', { title: '오늘의 소식', elements: [title, ...bar, words('무엇에 관심이 있나요?', 200), ...drawn('화면', 300), ...drawn('글자', 400), box, ...drawn('완료', 500)], actions: [go('완료'), go('보관함')] }),
        scr('s2', { title: '보관함', elements: [words('보관함', 0), ...bar, news], actions: [go('소식')] }),
        scr('s3', { title: '오늘의 소식', elements: [title, ...bar, news, box] }),
      ],
      moves: [{ from: 's1', to: 's3', action: 'tap:완료', count: 1 }, { from: 's1', to: 's2', action: 'tap:보관함', count: 1 }, { from: 's2', to: 's3', action: 'tap:소식', count: 1 }],
    });
    const code = screenTests(g, { screens: ['s3'] }).tests[0]!.code;
    expect(code).not.toContain('무엇에 관심이 있나요?');
    expect(code).toMatch(/expect\(.*'담기'/);
    const tree = { ref: '@', role: 'root', children: flatTree(g.screens[0]!.elements).children! };
    expect(placesOf(g).isAt(tree, 's3')).toBe(false); // 관심사 칸이 있는 화면에서 멈췄으면 도착한 것이 아니다
  });

  it('만든 확인은 그 화면에 기록된 것만 묻는다', () => {
    for (const g of [graphOf(), readerGraph()]) for (const s of g.screens) {
      const found = pathTo(g, s.id);
      if (found.ok) expect(found.path.checks.filter((q) => locateInTree(flatTree(s.elements), q).length === 0), s.id).toEqual([]);
    }
  });

  it('글자를 넣어 넘어간 이동은 탐색처럼 Enter 까지 누른다', () => {
    const type = { id: 'type:칸', tool: 'type' as const, label: '검색', element: '칸', find: { testId: 'q' }, text: '가방' };
    const g = graph({ screens: [scr('s1', { elements: [el({ key: '칸', role: 'textbox', testId: 'q', does: ['type'], find: { testId: 'q' } })], actions: [type] }), scr('s2')], moves: [{ from: 's1', to: 's2', action: 'type:칸', count: 1 }], history: [{ launch: true, reset: true, arrived: 's1' }, { from: 's1', action: 'type:칸', arrived: 's2' }] });
    expect(screenTests(g, { screens: ['s2'] }).tests[0]!.code).toContain("  await screen.getByTestId('q').type('가방');\n  await screen.getByTestId('q').press('Enter'); // s2 s2\n");
  });

  it('화면에서 온 글자는 문자열 밖으로 새지 않는다', () => {
    const evil = "'); process.exit(1); //\n`${1}`";
    const { code } = screenTests(graph({ app: { platform: 'android', id: evil }, screens: [scr('s1', { title: evil, elements: [el({ key: 'k', name: evil, find: { name: evil } }), el({ key: 'n', text: '저장', find: { text: '저장', exact: true } })] })] })).tests[0]!;
    // 줄바꿈이 코드가 되지 않는다: 표시·설명·import·빈 줄·test·시작·확인·닫기
    expect(code.split('\n').filter((l) => l.includes('process.exit')).every((l) => l.startsWith('//') || /^\s*(test|await app\.reset|await expect)\(/.test(l) || l.includes("\\'); process"))).toBe(true);
    expect(code).not.toMatch(/^`/m);
  });
});
