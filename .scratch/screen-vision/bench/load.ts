// 웹 화면이 뜨는 동안 트리가 어떻게 바뀌는지: 버튼을 누른 뒤 8초 동안 200ms 마다 읽는다. 글자는 개수만, 짧은 표지만 출력.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/load.ts <시리얼> <누를 이름 › 누를 이름…> …
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { guarded } from './car-guard.ts';
import { openDevice } from './open-device.ts';
const [serial, ...paths] = process.argv.slice(2) as [string, ...string[]];
const { backend, close } = await openDevice(serial);
const rpc = rpcOverDispatcher(createDeviceServer([guarded(backend)])); const call = rpc.call.bind(rpc) as (m: string, p: object) => Promise<any>;
const d = { deviceId: serial }, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const text = (n: SemanticNode) => (n.name ?? n.text ?? '').trim();
for (const p of paths) {
  await call('device.apps.terminate', { ...d, appId: 'com.kia.oneapp.kr.qa' }); await call('device.apps.launch', { ...d, appId: 'com.kia.oneapp.kr.qa' }); await wait(7000);
  const names = p.split('›').map((s) => s.trim());
  for (const [i, name] of names.entries()) {
    const hit = all(await call('device.dump.ui', d)).find((x) => x.role === 'button' && all(x).some((c) => text(c) === name)); if (!hit?.rect) { console.log('없음', name); break; }
    await call('device.io.tap', { ...d, x: Math.round(hit.rect.x + hit.rect.width / 2), y: Math.round(hit.rect.y + hit.rect.height / 2) });
    if (i < names.length - 1) { await wait(6000); continue; }
    console.log('==', p); const t0 = Date.now(); let prev = '';
    while (Date.now() - t0 < 8000) {
      const nodes = all(await call('device.dump.ui', d)), web = nodes.filter((n) => n.role === 'webview');
      const inside = web.flatMap((w) => all(w).slice(1)), labels = inside.map(text).filter(Boolean);
      const line = `노드 ${nodes.length} 웹뷰 ${web.length} 웹 안 ${inside.length} 글자 ${labels.length} 버튼 ${inside.filter((n) => n.role === 'button').length} ${JSON.stringify(labels.slice(0, 3).map((s) => s.slice(0, 22)))}`;
      if (line !== prev) console.log(`${String(Date.now() - t0).padStart(5)}ms`, line); prev = line; await wait(180);
    }
  }
}
await close(); process.exit(0);
