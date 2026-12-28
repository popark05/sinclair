// iPhone 네이버 지도의 아래 목록을 scroll_to 로 계속 넘기면 러너가 멈추는 것의 재현(screen-vision 17). 모델 없음, 누르지 않음.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/ios-scroll-hang.ts <UDID>
import { runAct, type StepExecutor } from '../../../packages/agent/src/index.ts';
import { createDeviceServer, type DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { openDevice } from './open-device.ts';
const udid = process.argv[2]!, APP = 'com.nhncorp.NaverMap';
const { backend, close } = await openDevice(udid), sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const say = (e: unknown): string => (e as Error).message.replaceAll(udid, '…').slice(0, 90);
await backend.terminateApp(udid, APP); await backend.launchApp(udid, APP); await sleep(4000);
await backend.openUrl(udid, 'nmap://map?lat=35.8347&lng=129.2190&zoom=16&appname=sinclair'); await sleep(7000);
const swipe: DeviceBackend['swipe'] = async (id, a, b, ms, hold) => {
  const t = Date.now(); let r = 'ok';
  try { await backend.swipe(id, a, b, ms, hold); } catch (e) { r = say(e); throw e; } finally { console.log('swipe', a.y, '→', b.y, r, Date.now() - t, 'ms'); }
};
const timed = new Proxy({} as DeviceBackend, { has: (_, k) => k in backend, get: (_, k) => { const v = k === 'swipe' ? swipe : backend[k as keyof DeviceBackend]; return typeof v === 'function' ? v.bind(backend) : v; } });
const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([timed])), { deviceId: udid, appId: APP });
let n = 0;
const executor: StepExecutor = { next: async () => (++n <= 6 ? { call: { name: 'scroll_to', input: { direction: n % 2 ? 'down' : 'up', label: '첨성대' } } } : { call: { name: 'done', input: { summary: '끝' } } }) };
await runAct(engine, '스크롤', { executor, maxTurns: 8, timeoutMs: 140_000 }).then((r) => console.log('끝', r.ok, r.reason ?? ''), (e) => console.log('던짐', say(e)));
const t = Date.now(); console.log('화면 읽기', await backend.dumpUi(udid).then(() => 'ok', say), Date.now() - t, 'ms');
await close(); process.exit(0);
