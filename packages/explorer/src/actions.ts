// 화면에서 해 볼 조작 고르기와, 기록에 남길 요소·조작 만들기(그 화면에서 하나로 정해지는 질의 find 포함).
import { findNear, locateInTree, SCREEN_GRAPH_LIMITS, type GraphAction, type GraphElement, type GraphQuery, type SemanticNode } from '@sinclair/protocol';
import { queriesOf } from '@sinclair/screen-graph';
import { signatureOf, type SeenElement, type View } from './view.ts';

/** 앱마다 다른 것 */
export interface AppSettings {
  /** 누르지 않을 것들의 이름(대소문자 무시, 전체 일치): 로그아웃, 삭제, 다른 앱을 여는 링크 */
  avoid?: readonly string[];
  /** 입력 칸에 넣을 글자. 칸의 이름·id 에 key 가 들어 있으면 그 글자, 없으면 default, 그것도 없으면 'test' */
  inputs?: Readonly<Record<string, string>>;
}

/** 목록이 길어도 같은 모양은 이만큼만 눌러 본다 */
const MAX_SIMILAR = 3;
const clip = (s: string): string => s.slice(0, SCREEN_GRAPH_LIMITS.label);

export const BACK: GraphAction = { id: 'back', tool: 'back', label: '뒤로' };

const avoidSet = (settings: AppSettings): ReadonlySet<string> => new Set((settings.avoid ?? []).map((a) => a.trim().toLowerCase()));
/** 화면의 이 이름을 누르지 않기로 했는가 */
export const avoidsLabel = (label: string, settings: AppSettings): boolean => avoidSet(settings).has(label.toLowerCase());
/** 전에 적은 조작의 대상을 누르지 않기로 했는가. 입력·스크롤은 이름 앞에 말이 붙어 있다 */
export const isAvoided = (a: GraphAction, settings: AppSettings): boolean => avoidsLabel(a.tool === 'type' ? a.label.slice(`'${a.text ?? ''}' 입력: `.length) : a.tool === 'scroll' ? a.label.replace(/^스크롤: /, '') : a.tool === 'back' ? '' : a.label, settings);

function inputFor(e: SeenElement, inputs: NonNullable<AppSettings['inputs']>): string {
  const name = `${e.label} ${e.node.testId ?? ''} ${e.node.placeholder ?? ''}`.toLowerCase();
  return Object.entries(inputs).find(([k]) => k !== 'default' && name.includes(k.toLowerCase()))?.[1] ?? inputs.default ?? 'test';
}

/** 켜진 버튼 누르기, 빈 칸에 글자 넣기, 스크롤 영역마다 한 번 밀기, 뒤로. find 는 기록할 때 붙인다. readOnly: 글이 담겨 있으면 입력칸으로 보지 않을 모양(signatureOf) */
export function candidates(view: View, settings: AppSettings = {}, readOnly: ReadonlySet<string> = new Set()): GraphAction[] {
  const avoid = avoidSet(settings);
  const similar = new Map<string, number>();
  const out: GraphAction[] = [];
  for (const e of view.elements) {
    if (e.disabled || avoid.has(e.label.toLowerCase())) continue;
    const name = e.label || e.node.placeholder || e.node.testId?.split('/').pop() || e.role;
    // 이미 고른 탭·항목은 다시 눌러도 그대로다
    if (e.does.includes('tap') && !(e.node.states?.selected && !e.node.states.checked)) {
      const s = signatureOf(e), n = (similar.get(s) ?? 0) + 1;
      similar.set(s, n);
      if (n <= MAX_SIMILAR) out.push({ id: `tap:${e.key}`, tool: 'tap', label: clip(name), element: e.key });
    }
    // 비밀번호 칸에는 넣지 않는다: 넣은 글자가 기록과 만든 테스트에 남는다. 로그인이 필요한 앱은 로그인해 두고 데이터를 지우지 않은 채 돈다
    if (e.does.includes('type') && !e.node.states?.secure && !(e.node.value && readOnly.has(signatureOf(e)))) {
      const text = inputFor(e, settings.inputs ?? {});
      if (e.node.value !== text) out.push({ id: `type:${e.key}`, tool: 'type', label: clip(`'${text}' 입력: ${name}`), element: e.key, text: clip(text) });
    }
    if (e.does.includes('scroll')) out.push({ id: `scroll:${e.key}`, tool: 'scroll', label: clip(e.role === 'root' ? '스크롤: 페이지' : `스크롤: ${name}`), element: e.key });
  }
  return [...out, BACK];
}

const wordsOf = (n: SemanticNode, role = n.role): Pick<GraphElement, 'role' | 'name' | 'text' | 'testId' | 'placeholder' | 'states'> => ({
  role, ...(n.name ? { name: clip(n.name) } : {}), ...(n.text && !n.states?.secure ? { text: clip(n.text) } : {}), ...(n.testId ? { testId: clip(n.testId) } : {}), ...(n.placeholder ? { placeholder: clip(n.placeholder) } : {}),
  ...(n.states ? { states: n.states } : {}),
});

/** 이보다 많이 같은 모양이면 옆 글자로 가르지 않는다(트리를 되풀이해 훑는다) */
const MAX_RIVALS = 30;

/** 지금 화면에서 이 요소만 가리키는 질의: 자기 것 → 안에 그려진 글자 → 같은 행의 글자(near) → 몇 번째(nth) */
export function findOf(root: SemanticNode, e: SeenElement): GraphQuery | undefined {
  if (e.role === 'root') return undefined;
  const all = [e.node, ...(e.labelNode ? [e.labelNode] : [])].flatMap((n) => queriesOf(wordsOf(n)).map((q) => ({ q, ref: n.ref })));
  // 번호가 든 id 는 항목 번호일 수 있다(card:1): 안에 그려진 글자보다 뒤에
  const numbered = (t: { q: GraphQuery }): boolean => /\d/.test(t.q.testId?.split('/').pop() ?? '');
  const tries = [...all.filter((t) => !numbered(t)), ...all.filter(numbered)];
  const matched = tries.map((t) => ({ ...t, refs: locateInTree(root, t.q).map((n) => n.ref) })).filter((m) => m.refs.includes(m.ref));
  const only = matched.find((m) => m.refs.length === 1);
  if (only) return only.q;
  // near 는 만든 테스트에서 역할로 찾을 때만 쓸 수 있다
  const byRole = matched.find((m) => m.q.role !== undefined && m.refs.length <= MAX_RIVALS) ?? (() => {
    const q: GraphQuery = { role: e.role }, refs = locateInTree(root, q).map((n) => n.ref);
    return refs.length <= MAX_RIVALS ? { q, ref: e.node.ref, refs } : undefined;
  })();
  const near = byRole && findNear(root, byRole.ref, byRole.refs.filter((r) => r !== byRole.ref), { usable: (l) => l.length <= 80 });
  if (near) return { ...byRole.q, near };
  const nth = matched[0];
  return nth ? { ...nth.q, nth: nth.refs.indexOf(nth.ref) } : undefined;
}

/** 기록할 요소. 칸에 담긴 글자(value)와 비밀번호 칸의 글자는 싣지 않는다 */
export function recorded(view: View): GraphElement[] {
  return view.elements.map((e) => {
    const r = e.node.rect, s = e.node.states;
    const states = { ...(s?.selected ? { selected: true } : {}), ...(s?.checked ? { checked: true } : {}), ...(s?.disabled ? { disabled: true } : {}), ...(s?.secure ? { secure: true } : {}) };
    const { states: _all, ...words } = wordsOf(e.node, e.role);
    const find = findOf(view.root, e);
    return {
      key: e.key, ...words, ...(r ? { rect: { x: r.x, y: r.y, width: r.width, height: r.height } } : {}),
      ...(Object.keys(states).length ? { states } : {}), ...(e.does.length ? { does: [...e.does] } : {}), ...(find ? { find } : {}),
    };
  });
}

/** 조작에 find 를 붙인다. 화면을 처음 본 때가 아니라 그 조작이 처음 나타난 때의 화면으로 정한다(스크롤 뒤에 나온 것) */
export function withFind(view: View, a: GraphAction): GraphAction {
  const e = a.element === undefined ? undefined : view.elements.find((x) => x.key === a.element);
  const find = e && findOf(view.root, e);
  return find ? { ...a, find } : { ...a };
}
