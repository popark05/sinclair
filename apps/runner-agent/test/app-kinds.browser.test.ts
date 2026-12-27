// 트리에 없는 대상(samples/app-kinds 의 종류 D)을 실제 Chrome 에서 tap_at 으로 누른다(screen-vision 08). 모델 대신 정답 자리를 아는 대본이 고른다 —
// 그림 픽셀 → 기기 좌표, 누르기 직전 비교, 실제 클릭이 이어지는지를 본다. 모델이 맞히는지는 evals/screen-vision 이 잰다.
import { afterAll, describe, expect, it } from 'vitest';
import { createWebEngine } from '@sinclair/engine-web';
import { runAct, type StepExecutor } from '@sinclair/agent';
import type { SemanticNode } from '@sinclair/protocol';
import * as path from 'node:path';

// 샘플은 이 패키지의 rootDir 밖이라 경로로 불러온다
const SAMPLE = path.resolve(import.meta.dirname, '../../../samples/app-kinds');
type Box = { x: number; y: number; width: number; height: number };
const { PAGES } = await import(`${SAMPLE}/pages.ts`) as { PAGES: Array<{ id: string; kind: string; tasks: Array<{ id: string; goal: string; answer: string; needsDrag?: true }> }> };
const { serveKinds } = await import(`${SAMPLE}/scripts/serve.ts`) as { serveKinds(): Promise<{ origin: string; close(): void }> };
const { closeTargets, targetsOf, VIEWPORT } = await import(`${SAMPLE}/scripts/targets.ts`) as { closeTargets(): Promise<void>; targetsOf(url: string): Promise<Record<string, Box>>; VIEWPORT: { width: number; height: number } };

const find = (n: SemanticNode, id: string): SemanticNode | undefined => (n.testId === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));

describe('tap_at: 트리에 없는 대상', async () => {
  const site = await serveKinds();
  const engine = await createWebEngine({ startUrl: site.origin, viewport: VIEWPORT, settleChangeMs: 200, settleQuietMs: 100 });
  afterAll(async () => { await engine.dispose(); await closeTargets(); site.close(); });
  const cases = PAGES.filter((p) => p.kind === 'D').flatMap((p) => p.tasks.filter((t) => !t.needsDrag).map((t) => [p.id, t.id, t.goal, t.answer] as const));

  it.each(cases)('%s/%s', async (page, _id, goal, answer) => {
    const url = `${site.origin}/${page}`;
    const box = (await targetsOf(url))[answer]!;
    await engine.session.restart(url);
    let tapped = false;
    const executor: StepExecutor = {
      next: async (req) => {
        if (tapped) return { call: { name: 'done', input: { summary: '됨' } } };
        if (!req.pixels) return { call: { name: 'look', input: {} } };
        tapped = true;
        const width = Buffer.from(req.pixels).readUInt32BE(16), k = width / VIEWPORT.width;
        return { call: { name: 'tap_at', input: { x: Math.round((box.x + box.width / 2) * k), y: Math.round((box.y + box.height / 2) * k), what: answer } } };
      },
    };
    const r = await runAct(engine, goal, { executor, vision: { apps: [site.origin], act: true, tapAt: true } });
    expect(r.history.filter((h) => h.result !== 'ok')).toEqual([]);
    expect(find((await engine.observe()).root, 'log')?.text).toBe(`누른 기록: ${answer}`);
    expect(r.recording!.gap?.reason).toBe('visual-target');
  }, 20_000);
});
