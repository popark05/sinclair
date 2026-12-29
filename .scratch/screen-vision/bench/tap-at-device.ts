// tap_at 을 실기 브라우저(Android 크롬, iPhone Safari)의 샘플 화면에서(screen-vision 08). 모델 대신 정답 자리를 계산하는 대본 — 그림·허용 앱·직전 비교·좌표 변환이 실기에서 이어지는지만 본다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/tap-at-device.ts <시리얼> <결과.json> [<이 Mac 의 LAN 주소> — iPhone 은 터널이 없어 같은 Wi-Fi 로 연다]
import { writeFileSync } from 'node:fs';
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import type { AndroidBackend } from '../../../packages/device-layer/src/android/android-backend.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { runAct, type StepExecutor } from '../../../packages/agent/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { serveKinds } from '../../../samples/app-kinds/scripts/serve.ts';
import { openDevice } from './open-device.ts';
const [serial, out, lan] = process.argv.slice(2) as [string, string, string?], BROWSER = lan ? 'com.apple.mobilesafari' : 'com.android.chrome';
const site = await serveKinds(0, lan), { backend, close } = await openDevice(serial);
const port = Number(new URL(site.origin).port), tunnel = lan ? undefined : await (backend as AndroidBackend).openTunnel(serial, port);
if (lan) await backend.launchApp(serial, BROWSER);
const origin = tunnel ? `http://127.0.0.1:${tunnel.devicePort}` : `http://${lan}:${port}`;
const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId: serial, appId: BROWSER });
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
// 로그인된 크롬의 계정 버튼에는 이메일이 있어 그림이 (옳게) 막힌다. 이 대본은 모델을 부르지 않아 그림이 기기와 이 Mac 밖으로 나가지 않으므로 여기서만 그 글자를 뺀다
const observe = engine.observe.bind(engine);
engine.observe = async (o) => { const r = await observe(o); for (const n of all(r.root)) if (n.testId?.endsWith(':id/avatar_button')) { delete n.name; delete n.text; } return r; };
const textOf = (n: SemanticNode): string => n.text ?? n.name ?? '';
const logOf = (root: SemanticNode): SemanticNode | undefined => all(root).find((n) => textOf(n).startsWith('누른 기록:'));
const center = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
/** 화면마다 정답의 기기 좌표: 본문 왼쪽 여백이 16 CSS px 인 것으로 배율을 얻는다 */
const cases: Array<{ page: string; answer: string; at(root: SemanticNode, k: number): { x: number; y: number } }> = [
  { page: 'keypad', answer: '7', at: (root, k) => { const l = logOf(root)!.rect!, w = (root.rect!.width / k - 32) / 3; return { x: (16 + w / 2) * k, y: l.y + l.height + (12 + 2 * 105 + 52) * k }; } },
  { page: 'rowicon', answer: '예약이 바뀌었습니다 지우기', at: (root, k) => { const r = all(root).find((n) => n.role === 'button' && textOf(n) === '예약이 바뀌었습니다')!.rect!; return { x: r.x + r.width - 24 * k, y: center(r).y }; } },
];
const rows: object[] = [];
for (const c of cases) for (let rep = 0; rep < 3; rep++) {
  await engine.session!.openUrl!(`${origin}/${c.page}?${'abc'[rep]}`);
  for (let i = 0; i < 40 && !textOf(logOf((await engine.observe()).root) ?? { ref: '', role: '' }).endsWith('없음'); i++) await new Promise((r) => setTimeout(r, 250));
  let tapped = 0; const t0 = Date.now();
  const executor: StepExecutor = { next: async (req) => {
    if (tapped >= 3 || !req.tools.some((t) => t.name === 'tap_at')) return { call: { name: 'done', input: { summary: '끝' } } };
    if (tapped && req.history.at(-1)?.result === 'ok') return { call: { name: 'done', input: { summary: '됨' } } };
    if (!req.pixels) return { call: { name: 'look', input: {} } };
    tapped++;
    const { root } = await engine.observe(); const k = logOf(root)!.rect!.x / 16, p = c.at(root, k), z = Buffer.from(req.pixels).readUInt32BE(16) / root.rect!.width;
    return { call: { name: 'tap_at', input: { x: Math.round(p.x * z), y: Math.round(p.y * z), what: c.answer } } };
  } };
  const r = await runAct(engine, '정답을 한 번 누른다', { executor, maxTurns: 8, vision: { apps: [BROWSER], act: true, tapAt: true } });
  const log = textOf(logOf((await engine.observe()).root) ?? { ref: '', role: '' });
  rows.push({ page: c.page, rep, right: log === `누른 기록: ${c.answer}`, log: log.slice(0, 40), ms: Date.now() - t0, turns: r.turns, refused: r.history.filter((h) => h.result !== 'ok').map((h) => h.detail?.slice(0, 90)), blocked: r.pictures?.filter((p) => p.blocked).map((p) => p.blocked), perTurn: r.timings?.map((t) => t.guardMs + t.performMs) });
}
await backend.button(serial, 'home').catch(() => {});
await tunnel?.close(); await close(); site.close();
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), device: `…${serial.slice(-4)}`, rows }, null, 1) + '\n'); for (const r of rows) console.log(JSON.stringify(r)); process.exit(0);
