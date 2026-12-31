// 화면 그래프 → 화면마다 결정적 테스트 하나(spec 0007): 앱을 처음 상태로 띄우고, 그 화면까지 기록된 조작을 따라간 뒤, 제목과 주요 버튼이 보이는지 본다.
// 모델을 쓰지 않는다. 바뀐 빌드에서 돌리면 문구가 달라지거나 버튼이 없어진 화면, 거기까지 갈 수 없게 된 화면만 실패한다. 새로 생긴 것은 알리지 않는다.
import { screenTestTags, type AppPermission, type GraphQuery, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { js, line, queryCode, stepCode } from './code.ts';
import { graphId } from './id.ts';
import { pathTo } from './path.ts';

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
  /** 앱을 띄우면 뜨는 화면. 없으면 기록의 시작 화면. 데이터를 지우지 않고 돌리면 첫 실행 안내가 다시 뜨지 않으므로 restartScreen 을 준다 */
  from?: string;
  /** 가는 길에 누르지 않을 버튼의 이름. 이것 없이는 갈 수 없는 화면은 만들지 않는다 */
  avoid?: readonly string[];
}
export interface ScreenTest { screen: string; title: string; file: string; code: string; steps: number; checks: number }
export interface ScreenTestsResult { tests: ScreenTest[]; /** 만들지 못한 화면과 이유 */ skipped: Array<{ screen: string; title: string; reason: string }> }

/**
 * 화면 키보드의 키와 이름이 같을 수 있는 버튼인가. iOS 의 트리에는 키보드가 앱과 함께 오는데 그래프에는 키를 적지 않아(탐색), 검색칸의 '받아쓰기' 가
 * 기록에서는 하나여도 돌릴 때는 둘이다. 키보드의 키는 기기의 언어와 칸의 종류마다 달라(검색·완료·이동) 이름으로 가르지 않는다
 */
const maybeKey = (graph: ScreenGraph, screen: GraphScreen, q: GraphQuery): boolean =>
  graph.app.platform === 'ios' && q.role === 'button' && q.name !== undefined && screen.elements.some((e) => e.does?.includes('type'));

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
    const found = pathTo(graph, screen.id, { ...(options.from ? { from: options.from } : {}), ...(options.avoid ? { avoid: options.avoid } : {}) });
    if (!found.ok) { out.skipped.push({ screen: screen.id, title: screen.title, reason: found.reason }); continue; }
    const { steps, hops, checks } = found.path;
    const lines = [`  await app.${start}(${target}${allow});`];
    for (const s of steps) {
      const to = s.to ? ` // ${line(`${s.to.id} ${s.to.title}`)}` : '';
      // 탐색은 글자를 넣고 Enter 까지 누른다. 글자를 넣어 넘어간 이동이면 Enter 없이는 다음 화면에 가지 못한다
      if (s.tool === 'type' && s.to) lines.push(`  await ${stepCode(s)};`, `  await ${queryCode(s.find)}.press('Enter');${to}`);
      // 앞서 켜 둔 것이 남아 있으면 누르지 않는다: 도로 끄고도 통과하면 안 된다. 누른 뒤의 이름까지 봐야 끝난 것이다
      else if (s.toggle) {
        lines.push(
          `  await expect(${queryCode(s.find)}).toBeVisible();`,
          `  if (await ${queryCode(s.toggle.before)}.count()) await ${stepCode(s)};${to || ' //'} (이미 눌러 둔 것이면 누르지 않는다)`,
          `  await expect(${queryCode(s.toggle.after)}).toBeVisible();`,
        );
      } else lines.push(`  await ${stepCode(s)};${to}`);
    }
    for (const q of checks) {
      if (!maybeKey(graph, screen, q)) { lines.push(`  await expect(${queryCode(q)}).toBeVisible();`); continue; }
      const { testId } = screen.elements.find((e) => e.role === q.role && e.name === q.name) ?? {};
      if (testId && !/\d/.test(testId)) lines.push(`  await expect(${queryCode({ testId })}).toBeVisible();`);
      lines.push(`  await expect(${queryCode(q)}).not.toHaveCount(0); // 화면 키보드에 같은 이름의 키가 있을 수 있다`);
    }
    const title = line(screen.title).replace(/@/g, '');
    out.tests.push({
      screen: screen.id, title: screen.title, file: `${screen.id}.sinclair.ts`, steps: hops, checks: checks.length,
      code: `${GENERATED_MARK}\n// 화면 ${screen.id}: ${line(screen.title)} — 시작 화면에서 ${hops}단계\nimport { test } from '@sinclair/runner';\n\ntest(${js(`화면 ${title} ${screenTestTags(id, screen.id)}`)}, async ({ app, screen, expect }) => {\n${lines.join('\n')}\n});\n`,
    });
  }
  return out;
}
