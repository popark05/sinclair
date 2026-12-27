// 실기 앱마다 첫 화면의 트리 상태(screen-vision 15). 앱을 켜고 읽기만 한다 — 누르지 않는다. 화면 글자는 출력도 저장도 하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/tree-apps.ts <시리얼> <결과.json> <앱 id…>
import { writeFileSync } from 'node:fs';
import { openDevice } from './open-device.ts';
import { treeState, type TreeState } from './tree-state.ts';
const [serial, out, ...apps] = process.argv.slice(2) as [string, string, ...string[]];
const { backend, close } = await openDevice(serial);
const rows: Array<{ app: string; settledMs?: number; error?: string } & Partial<TreeState>> = [];
for (const app of apps) {
  try {
    await backend.launchApp(serial, app);
    const t0 = Date.now(); let last = '', since = t0, state: TreeState | undefined;
    // 숫자가 1.5초 그대로이고 켠 지 4초가 지나면 끝(상한 12초: 지도·광고는 끝내 멈추지 않는다)
    while (Date.now() - t0 < 12_000) {
      await new Promise((r) => setTimeout(r, 400));
      state = treeState(await backend.dumpUi(serial));
      const key = JSON.stringify(state); if (key !== last) { last = key; since = Date.now(); }
      if (Date.now() - since > 1_500 && Date.now() - t0 > 4_000) break;
    }
    rows.push({ app, settledMs: since - t0, ...state });
  } catch (e) { rows.push({ app, error: (e as Error).message.slice(0, 80) }); }
}
await backend.button(serial, 'home').catch(() => {});
await close();
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), device: `…${serial.slice(-4)}`, rows }, null, 1) + '\n'); console.table(rows); process.exit(0);
