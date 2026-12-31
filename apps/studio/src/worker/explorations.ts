// 탐색 관리자(studio-graph 01): 고른 기기에서 앱을 돌며(@sinclair/explorer) 화면 그래프를 <graphsDir>/<id>/ 에 남긴다. 진행·끝은 이벤트로.
// CLI 의 graph-explore 와 같은 폴더 모양(graph.json, screens/)이라 graph-tests·graph-upload 에 그대로 줄 수 있다. 다음 조작은 규칙이 고른다(모델 없음, 비용 없음).
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { exploreApp, whyNotResume } from '@sinclair/explorer';
import type { Engine, GraphPlatform, ScreenGraph } from '@sinclair/protocol';
import { countsOf } from '@sinclair/screen-graph';
import type { ExploreCounts, ExploreEvent } from '../shared/studio-ipc.ts';
import { readGraphDir } from './graph-reader.ts';

export interface ExplorationDeps {
  engineFor(deviceId: string): Promise<Engine>;
  /** 그 기기의 플랫폼. 목록에 없으면 undefined */
  platformOf(deviceId: string): Promise<string | undefined>;
  emit(exploreId: string, ev: ExploreEvent): void;
  /** 기록에서 개인정보를 가린다 */
  mask?: (text: string) => string;
  /** 새 화면을 다시 읽기까지 ms(테스트용) */
  settleMs?: number;
}
export interface ExplorationStart { deviceId: string; app: string; steps: number; avoid: string[]; graphsDir: string; /** 이 그래프에 이어서. 같은 폴더를 고쳐 쓴다 */ resume?: string }

const PLATFORMS: readonly string[] = ['android', 'ios', 'web'] satisfies GraphPlatform[];
const two = (n: number): string => String(n).padStart(2, '0');
/** 폴더 이름이자 그래프 id: 시작한 때(이름순 = 시간순)와 겹치지 않게 하는 꼬리 */
export const newExploreId = (d = new Date()): string => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${randomBytes(3).toString('hex')}`;
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createExplorationManager(deps: ExplorationDeps) {
  const running = new Map<string, AbortController>();
  let starting = false;
  return {
    busy(): boolean { return running.size > 0 || starting; },
    /** 시작하고 곧바로 id 를 돌려준다 */
    async start(input: ExplorationStart): Promise<{ exploreId: string }> {
      if (running.size > 0 || starting) throw new Error('이미 탐색 중 — 끝나거나 중지한 뒤에');
      starting = true; // 첫 await 전에: 그 사이에 온 세션·테스트 실행이 기기를 잡지 못하게
      try {
        const platform = await deps.platformOf(input.deviceId);
        if (!platform || !PLATFORMS.includes(platform)) throw new Error('탐색할 수 없는 기기 — 목록을 새로 고침');
        // 이어 할 수 없는 그래프면 기기를 잡기 전에
        const prior = input.resume === undefined ? undefined : await readGraphDir(path.join(input.graphsDir, input.resume));
        const why = prior && whyNotResume(prior, { platform: platform as GraphPlatform, app: input.app, steps: input.steps });
        if (why) throw new Error(`이어서 할 수 없음: ${why}`);
        const engine = await deps.engineFor(input.deviceId);
        const exploreId = input.resume ?? newExploreId();
        const dir = path.join(input.graphsDir, exploreId);
        await fs.mkdir(path.join(dir, 'screens'), { recursive: true });
        const ac = new AbortController();
        running.set(exploreId, ac);
        void run(exploreId, dir, engine, platform as GraphPlatform, input, ac.signal, prior).then((end) => { running.delete(exploreId); deps.emit(exploreId, end); });
        return { exploreId };
      } finally { starting = false; }
    },
    /** 지금 조작까지만 하고 멈춘다. 그때까지의 그래프는 남는다 */
    stop(exploreId: string): void { running.get(exploreId)?.abort(); },
  };

  async function run(exploreId: string, dir: string, engine: Engine, platform: GraphPlatform, input: ExplorationStart, signal: AbortSignal, prior: ScreenGraph | undefined): Promise<ExploreEvent> {
    const file = path.join(dir, 'graph.json');
    const before = prior?.steps ?? 0;
    const countsNow = (g: ScreenGraph): ExploreCounts => { const { screens, moves, untried, problems } = countsOf(g); return { steps: g.steps - before, screens, moves, ...(untried ? { untried } : {}), ...(problems ? { problems } : {}) }; };
    let counts: ExploreCounts = prior ? countsNow(prior) : { steps: 0, screens: 0, moves: 0 };
    let saved = prior !== undefined; // 이어서 하던 것이면 무슨 일이 있어도 폴더를 지우지 않는다
    // 쓰다가 끊겨도 앞의 그래프가 남게 옆에 쓰고 바꾼다
    const save = async (g: ScreenGraph): Promise<void> => { await fs.writeFile(`${file}.tmp`, `${JSON.stringify(g)}\n`, 'utf8'); await fs.rename(`${file}.tmp`, file); saved = true; };
    let end: ExploreEvent;
    try {
      const { graph, endedBy, detail } = await exploreApp({
        engine, platform, app: input.app, maxSteps: input.steps, signal, settings: { avoid: input.avoid }, ...(prior ? { resume: prior } : {}),
        ...(deps.mask ? { mask: deps.mask } : {}),
        ...(deps.settleMs !== undefined ? { settleMs: deps.settleMs } : {}),
        log: (line) => deps.emit(exploreId, { type: 'log', line }),
        saveScreenshot: (to, png) => fs.writeFile(path.join(dir, to), png),
        saveLog: async (to, text) => { await fs.mkdir(path.dirname(path.join(dir, to)), { recursive: true }); await fs.writeFile(path.join(dir, to), text, 'utf8'); },
        saveGraph: async (g) => {
          counts = countsNow(g);
          if (g.steps) await save(g);
          deps.emit(exploreId, { type: 'progress', ...counts });
        },
      });
      await save(graph);
      counts = countsNow(graph);
      end = { type: 'done', endedBy, ...counts, ...(detail ? { detail } : {}) };
    } catch (err) {
      end = { type: 'error', message: message(err), saved };
    }
    // 하나도 못 남겼으면(앱이 안 뜸) 빈 폴더를 두지 않는다
    if (!saved) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return end;
  }
}
