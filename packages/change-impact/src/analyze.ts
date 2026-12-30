// 바뀐 파일 → 닿을 수 있는 화면. 코드와 화면을 잇는 것은 사람이 보는 글자다: 모듈의 글자(문자열 리소스·문자열·시험 id)를 그래프의 화면에서 찾는다.
// 앱을 빌드하거나 고치지 않고 저장소와 그래프만 본다. 어림이라 결과마다 근거를 싣는다.
import { CHANGE_IMPACT_SCHEMA, IMPACT_LEVELS, OUTSIDE_APP, type ChangeImpact, type ImpactedScreen, type ImpactLevel, type ImpactReason, type ScreenGraph } from '@sinclair/protocol';
import { openGradle, openLooseGradle } from './gradle.ts';
import type { Layout, OpenLayout } from './layout.ts';
import { ImpactError, inside, partsOf, Repo } from './repo.ts';
import { ScreenText } from './screen-text.ts';
import { openSwift } from './swift.ts';
import { all, byCodePoint, byNumber } from './text.ts';

/** 저장소의 종류를 더할 때 여기 한 줄 */
const LAYOUTS: readonly OpenLayout[] = [openGradle, openSwift, openLooseGradle];
/** 글자를 담은 리소스 파일 */
const RESOURCE = /\.(?:xml|strings|xcstrings)$/;
/** 화면 하나에 싣는 근거의 수: 모듈의 글자, 거쳐 온 모듈의 글자 */
const MODULE_EVIDENCE = 8, VIA_EVIDENCE = 4;

export function openLayout(repo: Repo): Layout {
  for (const open of LAYOUTS) { const layout = open(repo); if (layout) return layout; }
  throw new ImpactError(`Android(Gradle)도 Swift 도 아닌 저장소라 분석할 수 없음: ${repo.root} — 웹 코드는 아직 지원하지 않는다`);
}

/** 시작한 것들에서 이어진 것 전부(시작한 것 포함) */
function reach(start: Iterable<string>, next: (m: string) => Iterable<string>): Set<string> {
  const seen = new Set<string>(), queue = [...start];
  for (let m = queue.shift(); m !== undefined; m = queue.shift()) if (!seen.has(m)) { seen.add(m); queue.push(...next(m)); }
  return seen;
}
/** 모듈 → 그것에 기대는 모듈들(건너서도) */
export function dependents(deps: Layout['deps']): Map<string, Set<string>> {
  const direct = new Map<string, string[]>();
  for (const [m, needs] of deps) for (const n of needs) direct.set(n, [...(direct.get(n) ?? []), m]);
  return new Map([...deps.keys()].map((m) => [m, reach(direct.get(m) ?? [], (x) => direct.get(x) ?? [])]));
}
/** 앱에 들어가는 모듈: 앱 모듈과 그것이 시험 밖에서 기대는 것. 앱 모듈을 모르면 비어 있고, 그때는 모두 들어간다고 본다 */
export const shippedModules = (layout: Layout): Set<string> => reach([...layout.apps], (m) => layout.deps.get(m) ?? []);

/** 시작 화면에서 가장 적은 조작으로 가는 길의 조작 이름들. 기록된 길이 없으면 undefined. 테스트로 다시 할 수 있는 길만 보는 routeTo 와 달리 사람에게 보일 길이다 */
export function pathTo(graph: ScreenGraph, target: string): string[] | undefined {
  const actions = new Map(graph.screens.map((s) => [s.id, new Map(s.actions.map((a) => [a.id, a]))]));
  const queue: Array<{ at: string; labels: string[] }> = [{ at: graph.root, labels: [] }];
  const seen = new Set([graph.root]);
  for (let n = queue.shift(); n; n = queue.shift()) {
    if (n.at === target) return n.labels;
    for (const m of graph.moves) {
      const action = m.from === n.at ? actions.get(m.from)?.get(m.action) : undefined;
      if (!action || action.tool === 'back' || m.to === OUTSIDE_APP || seen.has(m.to)) continue;
      seen.add(m.to);
      queue.push({ at: m.to, labels: [...n.labels, action.label || action.tool] });
    }
  }
  return undefined;
}

const rank = (l: ImpactLevel): number => IMPACT_LEVELS.indexOf(l);
const some = (a: Iterable<string>, b: ReadonlySet<string> | undefined): boolean => b !== undefined && [...a].some((x) => b.has(x));

/** 모듈과 글자는 작업 폴더의 지금 파일에서 읽는다: head 가 체크아웃돼 있어야 한다 */
export function analyzeImpact(graph: ScreenGraph, root: string, base: string, head: string, files?: readonly string[]): ChangeImpact {
  const repo = new Repo(root);
  const [from, to] = [repo.commit(base), repo.commit(head)];
  if (repo.commit('HEAD') !== to) throw new ImpactError(`앱 저장소가 ${head} 를 체크아웃하고 있지 않음: 지금 폴더의 파일로 모듈과 글자를 읽으므로 먼저 그 커밋으로 옮긴다`);
  const changed = files ? [...files] : repo.changedFiles(from, to);
  const layout = openLayout(repo);
  const { modules, apps } = layout;
  const neededBy = dependents(layout.deps), shipped = shippedModules(layout);
  const ships = (m: string): boolean => !shipped.size || shipped.has(m);
  const screens = new ScreenText(graph);
  const home = graph.screens.find((s) => s.id === graph.root)?.location;

  const deepest = [...modules].sort(([, a], [, b]) => partsOf(b).length - partsOf(a).length);
  const matched = new Map<string, Map<string, string[]>>();
  const matchesOf = (module: string): Map<string, string[]> => {
    let found = matched.get(module);
    if (!found) {
      const nested = [...modules].filter(([m, f]) => m !== module && inside(modules.get(module)!, f)).map(([, f]) => f);
      found = screens.match(layout.moduleStrings(module, nested));
      matched.set(module, found);
    }
    return found;
  };

  const reasons = new Map<string, ImpactReason[]>();
  const unmapped: string[] = [], ignored: string[] = [], wholeApp: string[] = [];
  for (const file of changed) {
    if (layout.isBuildFile(file)) { wholeApp.push(file); continue; }
    const module = deepest.find(([, folder]) => inside(folder, file))?.[0];
    // 지금은 어느 모듈에도 없는 소스: 그 뒤로 옮겼거나 지웠다. 버릴 까닭은 아니다
    if (module === undefined && layout.isSource(file) && !layout.isTest(file)) { unmapped.push(file); continue; }
    if (module === undefined || !layout.ships(file) || layout.isTest(file) || !ships(module)) { ignored.push(file); continue; }

    const app = apps.has(module);
    let linked = false;
    const add = (screen: string, r: Omit<ImpactReason, 'file' | 'module'>): void => { reasons.set(screen, [...(reasons.get(screen) ?? []), { file, module, ...r }]); linked = true; };
    // 기록된 화면은 바뀌기 전의 앱이다: 바꾸거나 없앤 문구는 옛 파일에만 있다
    const resource = RESOURCE.test(file), written = resource || layout.isSource(file);
    const now = written ? repo.read(file) ?? '' : '', before = written ? repo.readAt(from, file) : '';
    const own = screens.match(all(layout.textStrings(file, now), layout.textStrings(file, before)));
    // 리소스 파일은 줄이 아니라 담은 글자를 견준다
    const lines = written && !resource ? repo.changedLines(from, to, file) : undefined;
    const touched = resource ? difference(layout.textStrings(file, before), layout.textStrings(file, repo.readAt(to, file))) : lines === undefined ? undefined : layout.textStrings(file, lines);
    // 앱 모듈의 파일은 모든 화면을 감싼다(위쪽 막대·이동·테마). 바뀐 줄에 화면의 글자가 있을 때만 그 화면이 더 가깝다
    const targeted = app && [...own.values()].some((e) => some(e, touched));
    // 앱 모듈 밖의 파일은 어느 줄이 바뀌었든 자기가 그리는 화면이다. 다만 바뀐 글자가 어떤 화면에 있으면, 다른 글자만 있는 화면은 한 걸음 멀다
    const aimed = !app && [...own.values()].some((e) => some(e, touched));
    /** 감싸는 앱 모듈이라는 것 말고는 이 파일과 이을 근거가 없는 화면 */
    const framed = new Set<string>();
    for (const [id, evidence] of own) {
      if (!screens.strong(id, evidence)) { if (app) framed.add(id); else add(id, { level: 'low', evidence, weak: true }); }
      else if (app && touched !== undefined && !some(evidence, touched)) add(id, { level: 'medium', evidence, untouched: true });
      else if (aimed && !some(evidence, touched)) add(id, { level: 'medium', evidence, beside: true });
      else add(id, { level: 'high', evidence });
    }
    for (const [id, evidence] of matchesOf(module)) {
      if (own.has(id)) continue;
      const strong = screens.strong(id, evidence);
      if (!strong && app) { framed.add(id); continue; }
      add(id, { level: strong ? 'medium' : 'low', evidence: evidence.slice(0, MODULE_EVIDENCE), ...(strong ? {} : { weak: true }), ...(app ? { untouched: true } : {}) });
    }
    if (app && (linked || framed.size)) {
      // 모듈의 글자가 없는 화면도 그 틀 안에 그려진다. 다른 액티비티(라이브러리의 라이선스 화면)는 틀 밖이다
      for (const s of screens.screens) if (s.location === home && (framed.has(s.id) || (!own.has(s.id) && !matchesOf(module).has(s.id)))) add(s.id, { level: targeted ? 'low' : 'medium', evidence: [], shell: true });
      linked = true;
    }
    if (!linked) {
      // 화면이 없는 모듈(디자인 시스템·데이터)은 그것을 쓰는 모듈로 따라간다. 화면이 있는 모듈은 거기까지로 본다: 앱 모듈은 모든 기능에 기대어 모든 화면이 걸린다
      for (const user of [...(neededBy.get(module) ?? [])].sort(byCodePoint)) if (ships(user)) for (const [id, evidence] of matchesOf(user)) add(id, { level: 'low', evidence: evidence.slice(0, VIA_EVIDENCE), via: user });
    }
    if (!linked) unmapped.push(file);
  }

  const found = [...reasons].map(([id, list]): ImpactedScreen => {
    const sorted = list.toSorted((a, b) => rank(a.level) - rank(b.level) || byCodePoint(a.file, b.file) || byCodePoint(a.via ?? '', b.via ?? ''));
    const route = pathTo(graph, id);
    return { id, title: graph.screens.find((s) => s.id === id)!.title, level: sorted[0]!.level, reasons: sorted, path: route ?? [], reachable: route !== undefined };
  }).toSorted((a, b) => rank(a.level) - rank(b.level) || byNumber(a.id, b.id));
  return { schema: CHANGE_IMPACT_SCHEMA, base, head, changed, screens: found, unmapped, ignored, wholeApp };
}

/** 한쪽에만 있는 것 */
const difference = (a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> => new Set([...[...a].filter((x) => !b.has(x)), ...[...b].filter((x) => !a.has(x))]);

/**
 * 확인할 화면, 많이 걸린 것부터. 같은 단계에서는 깊은 화면이 먼저다: 가는 길의 화면은 지나며 확인된다.
 * 영향이 없거나 빌드 설정이 바뀌었으면 기록된 모든 화면이다. 불러오는 중에 기록된 화면은 다시 만들 수 없는 순간이라 뺀다
 */
export function screensToCheck(graph: ScreenGraph, impact?: ChangeImpact): Array<{ id: string; level?: ImpactLevel }> {
  const chosen = new Map(impact?.screens.map((s) => [s.id, s.level]));
  const place = (id: string): number => { const l = chosen.get(id); return l ? rank(l) : IMPACT_LEVELS.length; };
  return graph.screens.filter((s) => !s.loading && (chosen.has(s.id) || !impact || impact.wholeApp.length > 0))
    .toSorted((a, b) => place(a.id) - place(b.id) || b.depth - a.depth || byCodePoint(a.id, b.id))
    .map((s) => ({ id: s.id, ...(chosen.has(s.id) ? { level: chosen.get(s.id)! } : {}) }));
}
