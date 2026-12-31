// 목표를 하는 세션이 지나간 화면과 한 조작을 곁에서 적는다(spec 0008 "세션을 지도에"). 지도에 잇는 것은 세션이 끝난 뒤 joinSession 이 한다.
//
// 세션을 느리게 하지 않으려고, 그림·앞 화면 앱·앱 로그는 화면을 준 바로 뒤(모델이 다음 할 일을 고르는 동안)에 읽는다. 그 사이 온 조작은 읽기가 끝나기를 기다린다.
// 세션이 넣은 글자는 비밀값일 수 있어 지도에 남기지 않는다. 여기서 기억하는 것은 그 글자를 지우는 데만 쓰고, 세션과 함께 버린다.
import { systemAlertOf, type DeviceLogsResult, type Engine, type GraphPlatform, type NodeAction, type Observation, type ObserveOptions, type SemanticNode } from '@sinclair/protocol';
import { errorDialog, permissionButton, type ErrorDialog } from './problems.ts';
import { viewOf } from './view.ts';

/** 지도의 조작이 되는 것. other 는 지도에 적지 않는 것: 글자를 넣은 것(넣은 글자가 있어야 같은 곳에 간다), 좌표로 누른 것, 길게 누른 것 */
export type Did = { tool: 'tap' | 'scroll'; ref: string } | { tool: 'back' | 'launch' | 'other' };
/** 조작 하나와 그 뒤에 잠잠해진 화면. 첫 토막에는 조작이 없다 */
export interface Segment { at: number; did?: Did; seen?: Observation; /** 이 조작 뒤에 뜬 앱 오류 창 */ dialog?: Pick<ErrorDialog, 'kind' | 'title'> }
export interface SessionWalk {
  segments: Segment[];
  /** 읽은 앱 로그들과 물은 때 */
  logs: Array<{ log: DeviceLogsResult; askedAt: number }>;
  /** 세션이 넣은 글자와 넣은 때. 지도와 기록에서 지우는 데만 쓴다 */
  typed: Array<{ text: string; at: number }>;
  endedAt: number;
}

/** 로그는 이만큼마다 읽어 둔다: 기기의 로그는 오래된 것부터 버려진다 */
const LOG_EVERY_MS = 20_000;
/** 화면을 주고 이만큼 조용하면 모델이 생각하는 중이다. 한 답에 이어서 하는 조작(글자 넣고 누르기)은 곧바로 온다 */
const IDLE_MS = 150;
/** 화면 하나에 한 글자짜리 버튼이 이만큼이면 키패드다. 누른 순서가 PIN 이다 */
const KEYPAD_KEYS = 8;
const labelOf = (n: SemanticNode): string => (n.name || n.text || (n.children ?? []).map(labelOf).find(Boolean) || '').trim();
const walkTree = (n: SemanticNode, f: (n: SemanticNode) => void): void => { f(n); n.children?.forEach((c) => walkTree(c, f)); };
const find = (n: SemanticNode, ref: string): SemanticNode | undefined => (n.ref === ref ? n : n.children?.map((c) => find(c, ref)).find(Boolean));
const isKey = (n: SemanticNode): boolean => [...labelOf(n)].length === 1;
function onKeypad(root: SemanticNode, ref: string): boolean {
  const n = find(root, ref);
  if (!n || !isKey(n)) return false;
  let keys = 0;
  walkTree(root, (x) => { if ((x.name || x.text) && isKey(x)) keys++; });
  return keys >= KEYPAD_KEYS;
}

export interface SessionWatch {
  /** 세션에 원래 엔진 대신 준다 */
  engine: Engine;
  /** 읽던 것을 마치고 적은 것을 준다. failed: 세션이 실패했다(iPhone 은 이때만 크래시 기록을 묻는다: 없어도 6초를 기다린다) */
  finish(o?: { failed?: boolean }): Promise<SessionWalk>;
}

export function watchSession(inner: Engine, platform: GraphPlatform, { idleMs = IDLE_MS } = {}): SessionWatch {
  const segments: Segment[] = [{ at: Date.now() }], logs: SessionWalk['logs'] = [], typed: SessionWalk['typed'] = [];
  const pictured = new Set<string>();
  /** 토막 → 그 화면에서 따로 읽은 것 */
  const extras = new WeakMap<Segment, { print: string; pixels?: Uint8Array; foreground?: Observation['foreground'] }>();
  let logAt = Date.now(), busy: Promise<void> = Promise.resolve(), timer: NodeJS.Timeout | undefined;
  const print = (o: Observation): string => viewOf(o.root, platform, o.location).fingerprint;
  const now = (): Segment => segments.at(-1)!;
  const begin = (did: Did): void => { segments.push({ at: Date.now(), did }); };

  const readLogs = async (): Promise<void> => {
    if (!inner.diagnostics) return;
    const askedAt = Date.now(), log = await inner.diagnostics({ sinceMs: askedAt - logAt + 1_000 }).catch(() => undefined);
    if (log) { logs.push({ log, askedAt }); logAt = askedAt; }
  };
  /** 세션이 방금 본 화면 s 에서, 다음 조작을 기다리는 동안 */
  const meanwhile = async (s: Segment, seen: Observation): Promise<void> => {
    if (!extras.has(s)) {
      const known = print(seen), typedShown = shows(seen.root, typed);
      // 넣은 글자가 보이는 화면은 찍지 않는다. 그림은 처음 보는 모습에서만
      const picture = !pictured.has(known) && !typedShown;
      // iPhone 은 앞 화면 앱을 알려 주지 않는다: 그림이 필요 없으면 읽지 않는다
      const again = picture || platform !== 'ios' ? await inner.observe({ foreground: true, ...(picture ? { pixels: true } : {}) }).catch(() => undefined) : undefined;
      if (again) {
        const at = print(again);
        if (again.pixels?.length) pictured.add(at);
        extras.set(s, { print: at, ...(again.pixels?.length && !shows(again.root, typed) ? { pixels: again.pixels } : {}), ...(again.foreground ? { foreground: again.foreground } : {}) });
      }
    }
    if (platform !== 'ios' && Date.now() - logAt > LOG_EVERY_MS) await readLogs();
  };
  /** 세션이 기기를 쓰려 한다: 아직 시작하지 않은 읽기는 그만두고, 하던 것은 기다린다 */
  const turn = (): Promise<void> => { clearTimeout(timer); return busy; };

  const observe = async (o?: ObserveOptions): Promise<Observation> => {
    await turn();
    const seen = await inner.observe(o), s = now();
    s.seen = seen;
    timer = setTimeout(() => { busy = meanwhile(s, seen).catch(() => {}); }, idleMs);
    timer.unref?.();
    return seen;
  };
  const perform = async (ref: string, action: NodeAction, arg?: string): Promise<void> => {
    await turn();
    const root = now().seen?.root;
    if (action === 'type' && arg) typed.push({ text: arg, at: Date.now() });
    begin((action === 'tap' || action === 'check' || action === 'uncheck') && !(root && onKeypad(root, ref)) ? { tool: 'tap', ref } : action === 'scroll' && (arg ?? 'down').startsWith('down') ? { tool: 'scroll', ref } : { tool: 'other' });
    await inner.perform(ref, action, arg);
  };
  const after = (did: Did | undefined, fn: (...a: never[]) => unknown) => async (...a: never[]): Promise<unknown> => { await turn(); if (did) begin(did); return fn(...a); };
  const session = inner.session && { ...inner.session, ...Object.fromEntries(Object.entries(inner.session).filter(([, f]) => typeof f === 'function').map(([k, f]) => [k, after({ tool: k === 'back' ? 'back' : k === 'restart' || k === 'reset' ? 'launch' : 'other' }, (f as (...a: never[]) => unknown).bind(inner.session))])) } as Engine['session'];
  const keyboard = inner.keyboard && { ...inner.keyboard, ...Object.fromEntries(Object.entries(inner.keyboard).filter(([, f]) => typeof f === 'function').map(([k, f]) => [k, after(k === 'shown' ? undefined : { tool: 'other' }, ((...a: never[]) => { if (k === 'type') typed.push({ text: String(a[0]), at: Date.now() }); return (f as (...a: never[]) => unknown).call(inner.keyboard, ...a); }))])) } as Engine['keyboard'];
  const own: Partial<Record<keyof Engine, unknown>> = {
    observe, perform,
    ...(session ? { session } : {}), ...(keyboard ? { keyboard } : {}),
    ...(inner.performAt ? { performAt: after({ tool: 'other' }, inner.performAt.bind(inner) as never) } : {}),
    ...(inner.act ? { act: async (what: Parameters<NonNullable<Engine['act']>>[0], o: Parameters<NonNullable<Engine['act']>>[1]) => { await turn(); if (what.action !== 'wait') begin('ref' in what ? { tool: what.action, ref: what.ref } : { tool: 'back' }); const got = await inner.act!(what, o); if (got) now().seen = got; return got; } } : {}),
    locate: after(undefined, inner.locate.bind(inner) as never),
    ...(inner.diagnostics ? { diagnostics: after(undefined, inner.diagnostics.bind(inner) as never) } : {}),
  };
  const engine = new Proxy(inner, { get: (t, k) => { if (Object.hasOwn(own, k)) return own[k as keyof Engine]; const v = Reflect.get(t, k) as unknown; return typeof v === 'function' ? v.bind(t) : v; } });

  return {
    engine,
    async finish({ failed = false } = {}) {
      await turn();
      const last = now();
      if (last.seen) await meanwhile(last, last.seen); // 끝 화면. 세션이 넘겨준 기기는 아직 이 세션의 것이다
      if (platform !== 'ios' || failed) await readLogs();
      const endedAt = Date.now();
      let foreground: Observation['foreground'];
      for (const s of segments) {
        const extra = extras.get(s);
        // 묻기 전에 다음 조작이 온 화면은 앞 화면과 같은 앱이라고 본다
        foreground = extra?.foreground ?? s.seen?.foreground ?? foreground;
        if (s.seen && !extra && foreground) s.seen = { ...s.seen, foreground };
        if (!s.seen || !extra) continue;
        const { pixels: _own, ...seen } = s.seen;
        s.seen = { ...seen, ...(foreground ? { foreground } : {}), ...(extra.pixels && extra.print === print(s.seen) ? { pixels: extra.pixels } : {}) };
      }
      return { segments: joined(segments), logs, typed, endedAt };
    },
  };
}

/** 이 글자가 낱말로 들어 있는가: 넣은 '10' 이 '10,000' 이나 '2010' 을 지우지 않게 */
const wordIn = (t: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
/** 넣은 글자가 트리 어디에든 보이는가(칸에 든 값, 비밀번호 칸도) */
function shows(root: SemanticNode, typed: SessionWalk['typed']): boolean {
  let found = false;
  walkTree(root, (n) => { if ((n.states?.secure && n.value) || [n.name, n.text, n.value].some((s) => s && typed.some((t) => s.includes(t.text)))) found = true; });
  return found;
}

/** 세션이 다룬 앱: 앞에 처음 온, 홈 화면이나 시스템 창(ignore)이 아닌 앱. 웹은 처음 연 페이지의 주소(질의 없이) */
export function appOfWalk({ segments }: SessionWalk, ignore: (app: string) => boolean = () => false): string | undefined {
  for (const { seen } of segments) {
    const front = seen?.foreground?.app;
    if (front && /^https?:/.test(front)) { const u = URL.parse(seen!.location ?? ''); return u ? `${u.origin}${u.pathname}` : front; }
    if (front && !ignore(front)) return front;
  }
  return undefined;
}

/** 앱 위에 잠깐 뜬 창(권한, iPhone 알림창)은 화면이 아니다: 그 앞의 조작이 창을 치운 뒤의 화면으로 간 것이다. 앱 오류 창이면 앱은 죽었다 */
function joined(all: readonly Segment[]): Segment[] {
  const out: Segment[] = [];
  let open: Segment | undefined;
  for (const s of all) {
    const { seen: _covered, ...before } = open ?? s;
    const at: Segment = { ...before, ...(s.seen ? { seen: s.seen } : {}) }, dialog = s.seen && errorDialog(s.seen.root);
    open = undefined;
    if (dialog) out.push({ ...before, dialog: { kind: dialog.kind, title: dialog.title } });
    else if (s.seen && (permissionButton(s.seen.root) || systemAlertOf(s.seen.root))) open = at;
    else out.push(at);
  }
  if (open) { const { seen: _covered, ...before } = open; out.push(before); }
  return out;
}

export const TYPED = '<입력한 글>';
/** 글에서 세션이 넣은 글자를 지운다 */
export const hideTyped = (text: string, typed: SessionWalk['typed']): string => typed.reduce((a, t) => (t.text.length > 1 ? a.replace(wordIn(t.text), TYPED) : a), text);
/** 넣은 글자를 지운 토막들. 넣기 전부터 화면에 있던 말(메뉴의 '설정')은 앱의 것이라 둔다 */
export function withoutTyped({ segments, typed }: SessionWalk): Segment[] {
  const own = (t: SessionWalk['typed'][number]): boolean => segments.some((s) => { let there = false; if (s.seen && s.at < t.at) walkTree(s.seen.root, (n) => { if ([n.name, n.text, n.placeholder].some((w) => w && wordIn(t.text).test(w))) there = true; }); return there; });
  const values = typed.filter((t) => t.text.length > 1 && !own(t));
  return segments.map((s) => {
    const hidden = values.filter((t) => t.at <= s.at + 1);
    if (!s.seen || !hidden.length) return s;
    const hide = (v: string): string => hideTyped(v, hidden);
    const clean = (n: SemanticNode): SemanticNode => ({ ...n, ...(n.name ? { name: hide(n.name) } : {}), ...(n.text ? { text: hide(n.text) } : {}), ...(n.placeholder ? { placeholder: hide(n.placeholder) } : {}), ...(n.children ? { children: n.children.map(clean) } : {}) });
    return { ...s, seen: { ...s.seen, root: clean(s.seen.root) } };
  });
}
