// 판정: `await expect(locator).toHaveText('…')`. 기한 안에 재관찰하며 통과하는 순간 끝난다. 화면을 바꾸지 않는다(locate 만).
import { EngineError, isChecked, type SemanticNode } from '@sinclair/protocol';
import { AssertionError } from './assertion-error.ts';
import { alertHintFor, type Locator, type Screen, type StepEvent } from './screen.ts';
import { matchScreenshot, type ScreenshotContext, type ScreenshotOptions } from './screenshot.ts';
import { summarize } from './summary.ts';

export { AssertionError };

export interface ExpectOptions {
  /** 판정이 통과하기를 기다리는 상한(ms). 기본 5초: 액션(10초)보다 짧게 두어 "안 되는 판정" 이 빨리 드러나게 */
  timeoutMs?: number;
  /** 재관찰 간격(ms). locator 와 같은 이유로 100ms */
  pollMs?: number;
  /** 판정 한 건이 끝날 때(성공·실패 모두) 알린다. 러너가 스텝 기록에 쓴다 */
  onStep?: (step: StepEvent) => void;
  /** 판정 한 건을 시작하기 전에 기다린다(디버그 게이트 — Studio 가 스텝 앞에서 멈춘다). 기다린 시간은 스텝 시간에 넣지 않는다 */
  beforeStep?: (kind: StepEvent['kind'], instruction: string) => Promise<void>;
  /** 스크린샷 비교에 필요한 것(러너가 준다). 없으면 toHaveScreenshot 은 쓸 수 없다 */
  screenshot?: ScreenshotContext;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_POLL_MS = 100;

/**
 * 판정 규칙(specs/0002 러너 정책과 같다):
 * - 존재 판정(toBeVisible = 정확히 하나, toBeHidden = 하나도 없음)은 둘 이상 맞으면 .not 이어도 ambiguous 다(개수는 toHaveCount).
 * - 내용·상태 판정(toHaveText/…/toBeDisabled)은 노드가 정확히 하나일 때만 평가한다. 노드가 없으면 .not 이어도 "통과" 가
 *   아니라 기한까지 기다린다(없는 노드에 대한 공허한 참을 막는다).
 */
export interface LocatorAssertions {
  readonly not: LocatorAssertions;
  /** 정확히 하나 있다 */
  toBeVisible(): Promise<void>;
  /** 하나도 없다 */
  toBeHidden(): Promise<void>;
  toHaveText(text: string | RegExp): Promise<void>;
  toContainText(text: string): Promise<void>;
  toHaveValue(value: string | RegExp): Promise<void>;
  toBeChecked(): Promise<void>;
  toBeDisabled(): Promise<void>;
  toHaveCount(count: number): Promise<void>;
  /** 이 요소의 그림이 승인한 기준과 같다(spec 0006). 기한은 옵션의 timeoutMs(기본 15초). .not 은 없다 */
  toHaveScreenshot(name: string, options?: ScreenshotOptions): Promise<void>;
}

/** 화면 전체에 대한 판정 */
export interface ScreenAssertions {
  /** 화면 그림이 승인한 기준과 같다(spec 0006). 기한은 옵션의 timeoutMs(기본 15초) */
  toHaveScreenshot(name: string, options?: ScreenshotOptions): Promise<void>;
}

/** 한 번의 관찰에 대한 판정 결과. evaluable 이 false 면 판정할 대상이 없어(노드 없음) .not 이어도 통과가 아니다 */
interface Check { pass: boolean; actual: unknown; evaluable?: false }

type Matcher = (nodes: SemanticNode[]) => Check;

function single(nodes: SemanticNode[], locator: Locator): SemanticNode {
  if (nodes.length > 1) {
    throw new EngineError('ambiguous', `${locator.describe()} 에 맞는 노드가 ${nodes.length}개: ${summarize(nodes)}. 개수 판정은 toHaveCount 를 쓰세요`, { candidates: nodes.length });
  }
  return nodes[0]!;
}

function matchText(actual: string | undefined, expected: string | RegExp, contains: boolean): boolean {
  if (actual === undefined) return false;
  if (expected instanceof RegExp) return expected.test(actual);
  return contains ? actual.includes(expected) : actual === expected;
}

async function toHaveScreenshot(locator: Locator | undefined, name: string, o: ScreenshotOptions | undefined, options: ExpectOptions): Promise<void> {
  const ctx = options.screenshot;
  if (!ctx) throw new EngineError('unsupported-action', 'toHaveScreenshot 은 러너가 준 expect 에서만 쓸 수 있다');
  const instruction = `expect ${locator ? locator.describe() : 'screen'} toHaveScreenshot(${JSON.stringify(name)})`;
  await options.beforeStep?.('assert', instruction);
  const started = Date.now();
  try {
    await matchScreenshot(ctx, locator, name, o);
    options.onStep?.({ kind: 'assert', instruction, durationMs: Date.now() - started });
  } catch (e) {
    options.onStep?.({ kind: 'assert', instruction, durationMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

export function expect(screen: Screen, options?: ExpectOptions): ScreenAssertions;
export function expect(locator: Locator, options?: ExpectOptions): LocatorAssertions;
export function expect(target: Locator | Screen, options: ExpectOptions = {}): LocatorAssertions | ScreenAssertions {
  if ('getByRole' in target) return { toHaveScreenshot: (name, o) => toHaveScreenshot(undefined, name, o, options) };
  const locator = target;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;

  function build(negated: boolean): LocatorAssertions {
    async function run(name: string, expected: unknown, matcher: Matcher): Promise<void> {
      const instruction = `expect ${locator.describe()} ${negated ? 'not.' : ''}${name}${expected === undefined ? '' : `(${expected instanceof RegExp ? String(expected) : JSON.stringify(expected)})`}`;
      await options.beforeStep?.('assert', instruction);
      const started = Date.now();
      try {
        await runInner(name, expected, matcher);
        options.onStep?.({ kind: 'assert', instruction, durationMs: Date.now() - started });
      } catch (e) {
        options.onStep?.({ kind: 'assert', instruction, durationMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }

    async function runInner(name: string, expected: unknown, matcher: Matcher): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      const started = Date.now();
      let nodes: SemanticNode[] = [];
      let check: Check = { pass: false, actual: undefined };
      for (;;) {
        nodes = await locator.probe(deadline);
        check = matcher(nodes);
        if (check.evaluable !== false && check.pass !== negated) return;
        if (Date.now() >= deadline) break;
        await new Promise((r) => setTimeout(r, pollMs));
      }
      const waited = Date.now() - started;
      const want = `${negated ? 'not.' : ''}${name}(${expected === undefined ? '' : expected instanceof RegExp ? String(expected) : JSON.stringify(expected)})`;
      throw new AssertionError(name, expected, check.actual,
        `${locator.describe()} 가 ${want} 를 ${waited}ms 안에 만족하지 않음. 실제: ${JSON.stringify(check.actual)}. 마지막 관찰: ${summarize(nodes)}${await alertHintFor(locator)}`);
    }

    /** 노드가 정확히 하나일 때만 읽는 판정. secure 노드의 내용 읽기는 거부 */
    const reading = (name: string, expected: unknown, field: 'text' | 'value', contains: boolean) =>
      run(name, expected, (nodes) => {
        if (nodes.length === 0) return { pass: false, actual: '(노드 없음)', evaluable: false };
        const n = single(nodes, locator);
        if (n.states?.secure) throw new EngineError('secure-read', `${locator.describe()} 는 secure 노드라 ${field} 를 판정할 수 없음`, { ref: n.ref });
        return { pass: matchText(n[field], expected as string | RegExp, contains), actual: n[field] };
      });

    const state = (name: string, on: (n: SemanticNode) => boolean) =>
      run(name, undefined, (nodes) => {
        if (nodes.length === 0) return { pass: false, actual: '(노드 없음)', evaluable: false };
        const n = single(nodes, locator);
        return { pass: on(n), actual: n.states ?? {} };
      });

    return {
      get not() { return build(!negated); },
      toBeVisible: () => run('toBeVisible', undefined, (nodes) => { if (nodes.length > 1) single(nodes, locator); return { pass: nodes.length === 1, actual: `${nodes.length}개` }; }),
      toBeHidden: () => run('toBeHidden', undefined, (nodes) => { if (nodes.length > 1) single(nodes, locator); return { pass: nodes.length === 0, actual: `${nodes.length}개` }; }),
      toHaveText: (text) => reading('toHaveText', text, 'text', false),
      toContainText: (text) => reading('toContainText', text, 'text', true),
      toHaveValue: (value) => reading('toHaveValue', value, 'value', false),
      toBeChecked: () => state('toBeChecked', isChecked),
      toBeDisabled: () => state('toBeDisabled', (n) => n.states?.disabled === true),
      toHaveCount: (count) => run('toHaveCount', count, (nodes) => ({ pass: nodes.length === count, actual: nodes.length })),
      // "다르다" 는 판정은 아무 그림이나 통과시킨다
      toHaveScreenshot: (name, o) => (negated ? Promise.reject(new EngineError('unsupported-action', 'not.toHaveScreenshot 은 없다 — 달라야 할 것은 글자·상태로 판정한다')) : toHaveScreenshot(locator, name, o, options)),
    };
  }
  return build(false);
}
