// 스와이프 방식별 관성(screen-vision 11): 손가락이 간 거리보다 목록이 얼마나 더 가는지, 멈출 때까지 얼마나 걸리는지. 모델 없음, 화면 글자는 출력하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/inertia.ts <시리얼> <앱> [반복]
import { openDevice } from './open-device.ts';
import { scrollContainerOf, type SemanticNode } from '../../../packages/protocol/src/index.ts';
const [serial, app, times = '3'] = process.argv.slice(2) as [string, string, string?];
const { backend: b, close } = await openDevice(serial);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
console.log('헬퍼', (await b.info(serial)).helper);
const tops = (root: SemanticNode) => { const m = new Map<string, number>(), dup = new Set<string>(); const v = (n: SemanticNode) => { const k = `${n.role}|${n.name ?? ''}|${n.text ?? ''}`; if ((n.name || n.text) && n.rect) { if (m.has(k)) dup.add(k); m.set(k, n.rect.y); } n.children?.forEach(v); }; v(scrollContainerOf(root)); dup.forEach((k) => m.delete(k)); return m; };
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const moved = (x: Map<string, number>, y: Map<string, number>) => med([...x].filter(([k]) => y.has(k)).map(([k, v]) => v - y.get(k)!).filter((d) => d !== 0)) ?? 0;
await b.terminateApp(serial, app); await b.launchApp(serial, app); await sleep(3000);
const r = scrollContainerOf(await b.dumpUi(serial)).rect!, x = Math.round(r.x + r.width / 2), mid = r.y + r.height / 2, D = Math.round(r.height * 0.5);
const from = { x, y: Math.round(mid + D / 2) }, to = { x, y: Math.round(mid - D / 2) };
for (const [ms, hold] of (process.argv[5] ?? '1200:0,300:150').split(',').map((c) => c.split(':').map(Number) as [number, number])) for (let i = 0; i < Number(times); i++) {
  for (let k = 0; k < 2; k++) await b.swipe(serial, { x, y: from.y - D / 2 }, { x, y: from.y }, 150); await sleep(900); await b.dumpUi(serial);
  const before = tops(await b.dumpUi(serial)), t0 = Date.now();
  await b.swipe(serial, from, to, ms, hold); const swipeMs = Date.now() - t0;
  let last = tops(await b.dumpUi(serial)), still = Date.now(); const first = moved(before, last);
  while (Date.now() - still < 500) { const now = tops(await b.dumpUi(serial)); if (moved(last, now) !== 0) { still = Date.now(); } last = now; }
  console.log(JSON.stringify({ ms, hold, finger: D, atRelease: first, final: moved(before, last), swipeMs, settledMs: still - t0 }));
}
await close(); process.exit(0);
