// 그림 턴에 늘어나는 시간과 막힌 까닭(screen-vision 05). 모델은 부르지 않고 그림은 이 프로세스 밖으로 나가지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/picture.ts <기기 id | web:URL> <앱 id 또는 origin> <결과.json> [횟수]
import { writeFileSync } from 'node:fs';
import { DEFAULT_PII } from '../../../packages/agent/src/pii.ts';
import { prepareImage } from '../../../packages/agent/src/image.ts';
import { takePicture, whyFromTree } from '../../../packages/agent/src/vision.ts';
const [device, app, out, times] = process.argv.slice(2) as [string, string, string, string?];
let engine: any, close: () => Promise<unknown>;
if (device.startsWith('web:')) {
  const { createWebEngine } = await import('../../../packages/engine-web/src/index.ts');
  engine = await createWebEngine({ startUrl: device.slice(4) }); close = () => engine.dispose();
} else {
  const { createDeviceServer } = await import('../../../packages/device-layer/src/index.ts');
  const { createMobileEngine, rpcOverDispatcher } = await import('../../../packages/engine-mobile/src/index.ts');
  const { guarded } = await import('./car-guard.ts'); const { openDevice } = await import('./open-device.ts');
  const d = await openDevice(device); close = d.close;
  engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([guarded(d.backend)])), { deviceId: device, appId: app });
}
await engine.session.open(app.startsWith('http') ? device.slice(4) : app);
const gate = { mode: { apps: new Set([app]), always: true }, hasSecrets: false, hideTree: DEFAULT_PII.redactTree };
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const observe: number[] = [], picture: number[] = [], shrink: number[] = []; const outcomes: Record<string, number> = {}; let size: unknown, why: unknown;
for (let i = 0; i < Number(times ?? 8); i++) {
  let t = performance.now(); const o = await engine.observe(); observe.push(Math.round(performance.now() - t));
  why = whyFromTree(o.root); t = performance.now();
  const p = await takePicture((x) => engine.observe(x), o.root, gate, new AbortController().signal); picture.push(Math.round(performance.now() - t));
  const key = 'blocked' in p ? p.blocked : 'sent'; outcomes[key] = (outcomes[key] ?? 0) + 1;
  if ('image' in p) { size = [p.image.width, p.image.height, p.image.png.byteLength]; t = performance.now(); prepareImage(p.observed.pixels!); shrink.push(Math.round(performance.now() - t)); }
}
const r = { at: new Date().toISOString(), target: device.startsWith('web:') ? 'web' : app, why, outcomes, size, observeMs: med(observe), pictureMs: med(picture), shrinkMs: med(shrink), raw: { observe, picture, shrink } };
writeFileSync(out, JSON.stringify(r, null, 1)); console.log(JSON.stringify(r)); await close(); process.exit(0);
