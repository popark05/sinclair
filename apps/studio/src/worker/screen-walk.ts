// 화면 그래프의 한 화면까지 앱을 데려가기(studio-graph 06): 앱을 다시 띄우고, 기록된 길을 결정적으로 따라가고, 그 화면에 도착했는지 확인한다. 모델은 쓰지 않는다.
// 도착을 확인하지 못하면 던진다: 엉뚱한 화면에서 목표를 시작하면 에이전트가 다른 것을 누른다.
import { EngineError, systemAlertOf, type Engine, type GraphPlatform, type GraphQuery, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { createScreen, type Locator, type Screen, type ScrollIntoViewOptions } from '@sinclair/runner';
import { line, pathTo, placesOf, queryCode, restartScreen, stepCode, type PathStep, type ScreenPath } from '@sinclair/screen-graph';
import { shownName } from '@sinclair/ui/names';
import { isStartApp, type SessionFrom } from '../shared/studio-ipc.ts';

/** 버튼 하나, 마지막 화면을 기다리는 상한. 러너의 기본과 같다 */
const WAIT_MS = 10_000;
/** 지나가는 화면은 이만큼만 기다리고 다음 버튼을 찾는다: 화면 내용이 달라졌어도 버튼이 있으면 갈 수 있다 */
const PASS_MS = 3_000;
/** 미리 해 두는 조작이 필요한지, 할 수 있는지는 이만큼만 본다: 넘어온 화면은 이미 잠잠하다 */
const SETUP_MS = 1_000;
const POLL_MS = 150;
/** 기록과 다른 곳에 도착했을 때 다른 길로 더 해 보는 횟수 */
const MAX_DETOURS = 2;

/** 누르면 켜지고 꺼지는 것 */
const TOGGLES: ReadonlySet<string> = new Set(['checkbox', 'switch']);

export interface GraphStart { graph: ScreenGraph; path: ScreenPath; app: string; /** 누르지 않을 버튼: 다른 길을 찾을 때도 지킨다 */ avoid?: readonly string[] }

/** 이 화면에서 시작할 수 있는가. 없으면 사유로 던진다(기기를 건드리기 전에) */
export function graphStart(graph: ScreenGraph, screen: string, o: { platform?: string | undefined; avoid?: readonly string[] } = {}): GraphStart {
  const app = graph.app.id;
  if (!app || !isStartApp(app)) throw new Error('그래프에 앱 id 가 없어 시작할 수 없음');
  if (o.platform !== undefined && graph.app.platform !== (o.platform as GraphPlatform)) throw new Error(`이 그래프는 ${graph.app.platform} 의 것인데 고른 기기는 ${o.platform}`);
  const found = pathTo(graph, screen, { from: restartScreen(graph), ...(o.avoid ? { avoid: o.avoid } : {}) });
  if (!found.ok) throw new Error(`그 화면으로 갈 길이 없어요: ${found.reason}`);
  return { graph, path: found.path, app, ...(o.avoid ? { avoid: o.avoid } : {}) };
}

/** 질의 → 러너 locator(screen-graph 의 queryCode 와 같은 순서) */
function locatorOf(screen: Screen, q: GraphQuery): Locator {
  const exact = q.exact ? { exact: true } : {};
  const all = q.testId !== undefined ? screen.getByTestId(q.testId)
    : q.role !== undefined ? screen.getByRole(q.role, { ...(q.name !== undefined ? { name: q.name, ...exact } : {}), ...(q.near ? { near: q.near } : {}) })
    : q.name !== undefined ? screen.getByLabel(q.name, exact)
    : q.text !== undefined ? screen.getByText(q.text, exact)
    : screen.getByPlaceholder(q.placeholder ?? '');
  return q.nth !== undefined ? all.nth(q.nth) : all;
}

export interface WalkOptions { signal?: AbortSignal; /** 걸음을 시작할 때마다 */ onStep?: (step: number, total: number, label: string) => void; waitMs?: number; passMs?: number }

/** 누르려던 것을 누르지 못한 까닭. 엔진의 말(질의, ref)은 사람에게 보이지 않는다: 원래 문구는 오류의 cause 에 남는다 */
function whyNot(err: unknown, what: string): string {
  const code = err instanceof EngineError ? err.code : undefined;
  if (code === 'not-found') return `화면을 밀어 봐도 ${what}이 보이지 않아요`;
  if (code === 'ambiguous') return `똑같은 ${what}이 여러 개라 어느 것인지 알 수 없어요`;
  if (code === 'not-actionable') return `${what}이 가려졌거나 꺼져 있어 눌러지지 않아요`;
  if (code === 'device-error' || code === 'device-unavailable' || code === 'engine-closed' || code === 'timeout') return '기기가 답하지 않아요. 연결과 화면 잠금을 확인해 주세요';
  return `${what}을 누르지 못했어요`;
}

/** 가는 길이 기록과 어긋났다. 어디서 어긋났는지는 move 가 안다 */
class AstrayError extends Error {
  constructor(message: string, readonly move: PathStep['move'], options?: ErrorOptions) { super(message, options); }
}

/**
 * 앱을 다시 띄워 그 화면까지 간다. 기록과 다른 화면에 도착하거나 가는 길의 버튼이 없으면, 어긋난 이동을 뺀 다른 길로 처음부터 다시 간다.
 * 돌려주는 것은 내보낸 테스트가 같은 길을 가게 할 코드(도착한 길의 것만)
 */
export async function walkToScreen(engine: Engine, start: GraphStart, o: WalkOptions = {}): Promise<SessionFrom> {
  const without: Array<NonNullable<PathStep['move']>> = [];
  let first: Error | undefined;
  for (let at = start; ;) {
    try { return await walkOnce(engine, at, o); } catch (err) {
      if (!(err instanceof AstrayError)) throw err;
      first ??= err;
      if (err.move) without.push(err.move);
      const other = err.move && without.length <= MAX_DETOURS ? pathTo(start.graph, start.path.screen.id, { from: restartScreen(start.graph), ...(start.avoid ? { avoid: start.avoid } : {}), without }) : undefined;
      if (!other?.ok) throw without.length > 1 ? new Error(`${first.message}. 다른 길까지 모두 ${without.length}번 해 봤어요`, { cause: first.cause ?? first }) : first;
      at = { ...start, path: other.path };
    }
  }
}

async function walkOnce(engine: Engine, { graph, path, app }: GraphStart, o: WalkOptions): Promise<SessionFrom> {
  const { session } = engine;
  if (!session) throw new Error('이 엔진은 앱을 다시 띄울 수 없음');
  const waitMs = o.waitMs ?? WAIT_MS, passMs = o.passMs ?? PASS_MS;
  const stopped = (): void => { if (o.signal?.aborted) throw new Error('중지됨'); };
  const places = placesOf(graph);
  /** 화면 흐름에 보이는 이름 */
  const name = (id: string): string => line(shownName(graph, id)), goal = name(path.screen.id);
  // 기다리는 동안에도 중지할 수 있게 짧은 기한으로 되풀이한다. 누르는 것은 한 번뿐이다
  const until = async (ms: number, done: () => Promise<boolean>): Promise<boolean> => {
    for (const end = Date.now() + ms; ;) {
      stopped();
      if (await done()) return true;
      if (Date.now() >= end) return false;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };
  const at = (id: string) => async (): Promise<boolean> => places.isAt((await engine.observe()).root, id);
  const where = async (): Promise<string> => {
    const now = await engine.observe().catch(() => undefined);
    if (!now) return '지금 화면은 읽지 못했어요';
    if (systemAlertOf(now.root)) return '기기에 뜬 알림창이 앱을 가리고 있어요. 기기에서 먼저 눌러 주세요';
    const s = places.nearest(now.root);
    return !s ? '지금은 화면 흐름에 없는 화면이에요' : s.id !== path.screen.id && name(s.id) === goal ? '지금은 이름만 같고 버튼이 다른 화면이에요' : `지금은 ‘${name(s.id)}’ 화면이에요`;
  };

  stopped();
  await session.restart(app).catch((err: unknown) => { throw new Error('앱을 다시 켜지 못했어요. 기기가 연결돼 있고 잠겨 있지 않은지, 앱이 설치돼 있는지 확인해 주세요', { cause: err }); });
  const screen = createScreen(engine, { timeoutMs: 0 });
  const code: string[] = [];
  const total = path.steps.length;
  const setupMs = Math.min(passMs, SETUP_MS);
  const find = async (q: GraphQuery, scroll: ScrollIntoViewOptions = {}): Promise<boolean> => locatorOf(createScreen(engine, { timeoutMs: waitMs }), q).scrollIntoView(scroll).then(() => true, (err: unknown) => { if (err instanceof EngineError) return false; throw err; });
  /** 기한 안에 하나로 보이면 그 노드 */
  const seen = async (q: GraphQuery): Promise<SemanticNode | undefined> => { let node: SemanticNode | undefined; await until(setupMs, async () => { const nodes = await locatorOf(screen, q).probe(); node = nodes.length === 1 ? nodes[0] : undefined; return !!node; }); return node; };
  const ready = async (q: GraphQuery): Promise<boolean> => { const node = await seen(q); return !!node && !node.states?.disabled; };
  /** 도착한 것을 확인하지 못한 첫 이동. 없으면 지금 하려는 이동이 어긋난 것이다 */
  let unsure: PathStep['move'];
  const astray = (i: number, message: string, options?: ErrorOptions): AstrayError => new AstrayError(message, unsure ?? path.steps.slice(i).find((s) => s.move)?.move, options);
  /** 미리 해 두는 조작이 필요 없는 이동(그 이동의 단계 번호) */
  let settled = -1;
  /** 찾으러 내려갔다가 못 찾아, 미리 할 조작은 위에 있다 */
  let below = -1;
  for (const [i, step] of path.steps.entries()) {
    if (step.setup) {
      stopped();
      const move = path.steps.findIndex((s, j) => j > i && s.to), goal = path.steps[move]!;
      if (settled === move) continue;
      if (step.setup === 'ready' && path.steps[i - 1]?.setup === undefined) {
        // 켜고 끄는 것은 탐색할 때와 지금이 다를 수 있고, 하면 사용자의 것이 바뀐다. 다음에 누를 것이 이미 있으면 하지 않는다. 탐색 때 밀어서 나왔으면 먼저 밀어 본다
        if (await ready(goal.find) || (path.steps[move - 1]!.scrolled && (await find(goal.find) ? await ready(goal.find) : (below = move, false)))) { settled = move; continue; }
      }
      const node = await seen(step.find) ?? (below === move && await find(step.find, { direction: 'up' }) ? await seen(step.find) : undefined);
      // 없거나 꺼져 있으면 이미 그 상태일 수 있다. 정말 필요했으면 다음 버튼에서 멈춘다. 모습만 맞추려고 켜고 끄지는 않는다
      if (!node || node.states?.disabled || node.states?.checked === true || (step.setup === 'look' && (TOGGLES.has(node.role) || node.states?.checked === false))) continue;
    }
    o.onStep?.(i + 1, total, step.label);
    stopped();
    const target = locatorOf(screen, step.find), what = step.tool === 'type' ? '입력칸' : '버튼';
    const stuck = async (why: string, cause?: unknown): Promise<AstrayError> => astray(i, `${total}단계 중 ${i + 1}번째인 ‘${line(step.label)}’에서 멈췄어요. ${why}. ${await where()}`, { cause });
    let problem = '';
    // 스크롤로 찾을 것은 화면에 아직 없다
    if (step.tool !== 'scrollIntoView' && !await until(waitMs, async () => { const nodes = await target.probe(); problem = nodes.length > 1 ? `똑같은 ${what}이 ${nodes.length}개라 어느 것인지 알 수 없어요` : nodes.length ? `${what}이 꺼져 있어 눌러지지 않아요` : `이 ${what}이 화면에 없어요`; return nodes.length === 1 && !nodes[0]!.states?.disabled; })) {
      throw await stuck(problem);
    }
    try {
      if (step.tool === 'scrollIntoView') await locatorOf(createScreen(engine, { timeoutMs: waitMs }), step.find).scrollIntoView();
      else if (step.tool === 'type') await target.type(step.text ?? '');
      else await target.tap();
    } catch (err) { throw await stuck(whyNot(err, what), err); }
    code.push(`${stepCode(step)};${step.to ? ` // ${line(`${step.to.id} ${step.to.title}`)}` : ''}`);
    if (step.tool === 'type' && step.to) {
      // 탐색은 글자를 넣고 Enter 를 눌렀다. 넣는 것만으로 넘어갔으면 칸이 없다
      stopped();
      const entered = await target.press('Enter').then(() => true, (err: unknown) => { if (err instanceof EngineError) return false; throw err; });
      if (entered) code.push(`${queryCode(step.find)}.press('Enter');`);
    }
    if (step.to && i < total - 1 && !await until(passMs, at(step.to.id))) unsure ??= step.move;
  }
  if (!await until(waitMs, at(path.screen.id))) throw astray(total - 1, `${total ? '마지막 단계까지 눌렀지만' : '앱을 켰지만'} ‘${goal}’ 화면이 나오지 않았어요. ${await where()}`);
  // 도착했을 때 실제로 보인 것 하나를 내보낸 테스트에서 기다린다
  for (const q of path.checks) if (await locatorOf(screen, q).isVisible()) { code.push(`expect(${queryCode(q)}).toBeVisible();`); break; }
  return { app, screen: path.screen.id, title: path.screen.title, code };
}
