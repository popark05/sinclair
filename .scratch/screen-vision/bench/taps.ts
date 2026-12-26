// 탭 한 턴(screen-vision 03)을 RPC 단위로 나눠 잰다. 모델 대신 1.3초를 쉰다: 관찰 → 쉼 → 재관찰(안전망) → 탭. 화면 글자는 출력하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/taps.ts <시리얼> <앱> <반복> <reuse|fresh> <이름> [이름…]
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { openDevice } from './open-device.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
const [serial, app, times, modes, ...names] = process.argv.slice(2) as [string, string, string, string, ...string[]];
const { backend, close } = await openDevice(serial);
const rpc = rpcOverDispatcher(createDeviceServer([backend]));
let rows: string[] = [], t0 = 0, reads = 0;
const walk = (n: SemanticNode, f: (n: SemanticNode) => string): string => [f(n), ...(n.children ?? []).map((c) => walk(c, f))].join('\n');
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)!) | 0; return (h >>> 0).toString(36).slice(0, 4); };
const call = rpc.call.bind(rpc) as (m: string, p: unknown) => Promise<unknown>;
const engine = createMobileEngine({ call: async (m: string, p: unknown) => {
  const s = Date.now(), r = await call(m, p); let x = '';
  if (m === 'device.dump.ui') { reads++; x = `:${hash(walk(r as SemanticNode, (n) => `${n.role}|${n.name ?? ''}|${n.testId ?? ''}`))}`; }
  rows.push(`${s - t0}+${Date.now() - s} ${m.split('.').at(-1)}${x}`); return r;
} } as never, { deviceId: serial, appId: app });
const find = (n: SemanticNode, name: string): SemanticNode | undefined => (n.name === name && n.role === 'button' ? n : n.children?.map((c) => find(c, name)).find(Boolean));
for (let i = 0; i < Number(times); i++) for (const mode of modes.split(',')) {
  await engine.session!.restart(app);
  for (const [k, name] of names.entries()) {
    await engine.observe(); await new Promise((r) => setTimeout(r, 1300));
    const node = find((await engine.observe()).root, name); if (!node) { console.log('없음', k); break; }
    if (mode === 'fresh') await new Promise((r) => setTimeout(r, 210)); // 재사용 상한(200ms)을 넘겨 예전처럼 새로 읽게 한다
    rows = []; reads = 0; t0 = Date.now(); await engine.perform(node.ref, 'tap');
    console.log(mode, `탭${k + 1}`, Date.now() - t0, `읽기 ${reads}`, rows.join(' | '));
  }
}
await close(); process.exit(0);
