// 다시 확인한 화면의 판정(spec 0010): 화면별 테스트가 멈추거나 끝난 자리의 화면을 기록과 견준다. 기기를 쓰지 않는다 — 테스트가 남긴 것만 읽는다.
// 규칙은 QA Factory 의 verify.py 를 옮긴 것이고, 같은 화면인지는 탐색이 쓰는 지문과 placesOf 로 본다. 이 기능만의 기준을 따로 두지 않는다.
import { locateInTree, systemAlertOf, describeSystemAlert, type AttemptResult, type GraphElement, type GraphQuery, type GraphScreen, type RecheckMark, type RecheckScenes, type RecheckWhy, type ScreenGraph, type ScreenRecheck, type SemanticNode, type StepKind } from '@sinclair/protocol';
import { choosersIn, flatTree, pathTo, placesOf, renamedOf, settledLook, type PathOptions, type PathStep, type ScreenPath } from '@sinclair/screen-graph';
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
function wordParts(parts: readonly Part[]): Part[] {
  const around = parts.filter((p) => p.list || p.control);
  return parts.filter((p) => !p.list && !p.control && p.label && p.label.length <= MAX_WORDING && !/\d/.test(p.label) && !around.some((a) => covers(a, p)));
}

/** 짚어 보일 것 하나. 자리는 그 화면의 좌표로 */
interface Mark extends Omit<RecheckMark, 'box'> { rect?: GraphElement['rect'] }
const marksOf = (on: Mark['on'], kind: Mark['kind'], list: ReadonlyArray<{ label: string; role?: string; rect?: GraphElement['rect'] }>): Mark[] =>
  list.slice(0, MAX_LISTED).map(({ label, role, rect }) => ({ on, kind, label, ...(role ? { role } : {}), ...(rect ? { rect } : {}) }));
/** 판정과 짚어 보일 것. back 은 앞의 이동이 되지 않아 아직 그 앞 화면에 있는 것, arrived 는 그 화면에 와서 견준 것 */
interface Judged { recheck: ScreenRecheck; marks: Mark[]; back?: boolean; arrived?: boolean }

/** 길의 조작마다 그것이 시작되는 스텝의 번호. 끝에 길을 다 간 뒤의 번호. 만든 테스트가 조작마다 남기는 스텝의 수(screen-tests)로 센다 */
function startsOf(path: ScreenPath, steps: Retrace['steps']): number[] {
  const starts = [0];
  for (const s of path.steps) {
    let i = starts.at(-1)!;
    if (s.toggle) {
      i++; // 버튼이 보이는지
      if (steps[i]?.kind === 'locator') i++; // 이미 눌러 둔 것이면 누르지 않는다
      i++; // 누른 뒤의 이름
    } else i += s.tool === 'type' && s.to ? 2 : 1;
    starts.push(i);
  }
  return starts;
}
/** 길의 몇 번째 조작에서 멈췄나. 길을 다 가서 확인하다 멈췄으면 길의 길이 */
function stoppedAt(path: ScreenPath, steps: Retrace['steps']): number {
  const k = startsOf(path, steps).slice(1).findIndex((next) => next > steps.length - 1);
  return k < 0 ? path.steps.length : k;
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

/** 간 화면을 기록과 견준다. failed 는 보이지 않은 확인할 것과, 지금 화면에서 그것에 맞는 것들 */
function compare(graph: ScreenGraph, target: GraphScreen, view: View, mask: (t: string) => string, failed: { query?: GraphQuery | undefined; many: boolean; found: readonly SemanticNode[] } | undefined): Judged {
  const check = failed?.query ? [wordOf(failed.query)].filter(Boolean) : [];
  const judged = (recheck: ScreenRecheck, marks: Mark[] = []): Judged => ({ recheck, marks, arrived: true });
  const wanted = (): Mark[] => check.flatMap((label) => marksOf('expected', 'missing', [{ label, ...recordedAt(target, failed!.query!) }]));
  const doubled = (): Mark[] => check.flatMap((label) => marksOf('actual', 'many', failed!.found.map((n) => ({ label, role: n.role, ...(n.rect ? { rect: n.rect } : {}) }))));
  // 옛 지도는 요소를 적는 방식이 달라 하나씩 견줄 수 없다
  if (!readsAlike(graph)) return judged({ ...NONE, verdict: failed ? 'changed' : 'same', ...(failed?.many ? { added: check } : { missing: check }) }, failed?.many ? doubled() : wanted());
  if (failed?.many) return judged({ ...NONE, verdict: 'changed', added: check }, doubled());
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
  const [before, after] = (target.titles?.length ?? 0) > 1 ? [[], []] : [wordParts(look), wordParts(now)];
  const [were, are] = [uniq(before.map((p) => p.label)), uniq(after.map((p) => p.label))];
  const gone = were.filter((w) => !are.includes(w)), fresh = are.filter((w) => !were.includes(w));
  // 비어 있다가 채워진 화면은 문구가 늘거나 줄기만 한다. 고쳐 쓴 문구는 둘 다 있다
  const words = gone.length && fresh.length ? { gone, fresh } : {};
  const wordMarks = (): Mark[] => [...marksOf('expected', 'gone', before.filter((p) => gone.includes(p.label))), ...marksOf('actual', 'fresh', after.filter((p) => fresh.includes(p.label)))];
  const named = (list: Part[]): string[] => uniq(list.map((p) => p.label || `이름 없는 ${p.role}`));
  if (missing.length || added.length) return judged({ ...NONE, ...words, verdict: 'changed', missing: named(missing), added: named(added) }, [...marksOf('expected', 'missing', missing), ...marksOf('actual', 'added', added), ...(words.gone ? wordMarks() : [])]);
  if (gone.length && fresh.length) return judged({ ...NONE, ...words, verdict: 'reworded' }, wordMarks());
  if (!failed) return judged({ ...NONE, verdict: 'same' });
  // 확인할 것이 안 보이는데 버튼은 기록과 같다. 처음 본 모습 그대로면 그 문구가 없어진 것이고, 탐색할 때 본 다른 모습이면 앱에 남은 상태다
  if (gone.length && view.fingerprint === target.fingerprints[0]) return judged({ ...NONE, verdict: 'reworded', gone }, marksOf('expected', 'gone', before.filter((p) => gone.includes(p.label))));
  // 늦게 나타나 지금은 다 보이는 것도 기록과 같다
  return isKnown || isAway || !check.length ? judged({ ...NONE, verdict: 'same' }) : judged({ ...NONE, verdict: 'changed', missing: check }, wanted());
}

/** 기록한 화면에서 그 질의가 가리키는 것의 역할과 자리 */
function recordedAt(screen: GraphScreen, q: GraphQuery): { role?: string; rect?: GraphElement['rect'] } {
  const at = locateInTree(flatTree(screen.elements), q)[0], e = at && screen.elements[Number(at.ref)];
  return e ? { role: e.role, ...(e.rect ? { rect: e.rect } : {}) } : {};
}

/** 화면 하나의 판정. 기기나 테스트 탓에 끝나지 못한 것이면 undefined */
export const recheckScreen = (graph: ScreenGraph, screen: string, ran: Retrace, options: RecheckOptions = {}): ScreenRecheck | undefined => recheckTest(graph, screen, ran, options).recheck;

/** 판정과, 그것을 화면으로 보일 것. 화면으로 보일 것은 테스트가 돈 만큼 있다: 기한처럼 화면 탓이 아닌 실패에도 어디까지 갔는지는 보인다 */
export interface RecheckedTest { recheck?: ScreenRecheck; scenes?: RecheckScenes }
export function recheckTest(graph: ScreenGraph, screen: string, ran: Retrace, { mask = (t) => t, ...options }: RecheckOptions = {}): RecheckedTest {
  const target = graph.screens.find((s) => s.id === screen);
  if (!target || (ran.result !== 'passed' && ran.result !== 'failed')) return {};
  const found = ran.edited ? undefined : pathTo(graph, screen, options);
  const path = found?.ok ? found.path : undefined;
  const judged = judge(graph, target, ran, mask, options, path);
  // 고쳐 쓴 테스트가 실패했는데 화면은 기록과 같으면, 사람이 더한 확인이 걸린 것이다: 같음이라고 덮지 않는다
  const isOwnCheck = ran.edited && ran.result === 'failed' && judged?.recheck.verdict === 'same';
  const scenes = scenesOf(graph, target, ran, options, path, judged);
  return { ...(judged && !isOwnCheck ? { recheck: judged.recheck } : {}), ...(scenes ? { scenes } : {}) };
}

type Size = NonNullable<GraphScreen['size']>;
/** 화면 전체의 크기. 알림창 같은 작은 창이 앞에 있으면 트리의 크기는 그 창의 것이다: 기록한 화면 가운데 가장 큰 것에 들어가면 그것이 화면이다 */
function wholeOf(graph: ScreenGraph, size: Size | undefined): Size | undefined {
  const full = graph.screens.reduce<Size | undefined>((m, { size: s }) => (s && (!m || s.width * s.height > m.width * m.height) ? s : m), undefined);
  return size && full && size.width <= full.width && size.height <= full.height ? full : size;
}
/** 화면의 너비를 1 로 본 자리. 화면 밖이면 undefined */
function boxIn(size: Size | undefined, r: GraphElement['rect']): RecheckMark['box'] {
  if (!r || !size?.width || !size.height) return undefined;
  const [x, y] = [Math.max(0, r.x), Math.max(0, r.y)], width = Math.min(size.width, r.x + r.width) - x, height = Math.min(size.height, r.y + r.height) - y;
  return width > 0 && height > 0 ? { x: x / size.width, y: y / size.width, width: width / size.width, height: height / size.width } : undefined;
}

/** 누르려던 것의 역할과 자리. 글자로 찾는 버튼이면 글자가 아니라 그것을 담은 버튼 */
function pressedAt(screen: GraphScreen, { find, move }: PathStep): ReturnType<typeof recordedAt> {
  const key = screen.actions.find((a) => a.id === move?.action)?.element, e = key === undefined ? undefined : screen.elements.find((x) => x.key === key);
  return e ? { role: e.role, ...(e.rect ? { rect: e.rect } : {}) } : recordedAt(screen, find);
}

function scenesOf(graph: ScreenGraph, target: GraphScreen, ran: Retrace, options: Pick<RecheckOptions, 'from'>, path: ScreenPath | undefined, judged: Judged | undefined): RecheckScenes | undefined {
  const last = ran.steps.length - 1;
  if (last < 0) return undefined;
  // 길을 모르면(고쳐 쓴 테스트) 그 화면 하나만
  const hops = path?.steps.flatMap((s, k) => (s.to ? [{ k, to: s.to.id, label: s.label }] : [])) ?? [];
  const screens = path ? [options.from ?? graph.root, ...hops.map((h) => h.to)] : [target.id];
  const end = screens.length - 1, reached = ran.result === 'passed' || !path || judged?.arrived ? end : hops.filter((h) => h.k < stoppedAt(path, ran.steps)).length;
  const at = Math.max(0, judged?.back ? reached - 1 : reached), starts = path ? startsOf(path, ran.steps) : [];
  const stops = screens.map((screen, i): RecheckScenes['stops'][number] => {
    // 지나온 화면은 떠나기 바로 앞 스텝이 남긴 것이다. 처음 화면은 누르기 전에 남긴 것이 없다
    const hop = hops[i], step = i === at ? last : i < at && hop ? starts[hop.k]! - 1 : -1;
    return { screen, ...(hop ? { press: hop.label } : {}), ...(step >= 0 && step <= last ? { step } : {}) };
  });
  const now = ran.root?.rect, expected = wholeOf(graph, graph.screens.find((s) => s.id === screens[at])?.size);
  // 창이 화면의 왼쪽 위에서 시작하면 화면을 채운 것이다: 탐색한 폰과 크기가 달라도 그 크기가 맞다
  const actual = now && (now.x > 0 || now.y > 0) ? wholeOf(graph, { width: now.x + now.width, height: now.y + now.height }) : now;
  const marks = (judged?.marks ?? []).map(({ rect, ...m }): RecheckMark => { const box = boxIn(m.on === 'expected' ? expected : actual, rect); return { ...m, ...(box ? { box } : {}) }; });
  // 번호는 기대한 화면부터, 위에서 아래로. 자리를 모르는 것은 그 화면의 끝에
  const place = ({ on, box }: RecheckMark): number[] => [on === 'expected' ? 0 : 1, box?.y ?? 1, box?.x ?? 1];
  marks.sort((a, b) => { const [p, q] = [place(a), place(b)]; return p[0]! - q[0]! || p[1]! - q[1]! || p[2]! - q[2]!; });
  return { stops, at, marks };
}

function judge(graph: ScreenGraph, target: GraphScreen, ran: Retrace, mask: (t: string) => string, options: Pick<RecheckOptions, 'from'>, path: ScreenPath | undefined): Judged | undefined {
  const { root } = ran, screen = target.id, isPassed = ran.result === 'passed';
  const stop = (verdict: 'blocked' | 'unsure', why: RecheckWhy, marks: Mark[] = []): Judged => ({ recheck: { ...NONE, verdict, why }, marks });
  if (!isPassed && ran.crashed) return stop('blocked', { kind: 'crash' });
  const last = ran.steps.at(-1);
  if (!isPassed && (!last?.failed || !ABOUT_SCREEN.has(ran.errorCode ?? ''))) return undefined;
  if (!root) return isPassed ? { recheck: { ...NONE, verdict: 'same' }, marks: [], arrived: true } : undefined;
  const view = viewOf(root, graph.app.platform), many = ran.errorCode === 'ambiguous';
  const at = isPassed ? Infinity : path ? stoppedAt(path, ran.steps) : last!.kind === 'assert' ? Infinity : -1;
  const arrived = at >= (path?.steps.length ?? 0), step = path?.steps[at];
  /** 마지막으로 화면을 넘긴 조작과, 그것을 누른 화면 */
  const moved = path?.steps.slice(0, at === -1 ? 0 : at).findLast((s) => s.to);
  const pressed = moved ? { label: moved.label } : {}, left = moved?.move!.from;
  const source = moved ? moved.to!.id : options.from ?? graph.root;
  /** 눌렀는데 아직 그 화면이다 */
  const stuck = (): Judged => ({ ...stop('blocked', { kind: 'stuck', label: moved!.label }, marksOf('actual', 'pressed', locateInTree(root, moved!.find).slice(0, 1).map((n) => ({ ...n, label: moved!.label })))), back: true });
  if (isPassed) {
    // 확인할 글자가 떠나온 화면에도 다 있으면(탭의 이름) 넘어가지 않고도 통과한다
    const place = exactly(graph, view, [screen]);
    if (!place || place === screen) return compare(graph, target, view, mask, undefined);
    return place === left ? stuck() : stop('unsure', { kind: 'elsewhere', screen: place, ...pressed });
  }
  if (ran.app && graph.app.id && ran.app !== graph.app.id) return stop('blocked', { kind: 'left', ...pressed });
  const alert = systemAlertOf(root);
  if (alert) return stop('unsure', { kind: 'alert', text: describeSystemAlert(alert) });
  const expected = arrived ? [screen] : [source, ...(left ? [left] : [])];
  const place = exactly(graph, view, expected) ?? nearly(graph, root, expected);
  /** 보이지 않거나 둘 이상이라 걸린 확인할 것 */
  const query = arrived ? path?.checks.find((q) => locateInTree(root, q).length !== 1) : undefined;
  const failed = { query, many: arrived && many, found: query ? locateInTree(root, query) : [] };
  if (place === screen) return compare(graph, target, view, mask, failed);
  if (left && place === left && (arrived || place !== source)) return stuck();
  if (place && (arrived || place !== source)) return stop('unsure', { kind: 'elsewhere', screen: place, ...pressed });
  if (arrived) return view.loading && !target.loading ? stop('unsure', { kind: 'loading' }) : compare(graph, target, view, mask, failed);
  // 가는 길의 화면이 기록과 달라도 여기서 더 갈 수 없었던 것이다: 그 화면이 어떻게 달라졌는지는 그 화면의 판정이 말한다
  const label = step?.label ?? '', there = step ? locateInTree(root, step.find) : [];
  const kind = many || there.length > 1 ? 'many' : !there.length ? 'gone' : there[0]!.states?.disabled ? 'disabled' : 'stuck';
  const before = graph.screens.find((s) => s.id === source);
  return stop('blocked', { kind, label }, kind === 'gone' ? (step && before ? marksOf('expected', 'missing', [{ label, ...pressedAt(before, step) }]) : []) : marksOf('actual', kind === 'stuck' ? 'pressed' : kind, there.map((n) => ({ ...n, label }))));
}
