// 화면 그래프 → 화면마다 결정적 테스트 하나(spec 0007): 앱을 처음 상태로 띄우고, 그 화면까지 기록된 조작을 따라간 뒤, 제목과 주요 버튼이 보이는지 본다.
// 모델을 쓰지 않는다. 바뀐 빌드에서 돌리면 문구가 달라지거나 버튼이 없어진 화면, 거기까지 갈 수 없게 된 화면만 실패한다. 새로 생긴 것은 알리지 않는다.
import { locateInTree, screenTestTags, type AppPermission, type GraphAction, type GraphElement, type GraphQuery, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { flatTree } from './find.ts';
import { graphId } from './id.ts';
import { routeTo, type Hop } from './route.ts';

/** 만든 파일의 첫 줄. 이 줄이 있는 파일만 다시 만들 때 덮어쓴다 */
export const GENERATED_MARK = '// 화면 그래프에서 만듦(sinclair-agent graph-tests). 다시 만들면 덮어쓴다 — 고쳐 쓰려면 이 줄을 지운다.';

export const START_MODES = ['reset', 'restart'] as const;
export type StartMode = (typeof START_MODES)[number];
export interface ScreenTestOptions {
  /** 앱 id(패키지·번들 id·시작 URL). 없으면 그래프의 것 */
  appId?: string;
  /** reset 은 앱 데이터를 지운다. 없으면 탐색이 데이터를 지우고 시작했을 때만 reset(실제 iPhone 은 지울 수 없어 iOS 는 늘 restart) */
  start?: StartMode;
  /** reset 때 미리 허용할 권한: 데이터를 지우면 첫 실행의 권한 창이 다시 뜬다 */
  allow?: readonly AppPermission[];
  /** 이 화면들만 */
  screens?: readonly string[];
}
export interface ScreenTest { screen: string; title: string; file: string; code: string; steps: number; checks: number }
export interface ScreenTestsResult { tests: ScreenTest[]; /** 만들지 못한 화면과 이유 */ skipped: Array<{ screen: string; title: string; reason: string }> }

const MAX_CHECKS = 10;
/** 이보다 긴 글자는 화면의 것이 아니라 내용(기사 제목 등)이다 */
const MAX_CONTROL_LABEL = 24;
const MAX_WORDING = 80;
/** 한 이동을 하려고 그 화면에서 먼저 한 조작의 상한(선택해야 켜지는 '완료' 버튼 등) */
const MAX_SETUP = 5;

const js = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
/** 주석·제목 한 줄: 줄바꿈이 코드로 새지 않게. 제목의 @ 는 태그로 읽힌다 */
const line = (s: string): string => s.replace(/[\s\u2028\u2029]+/g, ' ').trim().slice(0, 80);

export function queryCode(q: GraphQuery): string {
  const near = q.near ? `near: { label: ${js(q.near.label)}, up: ${q.near.up}${q.near.offset !== undefined ? `, offset: ${q.near.offset}` : ''} }` : '';
  const exact = q.exact ? 'exact: true' : '';
  const options = (...parts: string[]): string => { const p = parts.filter(Boolean); return p.length ? `, { ${p.join(', ')} }` : ''; };
  const code = q.testId !== undefined ? `screen.getByTestId(${js(q.testId)})`
    : q.role !== undefined ? `screen.getByRole(${js(q.role)}${options(q.name !== undefined ? `name: ${js(q.name)}` : '', q.name !== undefined ? exact : '', near)})`
    : q.name !== undefined ? `screen.getByLabel(${js(q.name)}${options(exact)})`
    : q.text !== undefined ? `screen.getByText(${js(q.text)}${options(exact)})`
    : `screen.getByPlaceholder(${js(q.placeholder ?? '')})`;
  return q.nth !== undefined ? `${code}.nth(${q.nth})` : code;
}

const labelOf = (e: GraphElement): string => (e.name ?? e.text ?? '').trim();
/** 다음에 봐도 같을 글자인가. 숫자가 든 글자(시각·개수·가격)는 내용이다 */
const steady = (s: string, max: number): boolean => s.length > 0 && s.length <= max && !/\d/.test(s);
const covers = (outer: GraphElement, inner: GraphElement): boolean => !!outer.rect && !!inner.rect && outer.rect.x <= inner.rect.x && outer.rect.y <= inner.rect.y
  && inner.rect.x + inner.rect.width <= outer.rect.x + outer.rect.width && inner.rect.y + inner.rect.height <= outer.rect.y + outer.rect.height;

/**
 * 이 화면임을 보일 것들: 제목·고정 문구(목록 밖)와 이름이 고정된 조작 대상. 보이는 글자로 확인한다 — testId 로만 보면 문구가 바뀐 것을 놓친다.
 * 글자로 하나가 정해지지 않으면 testId 로, 그것도 안 되면 뺀다(nth 는 자리가 바뀌면 남의 것을 가리킨다)
 */
function checksOf(screen: GraphScreen): GraphQuery[] {
  const { elements } = screen;
  const tree = flatTree(elements);
  const only = (q: GraphQuery): boolean => locateInTree(tree, q).length === 1;
  const isControl = (e: GraphElement): boolean => e.does?.some((d) => d !== 'scroll') ?? false;
  const lists = elements.filter((e) => e.does?.includes('scroll') && !isControl(e));
  const controls = elements.filter(isControl);
  /** 여러 항목(상품 상세 등)을 묶은 화면: 조작 대상 밖의 글자는 항목마다 다르다 */
  const several = (screen.titles?.length ?? 0) > 1;
  const picked: Array<{ query: GraphQuery; heading: boolean; order: number }> = [];
  elements.forEach((e, order) => {
    if (!e.find && !labelOf(e)) return;
    const control = isControl(e);
    // 버튼 안에 따로 그려진 글자는 그 버튼의 글자다
    const written = !control || labelOf(e) ? e : elements.find((o) => !isControl(o) && labelOf(o) && covers(e, o));
    const label = written ? labelOf(written) : '';
    const heading = !control && label === screen.title;
    if (control) {
      // 목록의 한 항목(번호가 든 id, 가격처럼 바뀌는 글자를 담은 카드)은 다음에 다른 것일 수 있다
      if ((label && !steady(label, MAX_CONTROL_LABEL)) || /\d/.test(e.testId ?? '') || elements.some((o) => !isControl(o) && labelOf(o) && !steady(labelOf(o), MAX_WORDING) && covers(e, o))) return;
    }
    else if (several || !steady(label, MAX_WORDING) || (!heading && (lists.some((l) => covers(l, e)) || controls.some((c) => covers(c, e))))) return;
    if (written && !written.find) return; // 그림에서 읽은 글자
    const query = ([
      ...(written?.name ? [{ role: written.role, name: written.name, exact: true }] : []), ...(written?.text && !written.states?.secure ? [{ text: written.text, exact: true }] : []),
      ...(e.testId ? [{ testId: e.testId }] : []),
    ] satisfies GraphQuery[]).find(only);
    if (query) picked.push({ query, heading, order });
  });
  const seen = new Set<string>();
  const unique = picked.filter((p) => { const k = JSON.stringify(p.query); return seen.has(k) ? false : (seen.add(k), true); });
  // 많으면 제목을 남기고 앞에서부터
  return unique.sort((a, b) => Number(b.heading) - Number(a.heading) || a.order - b.order).slice(0, MAX_CHECKS).map((p) => p.query);
}

/**
 * 이동의 조작을 하기 전에 그 화면에서 해 둘 것(기록에서). 대상이 처음 본 화면에 없거나 꺼져 있었으면 처음 그 이동을 했을 때 먼저 한 조작 모두,
 * 처음 간 이동이고 갈 화면의 모습이 올 때마다 달랐으면 그때 먼저 한 조작 모두, 아니면 글자 넣기만(늘 켜져 있는 '찾기' 버튼도 글자를 넣어야 넘어간다) — 넣지 않고도 간 적이 있으면 없음
 */
function setupFor(graph: ScreenGraph, hop: Hop): { before: GraphAction[]; scroll: boolean } {
  const { from, to, action } = hop.move;
  const target = hop.screen.elements.find((e) => e.key === hop.action.element);
  const visits = graph.history.flatMap((e, at) => {
    if ('launch' in e || e.from !== from || e.action !== action || e.arrived !== to) return [];
    const done: GraphAction[] = [];
    for (let i = at - 1; i >= 0; i--) {
      const p = graph.history[i]!;
      if ('launch' in p || p.from !== from || p.arrived !== from) break;
      const a = hop.screen.actions.find((x) => x.id === p.action);
      if (a) done.unshift(a);
    }
    return [done];
  });
  const usable = (list: GraphAction[], tools: string[]): GraphAction[] => list.filter((a) => tools.includes(a.tool) && a.find).slice(-MAX_SETUP);
  if (!target || target.states?.disabled) {
    const first = visits[0] ?? [];
    return { before: usable(first, ['tap', 'type']), scroll: first.some((a) => a.tool === 'scroll') || (!target && hop.screen.elements.some((e) => e.does?.includes('scroll'))) };
  }
  // 확인하는 것은 처음 본 모습이다. 올 때마다 모습이 다른 화면(담은 것이 보이는 장바구니)은, 이 이동으로 처음 갔을 때 먼저 한 조작까지 해야 그 모습이 된다
  const there = graph.screens.find((s) => s.id === to);
  const first = graph.history.findIndex((e) => e.arrived === to);
  const came = graph.history[first];
  if (visits[0] && there && there.fingerprints.length > 1 && came && !('launch' in came) && came.from === from && came.action === action) return { before: usable(visits[0], ['tap', 'type']), scroll: false };
  const typed = visits.map((v) => usable(v, ['type']));
  return { before: typed.some((t) => !t.length) ? [] : (typed[0] ?? []), scroll: false };
}

const actionCode = (a: GraphAction): string => `${queryCode(a.find!)}.${a.tool === 'type' ? `type(${js(a.text ?? '')})` : 'tap()'}`;

export function screenTests(graph: ScreenGraph, options: ScreenTestOptions = {}): ScreenTestsResult {
  const appId = options.appId ?? graph.app.id;
  const first = graph.history[0];
  const start = options.start ?? (graph.app.platform !== 'ios' && first && 'launch' in first && first.reset ? 'reset' : 'restart');
  const allow = start === 'reset' && options.allow?.length ? `, { permissions: { ${options.allow.map((p) => `${p}: 'allow'`).join(', ')} } }` : '';
  const target = appId ? js(appId) : allow ? 'undefined' : '';
  const id = graphId(graph);
  const out: ScreenTestsResult = { tests: [], skipped: [] };
  for (const screen of graph.screens) {
    if (options.screens && !options.screens.includes(screen.id)) continue;
    const skip = (reason: string): void => { out.skipped.push({ screen: screen.id, title: screen.title, reason }); };
    if (screen.loading) { skip('불러오는 중에 기록된 화면이라 다시 만들 수 없음'); continue; }
    const route = routeTo(graph, screen.id);
    if (!route) { skip('시작 화면에서 가는 기록된 길이 없음(뒤로 가기로만 갔거나, 가는 길의 버튼을 테스트로 찾을 수 없음)'); continue; }
    const checks = checksOf(screen);
    if (!checks.length) { skip('다시 봐도 같을 제목이나 버튼이 없음'); continue; }
    const lines = [`  await app.${start}(${target}${allow});`];
    for (const hop of route) {
      const { before, scroll } = setupFor(graph, hop);
      for (const a of before) lines.push(`  await ${actionCode(a)};`);
      if (scroll) lines.push(`  await ${queryCode(hop.action.find!)}.scrollIntoView();`);
      const to = graph.screens.find((s) => s.id === hop.move.to)!;
      lines.push(`  await ${actionCode(hop.action)}; // ${line(`${to.id} ${to.title}`)}`);
    }
    for (const q of checks) lines.push(`  await expect(${queryCode(q)}).toBeVisible();`);
    const title = line(screen.title).replace(/@/g, '');
    out.tests.push({
      screen: screen.id, title: screen.title, file: `${screen.id}.sinclair.ts`, steps: route.length, checks: checks.length,
      code: `${GENERATED_MARK}\n// 화면 ${screen.id}: ${line(screen.title)} — 시작 화면에서 ${route.length}단계\nimport { test } from '@sinclair/runner';\n\ntest(${js(`화면 ${title} ${screenTestTags(id, screen.id)}`)}, async ({ app, screen, expect }) => {\n${lines.join('\n')}\n});\n`,
    });
  }
  return out;
}
