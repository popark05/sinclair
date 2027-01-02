// 변경 영향(spec 0010): 앱 저장소의 모습, 바뀐 코드로 확인할 화면, 그 화면들의 테스트 만들기. 계산은 impact-thread 에서 한다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { RepoSummary } from '@sinclair/change-impact';
import { recheckTest } from '@sinclair/explorer';
import { screenOfTest, type ChangeImpact, type ImpactLevel, type ScreenGraph } from '@sinclair/protocol';
import { GENERATED_MARK, graphId, restartScreen, screenTests } from '@sinclair/screen-graph';
import { resolveInside } from '../main/test-files.ts';
import type { ImpactRepoView, ImpactView } from '../shared/studio-ipc.ts';
import { readGraphDir } from './graph-reader.ts';
import type { TestRunStart } from './test-runs.ts';

export type ImpactJob = { kind: 'repo'; dir: string; since?: string } | { kind: 'analyze'; dir: string; graph: ScreenGraph; base: string };
interface Results { repo: RepoSummary; analyze: { impact: ChangeImpact; check: Array<{ id: string; level?: ImpactLevel }> } }
export type ImpactAnswer = { ok: true; value: Results[keyof Results] } | { ok: false; error: string };

/** 이 코드가 든 파일의 옆에 같은 확장자로 있다: 원본은 .ts, 개발 모드의 빌드는 out/main 의 .js(electron.vite.config.ts), 설치본의 번들은 .mjs(build-studio-worker.mjs) */
const THREAD = new URL(`./impact-thread${/\.\w+$/.exec(new URL(import.meta.url).pathname)![0]}`, import.meta.url);

function inThread<K extends keyof Results>(job: Extract<ImpactJob, { kind: K }>): Promise<Results[K]> {
  return new Promise((resolve, reject) => {
    const t = new Worker(THREAD, { workerData: job });
    t.once('message', (a: ImpactAnswer) => { if (a.ok) resolve(a.value as Results[K]); else reject(new Error(a.error)); });
    t.once('error', reject);
    t.once('exit', () => reject(new Error('변경 영향 계산이 답 없이 끝남'))); // 답이 먼저 왔으면 아무 일도 없다
  });
}

export async function impactRepo(dir: string, since?: string): Promise<ImpactRepoView> {
  return { dir, ...(await inThread({ kind: 'repo', dir, ...(since ? { since } : {}) })) };
}

/** 앱 데이터는 지우지 않는다: 버튼 하나로 폰의 데이터가 사라지면 되돌릴 수 없다. 길은 '여기서 세션 시작' 처럼 다시 띄웠을 때 뜨는 화면에서 찾는다 */
const routeOf = (graph: ScreenGraph, avoid: readonly string[]) => ({ avoid, from: restartScreen(graph) });
const testsOf = (graph: ScreenGraph, screens: readonly string[], avoid: readonly string[]) => screenTests(graph, { screens, start: 'restart', ...routeOf(graph, avoid) });

/** 끝난 화면별 테스트의 판정과 화면으로 보일 것. 길은 테스트를 만들 때와 같은 것이어야 어디서 멈췄는지 안다. kept 는 사람이 고쳐 쓴 화면들 */
export const recheckWith = ({ graph, avoid, kept, mask }: { graph: ScreenGraph; avoid: readonly string[]; kept: readonly string[]; mask: (text: string) => string }): NonNullable<TestRunStart['recheck']> => (t, last) => {
  const at = screenOfTest(t.name);
  return at?.graphId === graphId(graph) ? recheckTest(graph, at.screen, {
    result: t.result, errorCode: t.errorCode, root: last?.root, app: last?.app, crashed: t.appCrash !== undefined, edited: kept.includes(at.screen),
    steps: t.steps.map((s, i) => ({ kind: s.kind, failed: t.result === 'failed' && i === t.steps.length - 1 && /→ 실패: /.test(s.instruction ?? '') })),
  }, { ...routeOf(graph, avoid), mask }) : undefined;
};

export async function impactOf(o: { graphDir: string; repoDir: string; base: string; avoid: readonly string[] }): Promise<ImpactView> {
  const graph = await readGraphDir(o.graphDir);
  if (graph.app.platform === 'web') throw new Error('웹 코드는 아직 지원하지 않는다');
  const { impact, check } = await inThread({ kind: 'analyze', dir: o.repoDir, graph, base: o.base });
  const without = new Map(testsOf(graph, check.map((c) => c.id), o.avoid).skipped.map((s) => [s.screen, s.reason]));
  return { graphId: graphId(graph), graph, impact, check: check.map((c) => ({ ...c, ...(without.has(c.id) ? { noTest: without.get(c.id)! } : {}) })) };
}

/**
 * 고른 화면들의 테스트를 테스트 폴더의 screens/<지도>/ 에 쓴다. 이미 있으면 다시 쓰되, 사람이 고친 것(첫 줄을 지운 것)은 그대로 두고 그것을 돌린다.
 * files 는 고른 순서
 */
export async function writeScreenTests(o: { graph: ScreenGraph; name: string; testsDir: string; screens: readonly string[]; avoid: readonly string[] }): Promise<{ files: string[]; kept: string[] }> {
  const made = new Map(testsOf(o.graph, o.screens, o.avoid).tests.map((t) => [t.screen, t]));
  const files: string[] = [], kept: string[] = [];
  for (const id of o.screens) {
    const t = made.get(id);
    if (!t) continue;
    const rel = `screens/${o.name}/${t.file}`, at = await resolveInside(o.testsDir, rel);
    files.push(rel);
    const before = await fs.readFile(at, 'utf8').catch(() => undefined);
    if (before !== undefined && !before.startsWith(GENERATED_MARK)) { kept.push(id); continue; }
    if (before === t.code) continue;
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, t.code, 'utf8');
  }
  return { files, kept };
}
