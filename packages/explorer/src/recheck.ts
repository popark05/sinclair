// 다시 확인한 화면의 판정(spec 0010): 화면별 테스트가 멈추거나 끝난 자리의 화면을 기록과 견준다. 기기를 쓰지 않는다 — 테스트가 남긴 것만 읽는다.
// 규칙은 QA Factory 의 verify.py 를 옮긴 것이고, 같은 화면인지는 탐색이 쓰는 지문과 placesOf 로 본다. 이 기능만의 기준을 따로 두지 않는다.
import { locateInTree, systemAlertOf, describeSystemAlert, type AttemptResult, type GraphElement, type GraphQuery, type GraphScreen, type RecheckWhy, type ScreenGraph, type ScreenRecheck, type SemanticNode, type StepKind } from '@sinclair/protocol';
import { choosersIn, pathTo, placesOf, renamedOf, settledLook, type PathOptions, type ScreenPath } from '@sinclair/screen-graph';
import { readsAlike } from './resume.ts';
import { signatureOf, signatureOfKey, viewOf, type SeenElement, type View } from './view.ts';

/** 화면별 테스트 하나가 남긴 것 */
export interface Retrace {
  result: AttemptResult;
  errorCode?: string | undefined;
  /** 돈 스텝들. 실패했으면 마지막 것이 실패한 스텝이다 */
  steps: ReadonlyArray<{ kind: StepKind; failed?: boolean }>;
  /** 마지막 스텝 뒤의 화면 */
  root?: SemanticNode | undefined;
  /** 그때의 앱. 모르면 없다 */
  app?: string | undefined;
  /** 테스트가 도는 동안 앱이 죽었다 */
  crashed?: boolean;
  /** 사람이 고쳐 쓴 테스트: 스텝이 기록한 길과 맞지 않는다 */
  edited?: boolean;
}
export interface RecheckOptions extends Pick<PathOptions, 'from' | 'avoid'> {
  /** 남긴 화면에서 개인정보를 가린 규칙. 기록한 글에도 해야 견줄 수 있다 */
  mask?: (text: string) => string;
}

/** 화면을 보고 판정할 수 있는 실패. 나머지(기기 없음, 기한, 파일 오류, 중지)는 화면 탓이 아니다 */
const ABOUT_SCREEN: ReadonlySet<string> = new Set(['assertion', 'not-found', 'not-actionable', 'ambiguous']);
const MAX_LISTED = 12;
const MAX_WORDING = 80;

const uniq = (list: string[]): string[] => [...new Set(list)].slice(0, MAX_LISTED);
const labelOfKey = (key: string): string => key.replace(/#[1-9]\d*$/, '').split('|').slice(2).join('|');
const kindOfKey = (key: string): string => key.split('|').slice(0, 2).join('|');
const wordOf = (q: GraphQuery): string => q.name ?? q.text ?? q.testId ?? '';

/** 견줄 요소 하나. 기록한 것과 지금 것을 같은 모양으로 */
interface Part { key: string; signature: string; label: string; role: string; rect?: GraphElement['rect']; control: boolean; list: boolean; selected: boolean }
const fromRecord = (e: GraphElement, mask: (t: string) => string): Part => {
  // 가린 것이 없으면 key 를 그대로 둔다: 지문과 같은 값이어야 한다
  const label = mask(labelOfKey(e.key)), key = label === labelOfKey(e.key) ? e.key : `${kindOfKey(e.key)}|${label}`;
  return { key, signature: signatureOfKey(key, e.does?.includes('type') ?? false), label, role: e.role, ...(e.rect ? { rect: e.rect } : {}), control: !!e.does?.some((d) => d !== 'scroll') || e.states?.selected === true || e.states?.checked === true, list: e.does?.includes('scroll') ?? false, selected: e.states?.selected === true };
};
const fromView = (e: SeenElement): Part => ({ key: e.key, signature: signatureOf(e), label: labelOfKey(e.key), role: e.role, ...(e.node.rect ? { rect: e.node.rect } : {}), control: e.selected || e.does.some((d) => d !== 'scroll'), list: e.does.includes('scroll'), selected: e.selected });

const covers = (o: Part, i: Part): boolean => !!o.rect && !!i.rect && o.rect.x <= i.rect.x && o.rect.y <= i.rect.y && i.rect.x + i.rect.width <= o.rect.x + o.rect.width && i.rect.y + i.rect.height <= o.rect.y + o.rect.height;
/** 화면의 것인 문구: 버튼과 목록 밖의, 숫자 없는 글자. 목록 안의 글자는 내용이라 올 때마다 다르다 */
function wording(parts: readonly Part[]): string[] {
  const around = parts.filter((p) => p.list || p.control);
  return uniq(parts.filter((p) => !p.list && !p.control && p.label && p.label.length <= MAX_WORDING && !/\d/.test(p.label) && !around.some((a) => covers(a, p))).map((p) => p.label));
}

/** 길의 몇 번째 조작에서 멈췄나. 길을 다 가서 확인하다 멈췄으면 길의 길이. 만든 테스트가 조작마다 남기는 스텝의 수(screen-tests)로 센다 */
function stoppedAt(path: ScreenPath, steps: Retrace['steps']): number {
  const last = steps.length - 1;
  let i = 0;
  for (const [k, s] of path.steps.entries()) {
    if (s.toggle) {
      i++; // 버튼이 보이는지
      if (i <= last && steps[i]!.kind === 'locator') i++; // 이미 눌러 둔 것이면 누르지 않는다
      i++; // 누른 뒤의 이름
    } else i += s.tool === 'type' && s.to ? 2 : 1;
    if (i > last) return k;
  }
  return path.steps.length;
}

/** 탐색이 이 화면을 봤다면 어느 화면으로 알아봤을까: 지문과 제목이 같은 것. prefer 가 있으면 그것 */
function exactly(graph: ScreenGraph, view: View, prefer: readonly string[]): string | undefined {
  const known = graph.screens.filter((s) => s.fingerprints.includes(view.fingerprint) && ((s.titles ?? [s.title]).includes(view.title) || s.selections?.some((x) => x.length > 0 && x.join('\n') === view.selection.join('\n'))));
  return (known.find((s) => prefer.includes(s.id)) ?? known[0])?.id;
}
/** 똑같지 않으면 있을 만한 화면(prefer)부터, 그다음 가장 가까운 것 */
function nearly(graph: ScreenGraph, root: SemanticNode, prefer: readonly string[]): string | undefined {
  const places = placesOf(graph);
  return prefer.find((id) => places.isAt(root, id)) ?? places.nearest(root)?.id;
}

const NONE = { missing: [], added: [], gone: [], fresh: [] };

/** 값이 붙는 버튼('Topping, Sprinkles')의 값은 앱이 기억하는 상태다: 이름이 같은 것끼리 하나씩 짝지어 뺀다. 짝이 없으면 정말 없어지거나 생긴 것이다 */
function withoutValues(graph: ScreenGraph, missing: readonly Part[], added: readonly Part[], look: readonly Part[], now: readonly Part[]): [missing: Part[], added: Part[]] {
  const { values } = choosersIn(graph), had = new Set(look.map((p) => p.signature));
  // 탐색하며 골라 본 값이면 새로 생긴 것(added)에 들지 않으니, 지금 화면에서 찾는다
  const free = now.filter((p) => p.control && !had.has(p.signature)), paired = new Set<Part>();
  const gone = missing.filter((m) => {
    const other = values.baseOf(m.key) === undefined ? undefined : free.find((p) => !paired.has(p) && values.same(m.key, p.key));
    if (other) paired.add(other);
    return !other;
  });
  return [gone, added.filter((p) => !paired.has(p))];
}

/**
 * 고르는 메뉴는 고른 것이 보이게 밀려 열린다: 고른 것이 기록과 다르면 보이는 곳도 다르다. 두 모습에 함께 보이는 것들 사이에 있는 것만 견줄 수 있다.
 * 그 밖의 고를 것은 밀려서 안 보이거나 새로 보인 것일 수 있어 뺀다. 고른 것이 기록과 같으면 같은 곳이 보여야 하니 아무것도 빼지 않는다
 */
function scrolledAway(graph: ScreenGraph, target: GraphScreen, look: readonly Part[], now: readonly Part[]): ReadonlySet<Part> {
  const [was, is] = [look.find((p) => p.selected), now.find((p) => p.selected)];
  if (!choosersIn(graph).opened.has(target.id) || !was || !is || was.signature === is.signature) return new Set();
  const choices = (parts: readonly Part[], on: Part): Part[] => { const list = parts.find((p) => p.list && covers(p, on)); return parts.filter((p) => p.control && !p.list && kindOfKey(p.key) === kindOfKey(on.key) && (!list || covers(list, p))); };
  const [before, after] = [choices(look, was), choices(now, is)];
  const outside = (of: readonly Part[], other: readonly Part[]): Part[] => {
    const both = new Set(other.map((p) => p.signature)), from = of.findIndex((p) => both.has(p.signature)), to = of.findLastIndex((p) => both.has(p.signature));
    return of.filter((_, i) => from < 0 || i < from || i > to);
  };
  return new Set([...outside(before, after), ...outside(after, before)]);
}

/** 간 화면을 기록과 견준다. failed 는 보이지 않은 확인할 것 */
function compare(graph: ScreenGraph, target: GraphScreen, view: View, mask: (t: string) => string, failed: { query?: GraphQuery | undefined; many: boolean } | undefined): ScreenRecheck {
  const check = failed?.query ? [wordOf(failed.query)].filter(Boolean) : [];
  // 옛 지도는 요소를 적는 방식이 달라 하나씩 견줄 수 없다
  if (!readsAlike(graph)) return { ...NONE, verdict: failed ? 'changed' : 'same', ...(failed?.many ? { added: check } : { missing: check }) };
  if (failed?.many) return { ...NONE, verdict: 'changed', added: check };
  const look = settledLook(graph, target).elements.map((e) => fromRecord(e, mask)), now = view.elements.map(fromView);
  const isKnown = target.fingerprints.includes(view.fingerprint);
  let missing: Part[] = [], added: Part[] = [], isAway = false;
  if (!isKnown) {
    const here = new Set(now.map((p) => p.signature));
    const recorded = new Set([...target.elements.map((e) => fromRecord(e, mask).signature), ...target.actions.flatMap((a) => (a.element ? [signatureOfKey(a.element, a.tool === 'type')] : []))]);
    missing = look.filter((p) => p.control && !here.has(p.signature));
    added = now.filter((p) => p.control && !recorded.has(p.signature));
    // 누르면 이름이 바뀌는 버튼(저장 ↔ 저장됨)은 앱에 남은 상태다
    for (const [kind, names] of renamedOf(graph)) {
      const mine = (p: Part): boolean => kindOfKey(p.key) === kind && names.has(p.label);
      if (look.some(mine) && now.some(mine)) { missing = missing.filter((p) => !mine(p)); added = added.filter((p) => !mine(p)); }
    }
    const away = scrolledAway(graph, target, look, now);
    [missing, added] = withoutValues(graph, missing.filter((p) => !away.has(p)), added.filter((p) => !away.has(p)), look, now);
    // 밀려서 안 보이는 것을 확인하다 실패했다: 화면은 기록과 같다
    isAway = [...away].some((p) => p.label === check[0]);
  }
  // 여러 항목(상품, 주제)을 대신하는 화면의 글자는 항목마다 다르다
  const [before, after] = (target.titles?.length ?? 0) > 1 ? [[], []] : [wording(look), wording(now)];
  const gone = before.filter((w) => !after.includes(w)), fresh = after.filter((w) => !before.includes(w));
  // 비어 있다가 채워진 화면은 문구가 늘거나 줄기만 한다. 고쳐 쓴 문구는 둘 다 있다
  const words = gone.length && fresh.length ? { gone, fresh } : {};
  const named = (list: Part[]): string[] => uniq(list.map((p) => p.label || `이름 없는 ${p.role}`));
  if (missing.length || added.length) return { ...NONE, ...words, verdict: 'changed', missing: named(missing), added: named(added) };
  if (gone.length && fresh.length) return { ...NONE, ...words, verdict: 'reworded' };
  if (!failed) return { ...NONE, verdict: 'same' };
  // 확인할 것이 안 보이는데 버튼은 기록과 같다. 처음 본 모습 그대로면 그 문구가 없어진 것이고, 탐색할 때 본 다른 모습이면 앱에 남은 상태다
  if (gone.length && view.fingerprint === target.fingerprints[0]) return { ...NONE, verdict: 'reworded', gone };
  // 늦게 나타나 지금은 다 보이는 것도 기록과 같다
  return isKnown || isAway || !check.length ? { ...NONE, verdict: 'same' } : { ...NONE, verdict: 'changed', missing: check };
}

/** 화면 하나의 판정. 기기나 테스트 탓에 끝나지 못한 것이면 undefined */
export function recheckScreen(graph: ScreenGraph, screen: string, ran: Retrace, options: RecheckOptions = {}): ScreenRecheck | undefined {
  const judged = judge(graph, screen, ran, options);
  // 고쳐 쓴 테스트가 실패했는데 화면은 기록과 같으면, 사람이 더한 확인이 걸린 것이다: 같음이라고 덮지 않는다
  return ran.edited && ran.result === 'failed' && judged?.verdict === 'same' ? undefined : judged;
}

function judge(graph: ScreenGraph, screen: string, ran: Retrace, { mask = (t) => t, ...options }: RecheckOptions): ScreenRecheck | undefined {
  const target = graph.screens.find((s) => s.id === screen), { root } = ran;
  const isPassed = ran.result === 'passed';
  if (!target || (!isPassed && ran.result !== 'failed')) return undefined;
  const stop = (verdict: 'blocked' | 'unsure', why: RecheckWhy): ScreenRecheck => ({ ...NONE, verdict, why });
  if (!isPassed && ran.crashed) return stop('blocked', { kind: 'crash' });
  const last = ran.steps.at(-1);
  if (!isPassed && (!last?.failed || !ABOUT_SCREEN.has(ran.errorCode ?? ''))) return undefined;
  const found = ran.edited ? undefined : pathTo(graph, screen, options);
  const path = found?.ok ? found.path : undefined;
  if (!root) return isPassed ? { ...NONE, verdict: 'same' } : undefined;
  const view = viewOf(root, graph.app.platform), many = ran.errorCode === 'ambiguous';
  const at = isPassed ? Infinity : path ? stoppedAt(path, ran.steps) : last!.kind === 'assert' ? Infinity : -1;
  const arrived = at >= (path?.steps.length ?? 0), step = path?.steps[at];
  /** 마지막으로 화면을 넘긴 조작과, 그것을 누른 화면 */
  const moved = path?.steps.slice(0, at === -1 ? 0 : at).findLast((s) => s.to);
  const pressed = moved ? { label: moved.label } : {}, left = moved?.move!.from;
  const source = moved ? moved.to!.id : options.from ?? graph.root;
  if (isPassed) {
    // 확인할 글자가 떠나온 화면에도 다 있으면(탭의 이름) 넘어가지 않고도 통과한다
    const place = exactly(graph, view, [screen]);
    if (!place || place === screen) return compare(graph, target, view, mask, undefined);
    return place === left ? stop('blocked', { kind: 'stuck', label: moved!.label }) : stop('unsure', { kind: 'elsewhere', screen: place, ...pressed });
  }
  if (ran.app && graph.app.id && ran.app !== graph.app.id) return stop('blocked', { kind: 'left', ...pressed });
  const alert = systemAlertOf(root);
  if (alert) return stop('unsure', { kind: 'alert', text: describeSystemAlert(alert) });
  const expected = arrived ? [screen] : [source, ...(left ? [left] : [])];
  const place = exactly(graph, view, expected) ?? nearly(graph, root, expected);
  /** 보이지 않거나 둘 이상이라 걸린 확인할 것 */
  const failed = { query: arrived ? path?.checks.find((q) => locateInTree(root, q).length !== 1) : undefined, many: arrived && many };
  if (place === screen) return compare(graph, target, view, mask, failed);
  if (left && place === left && (arrived || place !== source)) return stop('blocked', { kind: 'stuck', label: moved!.label });
  if (place && (arrived || place !== source)) return stop('unsure', { kind: 'elsewhere', screen: place, ...pressed });
  if (arrived) return view.loading && !target.loading ? stop('unsure', { kind: 'loading' }) : compare(graph, target, view, mask, failed);
  // 가는 길의 화면이 기록과 달라도 여기서 더 갈 수 없었던 것이다: 그 화면이 어떻게 달라졌는지는 그 화면의 판정이 말한다
  const label = step?.label ?? '', there = step ? locateInTree(root, step.find) : [];
  return stop('blocked', { kind: many || there.length > 1 ? 'many' : !there.length ? 'gone' : there[0]!.states?.disabled ? 'disabled' : 'stuck', label });
}
