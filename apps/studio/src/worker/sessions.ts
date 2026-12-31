// 에이전트 세션(studio 05): 고른 기기의 엔진에서 runAct(실제 모델)를 돌리고 턴·끝을 이벤트로 밀어 보낸다. 중지는 AbortSignal, 판정은 judgeAssert.
// 녹화(recording)는 결과에 실어 내보내기(06)가 쓴다 — 저장소에 쓰는 것은 내보낼 때.
import { randomUUID } from 'node:crypto';
import { isLauncherPackage, runAct, judgeAssert, SecretBox, type AppNotes, type AgentTurn, type PiiFilter, type StepExecutor, type VisionOptions } from '@sinclair/agent';
import { watchSession } from '@sinclair/explorer';
import type { Engine, GraphPlatform, SemanticNode } from '@sinclair/protocol';
import { mapSession } from './session-map.ts';
import { findNode, uniqueLocator } from '../shared/locators.ts';
import { createScreen, expect as expectOn, type Locator, type Screen } from '@sinclair/runner';
import { EXPECT_MATCHERS, type ExpectMatcher, type JudgeQuery } from '../shared/expect-judge.ts';
import { walkToScreen, type GraphStart, type WalkOptions } from './screen-walk.ts';
import type { JudgeView, SessionEvent, SessionResult, TurnView } from '../shared/studio-ipc.ts';

/** 홈 화면, 권한 창·설치 창, 공유 창처럼 어느 앱을 하든 앞에 올 수 있는 것 */
const isSystem = (app: string): boolean => isLauncherPackage(app) || /(?:permissioncontroller|packageinstaller|systemui|intentresolver)$/.test(app) || app === 'android';

export interface SessionAgent { executor: StepExecutor; maxTurns?: number; timeoutMs?: number; pii?: PiiFilter; vision?: VisionOptions }
export interface SessionDeps {
  /** 그 기기의 엔진(세션마다 새로 — 엔진은 한 번에 한 호출자) */
  engineFor: (deviceId: string) => Promise<Engine>;
  /** 실행기(모델). 못 만들면 사유로 던진다 */
  agent: () => Promise<SessionAgent>;
  /** 그 기기의 앞 화면이 홈 화면인가(없으면 묻지 않는다) */
  onHome?: (deviceId: string) => Promise<boolean>;
  /** 지나간 화면을 지도에 이을 때: 그 기기의 플랫폼, 앱 로그의 개인정보 가림 */
  platformOf?: (deviceId: string) => Promise<string | undefined>;
  mask?: (text: string) => string;
  emit: (sessionId: string, event: SessionEvent) => void;
  /** 화면 그래프의 길을 가며 기다리는 상한(테스트용) */
  walk?: Pick<WalkOptions, 'waitMs' | 'passMs'>;
}

/** 대상의 이름: 접근성 이름, 없으면 안내 글자나 안에 적힌 글자. 입력칸에 든 값은 쓰지 않는다 */
function labelOf(n: SemanticNode): string | undefined {
  if (n.name) return n.name;
  if (n.placeholder) return n.placeholder;
  if (n.states?.secure || n.value !== undefined || n.role === 'textbox' || n.role === 'searchbox') return undefined;
  return n.text ?? (n.children ?? []).map(labelOf).find(Boolean);
}

const REF = /^@[\w:.-]{1,40}$/;
/** 타임라인 한 줄: 툴 이름과 대상 ref 만(입력 글자는 싣지 않는다 — 비밀값·개인정보일 수 있다) */
export function toTurnView(t: AgentTurn, observed?: SemanticNode): TurnView {
  const ref = (t.call?.input as { ref?: unknown } | undefined)?.ref;
  // 모델이 고른 대상(모델이 본 화면의 ref)이 그 화면에서 정확히 하나로 정해지는 locator. 안전망이 옮겼어도 같은 대상이다
  const locator = t.result === 'ok' && observed && typeof ref === 'string' && REF.test(ref) ? uniqueLocator(observed, ref) : undefined;
  const node = observed && typeof ref === 'string' && REF.test(ref) ? findNode(observed, ref) : undefined;
  const label = node && labelOf(node);
  return {
    ...(t.call ? { tool: t.call.name } : {}),
    ...(typeof ref === 'string' && REF.test(ref) ? { target: ref } : {}),
    ...(node ? { role: node.role } : {}),
    ...(label ? { label: label.slice(0, 80) } : {}),
    result: t.result,
    ...(t.detail ? { detail: t.detail.slice(0, 300) } : {}),
    ...(t.guard ? { guard: t.guard } : {}),
    ...(t.retargeted && REF.test(t.retargeted) ? { retargeted: t.retargeted } : {}),
    ...(locator ? { locator } : {}),
  };
}

/** 요소 판정이 기다리는 상한: 지금 화면에 대한 판정이라 짧게(러너 기본 5초보다) */
const EXPECT_TIMEOUT_MS = 1_500;

/** 질의 → 러너 locator(locatorCode 와 같은 우선순위) */
function locatorOf(screen: Screen, q: JudgeQuery): Locator {
  const exact = q.exact ? { exact: true } : {};
  if (q.testId) return screen.getByTestId(q.testId);
  if (q.role) return screen.getByRole(q.role, { ...(q.name !== undefined ? { name: q.name } : {}), ...exact });
  if (q.text) return screen.getByText(q.text, exact);
  return screen.getByPlaceholder(q.placeholder ?? '');
}

export function createSessionManager(deps: SessionDeps) {
  const running = new Map<string, AbortController>();
  /** 시작하는 중(엔진·실행기를 기다리는 동안). 자리를 첫 await 전에 잡아 그 사이에 온 Studio 실행이 통과하지 못하게(코드 리뷰 c2) */
  let starting = 0;
  return {
    /** 세션이 도는 중이거나 시작하는 중(Studio 실행과 기기를 다투지 않게) */
    busy(): boolean { return running.size > 0 || starting > 0; },
    /** from: 화면 그래프의 그 화면까지 간 뒤 시작한다(앱을 다시 띄우는 것도 거기서). 도착하지 못하면 목표를 시작하지 않는다.
     * restartApp: 그 앱을 처음 상태로 다시 띄운 뒤 시작한다 — 내보낸 테스트(app.restart)와 같은 시작 화면이라야 녹화·locator 가 맞는다 */
    async start(deviceId: string, goal: string, opts: { /** 지나간 화면을 이을 지도들의 폴더. 없으면 잇지 않는다 */ graphsDir?: string; restartApp?: string; secrets?: Record<string, string>; appNotes?: AppNotes; from?: GraphStart } = {}): Promise<{ sessionId: string }> {
      // 비밀값: 이 세션 동안 메모리에만. 목표에 자리표시로 주어진 이름만 에이전트가 쓴다(러너와 같은 규칙)
      const secrets = opts.secrets && Object.keys(opts.secrets).length ? new SecretBox(Object.entries(opts.secrets)) : undefined;
      starting++;
      let agent: SessionAgent, engine: Engine;
      try {
        agent = await deps.agent(); // 설정 문제는 시작 전에 드러낸다
        engine = await deps.engineFor(deviceId);
      } finally { starting--; }
      const sessionId = randomUUID();
      const ac = new AbortController();
      running.set(sessionId, ac);
      void (async () => {
        let result: SessionResult;
        let map: SessionResult['map'];
        try {
          const from = opts.from ? await walkToScreen(engine, opts.from, { ...deps.walk, signal: ac.signal, onStep: (step, total, label) => deps.emit(sessionId, { type: 'walk', step, total, label }) }) : undefined;
          if (opts.restartApp && !from) {
            if (!engine.session) throw new Error('처음부터 시작하지 못함: 이 엔진은 앱을 다시 띄울 수 없음');
            await engine.session.restart(opts.restartApp).catch((err: unknown) => { throw new Error(`처음부터 시작하지 못함(${opts.restartApp}): ${err instanceof Error ? err.message : String(err)}`); });
          }
          // 앱을 다시 띄웠으면 그 앱에서 시작한다. 기기에 묻는 것이 실패해도 세션은 한다
          const startHome = !from && (opts.restartApp ? isLauncherPackage(opts.restartApp) : await (deps.onHome?.(deviceId) ?? Promise.resolve(false)).catch(() => false));
          const platform = opts.graphsDir ? await deps.platformOf?.(deviceId).catch(() => undefined) : undefined;
          const watch = platform === 'android' || platform === 'ios' || platform === 'web' ? watchSession(engine, platform) : undefined;
          // 세션이 실패하거나 기기가 끊겨도 그때까지 지나간 화면은 남긴다. 지도에 잇지 못한 것이 세션의 결과를 바꾸지는 않는다
          const intoMap = async (failed: boolean): Promise<void> => {
            if (!watch) return;
            try {
              const restarted = from?.app ?? opts.restartApp;
              map = await mapSession({ graphsDir: opts.graphsDir!, platform: platform as GraphPlatform, walk: await watch.finish({ failed }), ...(restarted && !isLauncherPackage(restarted) ? { app: restarted } : {}), isSystem, ...(deps.mask ? { mask: deps.mask } : {}) });
            } catch (err) { map = { failed: err instanceof Error ? err.message : String(err) }; }
          };
          const r = await runAct(watch?.engine ?? engine, goal, { executor: agent.executor, ...(agent.pii ? { pii: agent.pii } : {}), ...(agent.vision ? { vision: agent.vision } : {}), signal: ac.signal, ...(secrets ? { secrets } : {}), ...(opts.appNotes ? { appNotes: opts.appNotes } : {}), onTurn: (t, index, observed) => deps.emit(sessionId, { type: 'turn', index, turn: toTurnView(t, observed) }), ...(agent.maxTurns !== undefined ? { maxTurns: agent.maxTurns } : {}), ...(agent.timeoutMs !== undefined ? { timeoutMs: agent.timeoutMs } : {}) }).catch(async (err: unknown) => { await intoMap(true); throw err; });
          await intoMap(!r.ok);
          result = { ok: r.ok, turns: r.turns, modelCalls: r.modelCalls, ...(r.summary ? { summary: r.summary } : {}), ...(r.reason ? { reason: r.reason } : {}), ...(r.usage ? { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens } : {}), ...(r.recording ? { recording: r.recording } : {}), ...(r.startApp ? { startApp: r.startApp } : {}), ...(opts.restartApp || from ? { freshStart: true } : {}), ...(startHome ? { startHome: true } : {}), ...(from ? { from } : {}), ...(r.blocked ? { blocked: r.blocked } : {}) };
        } catch (err) {
          result = { ok: false, reason: err instanceof Error ? err.message : String(err), turns: 0, modelCalls: 0 };
        } finally {
          running.delete(sessionId);
        }
        deps.emit(sessionId, { type: 'done', result: map ? { ...result, map } : result });
      })();
      return { sessionId };
    },
    async stop(sessionId: string): Promise<void> {
      running.get(sessionId)?.abort(new Error('중지됨'));
    },
    /** 요소 판정(studio 09): 러너의 screen·expect 그대로 — 내보낸 테스트와 같은 규칙으로 지금 화면에서. 모델 없음. 기다림은 짧게(지금 화면에 대한 판정) */
    async expectCheck(deviceId: string, query: JudgeQuery, matcher: ExpectMatcher, expected?: string): Promise<JudgeView> {
      const screen = createScreen(await deps.engineFor(deviceId), { timeoutMs: EXPECT_TIMEOUT_MS });
      const assertions = expectOn(locatorOf(screen, query), { timeoutMs: EXPECT_TIMEOUT_MS }) as unknown as Record<string, (arg?: string) => Promise<void>>;
      const m = EXPECT_MATCHERS[matcher];
      try {
        await assertions[m.method]!(...(m.needsValue ? [expected ?? ''] : []));
        return { pass: true, reason: '통과' };
      } catch (err) {
        return { pass: false, reason: (err instanceof Error ? err.message : String(err)).slice(0, 500) };
      }
    },
    async assert(deviceId: string, statement: string): Promise<JudgeView> {
      const agent = await deps.agent();
      const r = await judgeAssert(await deps.engineFor(deviceId), statement, { executor: agent.executor, ...(agent.pii ? { pii: agent.pii } : {}), ...(agent.vision ? { vision: agent.vision } : {}) });
      return { pass: r.ok, reason: r.reason ?? (r.ok ? '참' : '거짓') };
    },
  };
}
