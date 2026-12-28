// 앱을 켠 뒤 시작·로딩 화면이 얼마나 머무는지(screen-vision 14). 켜고 읽기만 하고 아무것도 누르지 않는다. 화면 글자는 출력하지 않는다(개수·역할·rect 만).
// 사용(리포 루트): node --experimental-transform-types --no-warnings .scratch/screen-vision/bench/launch.ts <시리얼> <앱 id> [횟수=3]
// '화면' 줄: 그 화면이 처음 보인 때와 머문 시간. '조작 0 글 0~1' 이 mobile-engine 의 로딩 화면 규칙에 걸리는 화면이다.
// 'restart' 줄: 엔진이 첫 화면을 넘겨줄 때까지 걸린 시간과 그 화면. 고치기 전 커밋에서도 돌려 견준다.
import { fileURLToPath } from 'node:url';
import { createDeviceServer, type DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';

const WATCH_MS = Number(process.env['WATCH_MS'] ?? 12_000), POLL_MS = 150;
/** Android 진행 표시(ProgressBar)가 slider 로 와서 뺀다 — mobile-engine 의 isControl 과 같다 */
const CONTROLS = new Set(['button', 'link', 'tab', 'menuitem', 'checkbox', 'switch', 'radio', 'textbox', 'searchbox', 'combobox']);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];

export function shape(root: SemanticNode): string {
  const nodes = all(root), roles = new Map<string, number>(), words = new Set<string>();
  for (const n of nodes) {
    roles.set(n.role, (roles.get(n.role) ?? 0) + 1);
    if (n.role !== 'slider') for (const s of [n.name, n.text, n.value]) if (s?.trim()) words.add(s.trim());
  }
  const r = root.rect;
  return `노드 ${nodes.length} 조작 ${nodes.filter((n) => CONTROLS.has(n.role)).length} 글 ${words.size} [${[...roles].map(([k, v]) => `${k} ${v}`).join(', ')}] 뿌리 ${r ? `${r.x},${r.y} ${r.width}x${r.height}` : '없음'}`;
}

export async function measure(backend: DeviceBackend, deviceId: string, appId: string, times: number, out: (s: string) => void = console.log): Promise<void> {
  const rpc = rpcOverDispatcher(createDeviceServer([backend]));
  const call = rpc.call.bind(rpc) as (m: string, p: object) => Promise<unknown>;
  for (let i = 1; i <= times; i++) {
    out(`== ${i}번째`);
    await call('device.apps.terminate', { deviceId, appId }); await wait(1_000);
    await call('device.apps.launch', { deviceId, appId });
    const t0 = Date.now(); let prev = '', since = 0;
    const flush = (now: number) => { if (prev) out(`화면 ${String(since).padStart(5)}ms 부터 ${String(now - since).padStart(5)}ms 동안 ${prev}`); };
    while (Date.now() - t0 < WATCH_MS) {
      const line = shape(await call('device.dump.ui', { deviceId }) as SemanticNode), now = Date.now() - t0;
      if (line !== prev) { flush(now); prev = line; since = now; }
      await wait(POLL_MS);
    }
    flush(Date.now() - t0);
    const engine = createMobileEngine(rpc, { deviceId, appId }), t1 = Date.now();
    await engine.session!.restart();
    const ms = Date.now() - t1;
    out(`restart ${ms}ms 뒤 첫 화면: ${shape((await engine.observe()).root)}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [serial, appId, times] = process.argv.slice(2);
  if (!serial || !appId) { console.error('사용: launch.ts <시리얼> <앱 id> [횟수=3]'); process.exit(1); }
  const { guarded } = await import('./car-guard.ts'); const { openDevice } = await import('./open-device.ts');
  const { backend, close } = await openDevice(serial);
  try { await measure(guarded(backend), serial, appId, Number(times ?? 3)); } finally { await close(); }
  process.exit(0);
}
