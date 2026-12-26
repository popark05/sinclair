// 찾아서 스크롤(screen-vision 11)을 RPC 단위로 나눠 잰다. 모델 없음. 화면 글자는 출력하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/scroll.ts <시리얼> <앱> <찾을 글자> <반복> [-v]
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { openDevice } from './open-device.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { scrollToLabel } from '../../../packages/agent/src/scroll-find.ts';
import { scrollContainerOf, type SemanticNode } from '../../../packages/protocol/src/index.ts';

const [serial, app, label, times = '3', verbose] = process.argv.slice(2) as [string, string, string, string?, string?];
const { backend, close } = await openDevice(serial);
const rpc = rpcOverDispatcher(createDeviceServer([backend]));
type Row = { t: number; ms: number; method: string; sig?: string; pos?: string };
let rows: Row[] = [], t0 = 0;
const walk = (n: SemanticNode, f: (n: SemanticNode) => string): string => [f(n), ...(n.children ?? []).map((c) => walk(c, f))].join('\n');
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)!) | 0; return (h >>> 0).toString(36).slice(0, 5); };
const call = rpc.call.bind(rpc) as (m: string, p: unknown) => Promise<unknown>;
const engine = createMobileEngine({ call: async (m: string, p: unknown) => {
  const s = Date.now(), r = await call(m, p), row: Row = { t: s - t0, ms: Date.now() - s, method: m };
  if (m === 'device.dump.ui') { const a = scrollContainerOf(r as SemanticNode); row.sig = hash(walk(r as SemanticNode, (n) => `${n.role}|${n.name ?? ''}|${n.testId ?? ''}`)); row.pos = hash(walk(a, (n) => `${n.text ?? ''}${n.rect?.y}`)); }
  rows.push(row); return r;
} } as never, { deviceId: serial, appId: app });
for (let i = 0; i < Number(times); i++) {
  await engine.session!.restart(app);
  rows = []; t0 = Date.now();
  let out: string; try { out = await scrollToLabel(engine, label, 'down'); } catch (e) { out = `실패 ${(e as Error).message.slice(0, 80)}`; }
  const total = Date.now() - t0, sw = rows.filter((r) => r.method === 'device.io.swipe'), d = rows.filter((r) => r.method === 'device.dump.ui');
  console.log(JSON.stringify({ i, total, swipes: sw.length, swipeMs: sw.reduce((n, r) => n + r.ms, 0), reads: d.length, readMs: d.reduce((n, r) => n + r.ms, 0), out: out.split(':')[0] }));
  if (verbose) for (const r of rows) console.log(String(r.t).padStart(6), String(r.ms).padStart(5), r.method, r.sig ?? '', r.pos ?? '');
}
await close(); process.exit(0);
