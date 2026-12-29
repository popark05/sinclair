// 스크롤해서 찾기: 러너 scrollIntoView 와 에이전트 툴 scroll_to 가 같은 정책으로 민다.
// 스크롤 영역을 한 화면보다 짧게(:slow) 밀며 매번 다시 보고, 내용이 그대로면 끝으로 본다.
import { EngineError, findNodeByRef, redactTree, scrollContainerOf, scrollPanesOf, type Engine, type ScrollDirection, type SemanticNode } from '@sinclair/protocol';

/** 찾은 노드가 보이게 하는 사이 사라져도 다시 찾는 횟수(처음 포함). 돌아가는 문구·광고는 그 사이 다른 것으로 바뀐다 */
const MAX_VANISHED = 3;
/** 처음 밀기 전에 화면이 그대로여야 하는 시간 */
const FIRST_SCROLL_QUIET_MS = 500;

export interface ScrollFindOptions {
  /** 이 화면에서 찾은 노드. 없으면 undefined(계속 민다), 던지면 그대로 나간다 */
  find(root: SemanticNode): SemanticNode | undefined;
  /** 밀 영역(기본: 화면에서 가장 넓은 스크롤 영역). undefined 면 아직 없는 것이라 기다린다 */
  area?(root: SemanticNode): SemanticNode | undefined;
  direction: ScrollDirection;
  maxScrolls: number;
  /** 끝에서 늦게 붙는 내용(무한 스크롤·로딩)을 기다리는 시간. 화면이 움직이면 새로 준다 */
  stallMs: number;
  pollMs: number;
  /** 끝에 닿으면 늦게 붙는 내용을 기다리지 않고 바로 돌아온다(볼 곳이 또 있을 때) */
  stopAtEnd?: boolean;
  signal?: AbortSignal;
}
export type ScrollFindResult =
  | { found: true; node: SemanticNode; scrolls: number }
  /** atEnd: 끝까지 봤다(아니면 상한). area 가 없으면 밀 영역이 끝내 나타나지 않았다 */
  | { found: false; root: SemanticNode; area?: SemanticNode; scrolls: number; atEnd: boolean };

/** 스크롤이 내용을 움직였는지 볼 서명: 노드의 정체와 자리. 밀 영역 안만 본다(상태줄 시계에 속지 않게) */
function contentSignature(node: SemanticNode): string {
  const parts: string[] = [];
  const visit = (n: SemanticNode): void => { parts.push(`${n.role}|${n.name ?? ''}|${n.text ?? ''}|${n.testId ?? ''}|${n.rect?.x},${n.rect?.y},${n.rect?.width},${n.rect?.height}`); for (const c of n.children ?? []) visit(c); };
  visit(node);
  return parts.join('\n');
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 화면에 있으면 엔진이 완전히 보이게 하고(scroll_to), 없으면 밀며 찾는다 */
export async function scrollFind(engine: Engine, o: ScrollFindOptions): Promise<ScrollFindResult> {
  let scrolls = 0, vanished = 0;
  let deadline = Date.now() + o.stallMs;
  let before: string | undefined;
  let atEnd = false;
  // 처음 밀기 전에는 화면이 잠잠해지기를 기다린다: 로딩 중에 밀면 그 사이 도착한 목록의 앞쪽을 지나친다
  const quietMs = Math.min(FIRST_SCROLL_QUIET_MS, o.stallMs / 4);
  let settled: { content: string | undefined; since: number } | undefined;
  for (;;) {
    o.signal?.throwIfAborted();
    const root = redactTree((await engine.observe()).root);
    o.signal?.throwIfAborted();
    const node = o.find(root);
    if (node) {
      try { await engine.perform(node.ref, 'scroll_to'); return { found: true, node, scrolls }; } catch (err) {
        if (!(err instanceof EngineError) || err.code !== 'not-found') throw err;
        if (++vanished >= MAX_VANISHED) throw new EngineError('not-found', `찾은 항목이 보이게 하는 사이 ${vanished}번 사라짐 — 스스로 바뀌는 글자(돌아가는 문구·광고)일 수 있다. 다른 글자로 찾아라`, err.details);
        // 화면이 바뀌었으니 처음부터 다시 본다: 앞 화면과 견주어 끝으로 잘못 알지 않게
        before = undefined; atEnd = false; deadline = Date.now() + o.stallMs;
        continue;
      }
    }
    // 영역이 아직 없으면(화면이 뜨는 중) 기한까지 기다린다
    const area = o.area ? o.area(root) : scrollContainerOf(root);
    const now = area ? contentSignature(findNodeByRef(root, area.ref) ?? area) : undefined;
    if (now !== undefined && now !== before) { if (before !== undefined) deadline = Date.now() + o.stallMs; atEnd = false; } else if (before !== undefined) atEnd = true;
    const spent = scrolls >= o.maxScrolls;
    if ((spent && !atEnd) || (atEnd && o.stopAtEnd) || Date.now() >= deadline) return { found: false, root, ...(area ? { area } : {}), scrolls, atEnd };
    if (scrolls === 0 && !atEnd) {
      if (!settled || settled.content !== now) settled = { content: now, since: Date.now() };
      if (Date.now() - settled.since < quietMs) { await sleep(o.pollMs); continue; }
    }
    if (atEnd) await sleep(o.pollMs);
    // 맨 위에서 더 당기면 새로고침이 된다: 위로 찾을 때 끝에서는 기다리기만 한다
    if (area && !spent && !(atEnd && o.direction === 'up')) {
      before = now;
      // 끝에서 되풀이해 미는 것은 횟수에 세지 않는다: 내용이 붙기를 기다리는 것이고 기한이 묶는다
      await engine.perform(area.ref, 'scroll', `${o.direction}:slow`);
      if (!atEnd) scrolls++;
    } else await sleep(o.pollMs);
  }
}

// ---- 에이전트 툴 scroll_to ----

/** 한 번 부를 때 미는 상한. 한 번에 화면의 약 60% 라 아홉 화면쯤 — 끝없는 피드에서 act 시간을 다 쓰지 않게 */
const AGENT_MAX_SCROLLS = 15;
const AGENT_STALL_MS = 3_000;
const AGENT_POLL_MS = 200;
const MAX_LABEL = 300;
const EDITABLE: ReadonlySet<string> = new Set(['textbox', 'searchbox', 'combobox']);

/** 글자가 든 노드 하나: 정확히 같은 것 먼저, 그다음 대소문자 무시 부분 일치. 입력 칸에 담긴 글자는 보지 않는다(방금 친 검색어가 걸린다) */
function findByLabel(root: SemanticNode, label: string): SemanticNode | undefined {
  const lower = label.toLowerCase();
  let partial: SemanticNode | undefined;
  const visit = (n: SemanticNode): SemanticNode | undefined => {
    const own = [n.name, EDITABLE.has(n.role) ? undefined : n.text];
    if (own.includes(label)) return n;
    if (!partial && own.some((t) => t?.toLowerCase().includes(lower))) partial = n;
    for (const c of n.children ?? []) { const f = visit(c); if (f) return f; }
    return undefined;
  };
  return visit(root) ?? partial;
}

/** 글자가 든 항목이 보일 때까지 민다. 돌려주는 글은 모델에게 가는 결과 한 줄 */
export async function scrollToLabel(engine: Engine, rawLabel: string, direction: 'up' | 'down', signal?: AbortSignal): Promise<string> {
  const label = rawLabel.trim();
  if (!label || label.length > MAX_LABEL) throw new EngineError('not-actionable', `label 은 1~${MAX_LABEL}자여야 함`);
  let scrolls = 0;
  let r!: ScrollFindResult;
  // 넓은 목록을 끝까지 봐도 없으면 옆 목록(펼친 폴더블의 왼쪽 메뉴)을 이어서 본다. ref 는 화면마다 바뀌므로 넓이 순서로 가리킨다.
  // 옆 목록이 있으면 끝에서 기다리지 않고 넘어가고(기다림 3초가 매번 들었다), 모두 없으면 넓은 쪽으로 돌아와 늦게 붙는 내용을 기다린다
  const panes = scrollPanesOf(redactTree((await engine.observe()).root)).length;
  const order = panes > 1 ? [...Array(panes).keys(), 0] : [0];
  for (const [i, pane] of order.entries()) {
    r = await scrollFind(engine, { find: (root) => findByLabel(root, label), area: (root) => scrollPanesOf(root)[pane] ?? scrollContainerOf(root), direction, maxScrolls: AGENT_MAX_SCROLLS - scrolls, stallMs: AGENT_STALL_MS, pollMs: AGENT_POLL_MS, stopAtEnd: i < order.length - 1, ...(signal ? { signal } : {}) });
    scrolls += r.scrolls;
    if (r.found || !r.atEnd || scrolls >= AGENT_MAX_SCROLLS) break;
  }
  if (r.found) return `${scrolls ? `${scrolls}번 밀어 찾음` : '밀지 않고 찾음(이미 화면에 있었다)'}: ${r.node.role} "${r.node.name ?? r.node.text}"`;
  const other = direction === 'down' ? 'up' : 'down';
  throw new EngineError('not-found', r.atEnd
    ? `${direction} 쪽 끝까지 봄(${scrolls}번 밀었다) — 그 글자가 든 항목이 없다. ${other} 쪽이나 다른 글자, 다른 화면을 찾아라`
    : `${direction} 으로 ${scrolls}번 밀었지만 아직 없음(끝은 아니다) — 더 보려면 다시 부른다`, { scrolls, atEnd: r.atEnd });
}
