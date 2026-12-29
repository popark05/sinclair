// 관문 1(screen-vision 02)에 쓸 화면 30장을 만든다: 트리·그림·상자를 그린 그림·정답 상자. 모델을 부르지 않는다. 정답은 샘플이 정하므로 결과를 보기 전에 정해진다.
// 사용(리포 루트): node --experimental-transform-types evals/screen-vision/capture.ts <저장 폴더(리포 밖)>
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createWebEngine, findBrowser, launchBrowser } from '../../packages/engine-web/src/index.ts';
import type { SemanticNode } from '../../packages/protocol/src/index.ts';
import { CONTROLS } from '../../.scratch/screen-vision/bench/tree-state.ts';
import { PAGES } from '../../samples/app-kinds/pages.ts';
import { serveKinds } from '../../samples/app-kinds/scripts/serve.ts';
import { targetsOf, VIEWPORT } from '../../samples/app-kinds/scripts/targets.ts';
import { serveShop } from '../../samples/web-shop/scripts/serve.ts';

export interface Case { id: string; group: 'icon' | 'missing' | 'plain'; app: string; goal: string; root: SemanticNode; box: { x: number; y: number; width: number; height: number }; scale: number }
const dir = process.argv[2]!; mkdirSync(dir, { recursive: true });
/** 같은 화면의 거의 같은 과제는 하나만(관문의 분모를 종류마다 10장으로) */
const SKIP = new Set(['rowicon-dismiss2', 'seats-d5']);
/** 보내는 그림의 긴 변이 1440 이 되게: 05 의 제품 경로와 같은 크기 */
const SCALE = 1440 / VIEWPORT.height;
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const site = await serveKinds(), shop = await serveShop();
const engine = await createWebEngine({ startUrl: site.origin, viewport: VIEWPORT });
const browser = await launchBrowser(findBrowser(process.env)!, { headless: true });
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });

const jobs = [
  ...PAGES.flatMap((p) => p.tasks.filter((t) => !t.needsDrag).map((t) => ({ id: `${p.id}-${t.id}`, group: ({ A: 'plain', B: 'icon', D: 'missing' } as const)[p.kind], app: p.id, url: `${site.origin}/${p.id}`, goal: t.goal, answer: t.answer }))),
  ...[['milk', '우유를 장바구니에 담는다', '우유 담기'], ['bread', '식빵을 장바구니에 담는다', '식빵 담기'], ['cart', '장바구니를 연다', '장바구니 (0)']].map(([id, goal, answer]) => ({ id: `shop-${id}`, group: 'plain' as const, app: 'web-shop', url: `${shop.url}/fixed/`, goal: goal!, answer: answer! })),
];
const cases: Case[] = [];
for (const j of jobs.filter((x) => !SKIP.has(x.id))) {
  await engine.session.restart(j.url);
  const { root } = await engine.observe();
  const box = j.group === 'plain' ? all(root).find((n) => CONTROLS.has(n.role) && (n.name ?? n.text) === j.answer)?.rect : (await targetsOf(j.url))[j.answer];
  if (!box) throw new Error(`정답 자리를 찾지 못함: ${j.id}`);
  const page = await context.newPage(); await page.goto(j.url);
  writeFileSync(path.join(dir, `${j.id}.png`), await page.screenshot());
  // 상자: 조작 노드마다 테두리와 ref. 색은 화면과 겹치지 않게 하나로
  const marks = all(root).filter((n) => n.rect && CONTROLS.has(n.role)).map((n) => ({ ref: n.ref, ...n.rect! }));
  await page.evaluate(`for (const m of ${JSON.stringify(marks)}) document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;left:' + m.x + 'px;top:' + m.y + 'px;width:' + m.width + 'px;height:' + m.height + 'px;border:1.5px solid #e000c0"><b style="position:absolute;left:0;top:0;font:10px sans-serif;background:#e000c0;color:#fff;padding:0 2px">' + m.ref + '</b></div>')`);
  writeFileSync(path.join(dir, `${j.id}.boxes.png`), await page.screenshot()); await page.close();
  cases.push({ id: j.id, group: j.group, app: j.app, goal: j.goal, root, box: { x: box.x, y: box.y, width: box.width, height: box.height }, scale: SCALE });
}
writeFileSync(path.join(dir, 'cases.json'), JSON.stringify(cases, null, 1));
const count = (g: string): number => cases.filter((c) => c.group === g).length;
console.log(`화면 ${cases.length}장: 이름 없는 아이콘 ${count('icon')}, 트리에 없는 대상 ${count('missing')}, 평범 ${count('plain')} → ${dir}`);
process.exit(0);
