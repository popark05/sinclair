// 그림자 비교(screen-vision 04): 전환 대기가 끝난 트리를 다음 관찰로 썼다면 새로 읽은 트리와 달랐을 턴을 센다. 모델 없음, 화면 글자는 출력하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/shadow.ts <시리얼> <앱> <분> <동작…>
//   동작: 글자(그 이름의 버튼 탭) | < (뒤로) | v (아래로 스크롤) | ^ (위로)
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { openDevice } from './open-device.ts';
const [serial, app, minutes, ...moves] = process.argv.slice(2) as [string, string, string, ...string[]];
const { backend, close } = await openDevice(serial);
const rpc = rpcOverDispatcher(createDeviceServer([backend]));
const call = rpc.call.bind(rpc) as (m: string, p: unknown) => Promise<unknown>;
let last: SemanticNode | undefined, lastAt = 0, lastCall = '', dumps: SemanticNode[] = [];
const engine = createMobileEngine({ call: async (m: string, p: unknown) => {
  const r = await call(m, p); lastCall = m;
  if (m === 'device.dump.ui') { last = r as SemanticNode; lastAt = Date.now(); dumps.push(last); } else dumps = [];
  return r;
} } as never, { deviceId: serial, appId: app });
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const ACT = new Set(['button', 'textbox', 'checkbox', 'switch', 'radio', 'tab', 'slider', 'combobox', 'link', 'cell', 'menuitem']);
const label = (n: SemanticNode): string => n.name ?? n.text ?? all(n).slice(1).map((c) => c.name ?? c.text).find(Boolean) ?? '';
const shape = (r: SemanticNode) => all(r).map((n) => `${n.role}|${n.name ?? ''}|${n.testId ?? ''}`).join('\n');
const acts = (r: SemanticNode, rect: boolean) => all(r).filter((n) => ACT.has(n.role)).map((n) => `${n.role}|${label(n)}|${n.testId ?? ''}|${JSON.stringify(n.states ?? {})}${rect && n.rect ? `|${[n.rect.x, n.rect.y, n.rect.width, n.rect.height].map(Math.round)}` : ''}`).join('\n');
const t = { turns: 0, settled: 0, nodes: 0, rects: 0, missed: 0, unsettledNodes: 0, still: 0, stillLocal: 0, stillMs: 0, savedMs: [] as number[], ageMs: [] as number[] };
const words = (r: SemanticNode) => all(r).map((n) => `${n.text ?? ''}|${n.value ?? ''}|${JSON.stringify(n.states ?? {})}`).join('\n');
const until = Date.now() + Number(minutes) * 60_000;
loop: for (;;) {
  await engine.session!.restart(app);
  for (const m of moves) {
    if (Date.now() > until) break loop;
    const root = (await engine.observe()).root; dumps = []; const began = Date.now();
    try {
      if (m === '<') await engine.session!.back!();
      else if (m === 'v' || m === '^') await engine.perform(root.ref, 'scroll', m === 'v' ? 'down' : 'up');
      else { const hit = all(root).find((n) => ACT.has(n.role) && label(n).trim() === m); if (!hit) { t.missed++; continue; } await engine.perform(hit.ref, 'tap'); }
    } catch { t.missed++; continue; }
    if (lastCall !== 'device.dump.ui' || !last || dumps.length < 2) continue;
    // 역할·이름은 그대로인데 끝난 동작: 전환 대기 상한까지 기다렸다. 그중 글자·상태는 바뀐 것
    if (shape(root) === shape(last)) { t.still++; t.stillMs += Date.now() - began; if (words(root) !== words(last)) t.stillLocal++; }
    // "바뀐 뒤 같음" 으로 끝났나: 마지막 두 읽기가 같고, 그 앞에 다른 모양이 있었다
    const s = dumps.map(shape), settled = s.at(-1) === s.at(-2) && shape(root) !== s.at(-1);
    const reuse = last, age = Date.now() - lastAt, t0 = Date.now(), fresh = (await engine.observe()).root;
    t.turns++; t.savedMs.push(Date.now() - t0); t.ageMs.push(age);
    const dn = acts(reuse, false) !== acts(fresh, false), dr = acts(reuse, true) !== acts(fresh, true);
    if (settled) { t.settled++; if (dn) t.nodes++; else if (dr) t.rects++; } else if (dn) t.unsettledNodes++;
    if (settled && (dn || dr)) console.log('다름', JSON.stringify(m), dn ? '노드' : '자리만');
  }
}
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
console.log(JSON.stringify({ turns: t.turns, settled: t.settled, 조작노드다름: t.nodes, 자리만다름: t.rects, 안잠잠하고다름: t.unsettledNodes, 못한동작: t.missed, 구조그대로: t.still, 그중글자나상태만바뀜: t.stillLocal, 구조그대로평균ms: t.still ? Math.round(t.stillMs / t.still) : 0, 읽기중앙값ms: med(t.savedMs), 나이중앙값ms: med(t.ageMs) }));
await close(); process.exit(0);
