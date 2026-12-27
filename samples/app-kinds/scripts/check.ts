// 샘플 자체 확인(모델 없음): 과제마다 정답 자리를 사람처럼 눌러 기록이 그것 하나인지, 종류 D 의 대상이 정말 트리에 없는지, B 는 이름만 없는지 본다.
// 사용: node --experimental-transform-types samples/app-kinds/scripts/check.ts
import { writeFileSync } from 'node:fs';
import { createWebEngine } from '../../../packages/engine-web/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { CONTROLS, treeState } from '../../../.scratch/screen-vision/bench/tree-state.ts';
import { PAGES, type Task } from '../pages.ts';
import { targetsOf, VIEWPORT } from './targets.ts';
import { serveKinds } from './serve.ts';

const site = await serveKinds();
const engine = await createWebEngine({ startUrl: site.origin, viewport: VIEWPORT });
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const logOf = async (): Promise<string> => all((await engine.observe()).root).find((n) => n.testId === 'log')?.text ?? '';
const rows: object[] = [];
const bad: string[] = [];
for (const page of PAGES) {
  const url = `${site.origin}/${page.id}`;
  await engine.session.restart(url);
  const nodes = all((await engine.observe()).root);
  const targets = await targetsOf(url);
  const state = treeState(nodes[0]!);
  const wrong = (t: Task, why: string): void => { bad.push(`${page.id}/${t.id}: ${why}`); };
  for (const t of page.tasks) {
    const box = targets[t.answer];
    const named = nodes.some((n) => [n.name, n.text].includes(t.answer));
    if (page.kind === 'A') {
      const node = nodes.find((n) => CONTROLS.has(n.role) && (n.name ?? n.text) === t.answer);
      if (!node) { wrong(t, '이름으로 찾을 수 없음'); continue; }
      await engine.session.restart(url);
      const again = all((await engine.observe()).root).find((n) => CONTROLS.has(n.role) && (n.name ?? n.text) === t.answer)!;
      await engine.perform(again.ref, 'tap');
      const log = await logOf(); if (log !== `누른 기록: ${t.answer}`) wrong(t, log);
      continue;
    }
    if (named) wrong(t, '정답이 트리에 이름으로 있음');
    if (!box) { wrong(t, '정답 자리가 없음'); continue; }
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    // 정답과 거의 같은 크기의 노드가 있으면 ref 로 누를 수 있다
    const refable = nodes.some((n) => n.rect && Math.abs(n.rect.x - box.x) < 8 && Math.abs(n.rect.y - box.y) < 8 && Math.abs(n.rect.width - box.width) < 16 && Math.abs(n.rect.height - box.height) < 16);
    if (refable !== (page.kind === 'B')) wrong(t, page.kind === 'B' ? '트리에 노드가 없음' : '트리에 노드가 있음');
    await engine.session.restart(url);
    if (t.needsDrag) {
      if (box.visible) wrong(t, '처음부터 보임');
      await engine.performAt(340, 400, 'drag_to', { x: 40, y: 400 });
      await engine.performAt(cx - 300, cy, 'tap');
    } else await engine.performAt(cx, cy, 'tap');
    const log = await logOf();
    if (log !== `누른 기록: ${t.answer}`) wrong(t, log);
  }
  rows.push({ page: page.id, kind: page.kind, tasks: page.tasks.length, ...state });
}
await engine.dispose(); site.close();
writeFileSync(new URL('../evidence/check.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), viewport: VIEWPORT, ok: !bad.length, bad, rows }, null, 1) + '\n');
console.table(rows); for (const b of bad) console.log('틀림', b);
console.log(bad.length ? 'FAIL' : 'PASS'); process.exit(bad.length ? 1 : 0);
