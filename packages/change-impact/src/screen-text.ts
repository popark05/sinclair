// 화면마다 적힌 글자의 색인: 코드의 글자가 어느 화면에 보이는지 찾는다.
import type { GraphElement, GraphScreen, ScreenGraph } from '@sinclair/protocol';
import { byCodePoint, fold } from './text.ts';

/** iOS 의 뒤로 버튼은 앞 화면의 제목을 달고 있어 이 화면의 글자가 아니다 */
const BACK_BUTTON = 'BackButton';
/** 시험 id 의 틀("newsCard:${id}")에서 값 앞의 글자가 이만큼은 되어야 앞부분만으로 견준다 */
const MIN_PREFIX = 5;
/** 이보다 많은 화면에 있는 글자는 어느 화면도 가리키지 않는다 */
const MAX_SCREEN_SHARE = 0.6;
/** 이보다 적은 화면(또는 하나)에 있으면 그것만으로 화면을 가리킨다. 더 흔한 말("설정"은 위쪽 막대의 아이콘이기도 하다)은 둘이 있어야 한다 */
const DISTINCTIVE_SHARE = 0.2;

const isBackButton = (e: GraphElement | undefined, key = e?.key): boolean => e?.testId === BACK_BUTTON || key?.startsWith(BACK_BUTTON) === true;

export class ScreenText {
  private readonly texts = new Map<string, Set<string>>();
  private readonly tags = new Map<string, Set<string>>();
  private readonly headings: Map<string, Set<string>>;
  private readonly found = new Map<string, ReadonlySet<string>>();
  readonly screens: readonly GraphScreen[];

  constructor(graph: ScreenGraph) {
    this.screens = graph.screens;
    this.headings = new Map(graph.screens.map((s) => [s.id, new Set([s.title, ...(s.titles ?? [])].map(fold))]));
    for (const s of graph.screens) {
      const elements = new Map(s.elements.map((e) => [e.key, e]));
      for (const t of [s.title, ...(s.titles ?? [])]) this.write(t, s);
      // 이름 없는 조작에는 조작의 종류가 이름으로 적혀 있다: 화면의 글자가 아니다
      for (const a of s.actions) if ((a.tool === 'back' || a.label !== a.tool) && !isBackButton(elements.get(a.element ?? ''), a.element)) this.write(a.label, s);
      for (const e of s.elements) {
        if (isBackButton(e)) continue;
        for (const t of [e.name, e.text, e.placeholder]) this.write(t, s);
        // iOS 내비게이션 막대의 식별자는 화면 제목이다
        if (graph.app.platform === 'ios' && e.role === 'group' && e.testId) this.write(e.testId, s);
        else if (e.testId) put(this.tags, e.testId.slice(e.testId.lastIndexOf(':id/') + (e.testId.includes(':id/') ? 4 : 1)), s.id);
      }
    }
  }
  private write(text: string | undefined, s: GraphScreen): void { if (text && [...text].length >= 3) put(this.texts, fold(text), s.id); }

  /** 코드의 글자가 글자·이름·시험 id 로 보이는 화면들 */
  showing(string: string): ReadonlySet<string> {
    let found = this.found.get(string);
    if (!found) {
      const hits = new Set([...(this.texts.get(fold(string)) ?? []), ...(this.tags.get(string) ?? [])]);
      const cut = string.indexOf('$');
      if ([...string.slice(0, Math.max(0, cut))].length >= MIN_PREFIX) for (const [tag, ids] of this.tags) if (tag.startsWith(string.slice(0, cut))) for (const id of ids) hits.add(id);
      found = hits.size > Math.max(1, MAX_SCREEN_SHARE * this.screens.length) ? new Set() : hits;
      this.found.set(string, found);
    }
    return found;
  }

  /** 이 근거면 코드가 그 화면을 그린다고 볼 만한가. 둘이면 되고, 하나면 드문 말이거나 화면의 제목이어야 한다: 흔한 말 하나는 그 코드로 가는 버튼일 뿐일 수 있다 */
  strong(screen: string, evidence: readonly string[]): boolean {
    if (evidence.length !== 1) return evidence.length > 1;
    return this.headings.get(screen)!.has(fold(evidence[0]!)) || this.showing(evidence[0]!).size <= Math.max(1, DISTINCTIVE_SHARE * this.screens.length);
  }

  /** 화면 → 거기 보이는 코드의 글자들 */
  match(strings: Iterable<string>): Map<string, string[]> {
    const result = new Map<string, string[]>();
    for (const s of [...strings].sort(byCodePoint)) for (const id of this.showing(s)) result.set(id, [...(result.get(id) ?? []), s]);
    return result;
  }
}

function put(index: Map<string, Set<string>>, key: string, id: string): void {
  const ids = index.get(key);
  if (ids) ids.add(id); else index.set(key, new Set([id]));
}
