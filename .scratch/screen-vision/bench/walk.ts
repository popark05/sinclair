// 화면 모으기(관문 1): 차례로 동작하고 화면(PNG + 트리)을 폴더에 남긴다. 저장 폴더는 리포 밖으로 — 개인정보가 보일 수 있다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/walk.ts <시리얼> <저장 폴더> <동작…>
//   동작: launch:<앱> | tap:<x,y> | name:<이름> | back | swipe:<x1,y1,x2,y2> | wait:<ms> | shot:<파일 이름> | tree
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { guarded } from './car-guard.ts';
import { openDevice } from './open-device.ts';
const [serial, dir, ...steps] = process.argv.slice(2) as [string, string, ...string[]];
const { backend, close } = await openDevice(serial);
const rpc = rpcOverDispatcher(createDeviceServer([guarded(backend)]));
const call = rpc.call.bind(rpc) as (m: string, p: object) => Promise<any>;
const d = { deviceId: serial };
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const line = (n: SemanticNode) => `${n.ref} ${n.role} "${(n.name ?? n.value ?? '').slice(0, 50)}" ${n.testId?.split('/').at(-1) ?? ''} ${n.rect ? [n.rect.x, n.rect.y, n.rect.width, n.rect.height].map(Math.round).join(',') : ''}`;
for (const s of steps) {
  const [op, ...r] = s.split(':'); const arg = r.join(':'); const n = arg.split(',').map(Number);
  if (op === 'launch') await call('device.apps.launch', { ...d, appId: arg });
  else if (op === 'tap') await call('device.io.tap', { ...d, x: n[0], y: n[1] });
  else if (op === 'name') {
    const hit = all(await call('device.dump.ui', d)).find((x) => x.role === 'button' && all(x).some((c) => (c.name ?? c.text ?? '').trim() === arg)); if (!hit?.rect) { console.log('없음:', arg); break; }
    await call('device.io.tap', { ...d, x: Math.round(hit.rect.x + hit.rect.width / 2), y: Math.round(hit.rect.y + hit.rect.height / 2) });
  } else if (op === 'back') await call('device.io.button', { ...d, button: 'back' });
  else if (op === 'swipe') await call('device.io.swipe', { ...d, fromX: n[0], fromY: n[1], toX: n[2], toY: n[3], durationMs: 300, holdMs: 150 });
  else if (op === 'wait') await new Promise((ok) => setTimeout(ok, n[0]));
  else if (op === 'tree') console.log(all(await call('device.dump.ui', d)).filter((x) => x.name || x.value || x.testId || x.role === 'button').map(line).join('\n'));
  else if (op === 'shot') {
    const snap = await call('device.snapshot', d); const png = snap.screenshot?.base64;
    if (typeof png !== 'string') { console.log('그림 모양이 다름', Object.keys(snap)); break; }
    writeFileSync(path.join(dir, `${arg}.png`), Buffer.from(png, 'base64')); writeFileSync(path.join(dir, `${arg}.json`), JSON.stringify(snap.root));
    console.log('저장', arg, all(snap.root).length, '노드');
  } else { console.log('모르는 동작', s); break; }
}
await close(); process.exit(0);
