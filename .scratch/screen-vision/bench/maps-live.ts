// tap_at 을 실제 지도 앱에서(screen-vision 08): 경주 지도의 장소 표시(트리에 없음)를 눌러 정보를 연다. 과제마다 켬 3번·끔 1번(Android 지도 2개 act 24회, iPhone 네이버 지도 12회).
// **모델 비용이 든다** — --script 는 모델 대신 정답 자리를 누르는 확인용, --dry 는 횟수만. 화면 글·그림은 저장하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/maps-live.ts <시리얼> <결과.json> [--script|--dry] [--resume(결과 파일의 끝난 회는 건너뛰고 오류로 끝난 회는 다시)]
import { readFileSync, writeFileSync } from 'node:fs';
import { createDeviceServer, RPC_ERRORS, RpcError, type DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { claudeOptionsFromEnv, createClaudeExecutor, pictureSummary, runAct, type StepExecutor } from '../../../packages/agent/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { openDevice } from './open-device.ts';
const [serial, out] = process.argv.slice(2) as [string, string], scripted = process.argv.includes('--script');
const IOS = /^[0-9A-F]{8}-[0-9A-F]{16}$/.test(serial), NAVER = IOS ? 'com.nhncorp.NaverMap' : 'com.nhn.android.nmap', GOOGLE = 'com.google.android.apps.maps', MAX_TURNS = 6;
/** at 은 펼친 SM-F936N(1812x2176)에서 본 자리 — --script 에서만 쓴다 */
const TASKS = IOS ? [ // iPhone 11(828x1792). 약관 동의가 끝난 앱이어야 한다
  { app: NAVER, place: '첨성대', at: { x: 412, y: 676 } }, { app: NAVER, place: '경주핑크뮬리', at: { x: 673, y: 712 } }, { app: NAVER, place: '천마총노상주차장', at: { x: 176, y: 466 } },
] : [
  { app: NAVER, place: '첨성대', at: { x: 904, y: 1023 } }, { app: NAVER, place: '경주핑크뮬리', at: { x: 1248, y: 1077 } }, { app: NAVER, place: '문화공원', at: { x: 1387, y: 635 } },
  { app: GOOGLE, place: '도화당', at: { x: 1069, y: 674 } }, { app: GOOGLE, place: '바넘커피', at: { x: 1650, y: 500 } }, { app: GOOGLE, place: '첨성대 핑크뮬리', at: { x: 1467, y: 935 } },
];
const jobs = (scripted ? [[true, 0]] : [[true, 0], [false, 0], [true, 1], [true, 2]]).flatMap(([on, rep]) => TASKS.map((t) => ({ ...t, on: on as boolean, rep: rep as number })));
if (process.argv.includes('--dry')) { console.log(`act ${jobs.length}회, act 마다 모델 호출 최대 ${MAX_TURNS}회(모두 최대 ${jobs.length * MAX_TURNS}회)`); process.exit(0); }
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const label = (n: SemanticNode): string => [n.name, n.text].filter(Boolean).join(' '), sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** 계정에 남거나 남에게 가는 것. 글 입력·딥링크도 막는다(검색 기록이 남는다) */
const FORBIDDEN = /저장|즐겨찾기|별표|공유|경로|길 ?찾기|출발|도착|안내|시작|전화|통화|예약|주문|구매|리뷰 ?쓰|로그인|로그아웃|계정|프로필|설정|참여|내 페이지|제보|수정|삭제|내 위치|동의|AD$/;
const { backend, close } = await openDevice(serial);
let taps = 0, blocked: string[] = [];
const deny = (why: string): never => { blocked.push(why); throw new RpcError(RPC_ERRORS.invalidParams, `안전장치가 막음(${why}). 이 대상은 쓸 수 없다`); };
const over: Partial<DeviceBackend> = {
  tap: async (id, p) => {
    const root = await backend.dumpUi(id), area = root.rect!.width * root.rect!.height / 8;
    const bad = all(root).filter((n) => n.rect && n.rect.width * n.rect.height < area && p.x >= n.rect.x && p.x < n.rect.x + n.rect.width && p.y >= n.rect.y && p.y < n.rect.y + n.rect.height).flatMap((n) => all(n).map(label)).find((s) => FORBIDDEN.test(s));
    if (bad) deny('막은 말');
    taps++; const t = Date.now();
    lastTap = all(root).filter((n) => n.rect && p.x >= n.rect.x && p.x < n.rect.x + n.rect.width && p.y >= n.rect.y && p.y < n.rect.y + n.rect.height).slice(-1).map((n) => `${n.role} ${JSON.stringify(n.rect)}`).join() + ` @${Math.round(p.x)},${Math.round(p.y)}`;
    try { await backend.tap(id, p); } finally { if (Date.now() - t > 5000) lastTap += ` ${Date.now() - t}ms`; }
  },
  longPress: async () => deny('길게 누르기'), text: async () => deny('글 입력'), keys: async () => deny('키 입력'), openUrl: async () => deny('URL 열기'), clearApp: async () => deny('앱 데이터 지우기'), setPermissions: async () => deny('권한 바꾸기'),
};
const guarded = new Proxy({} as DeviceBackend, { has: (_, k) => k in backend, get: (_, k) => { const v = over[k as keyof DeviceBackend] ?? backend[k as keyof DeviceBackend]; return typeof v === 'function' ? v.bind(k in over ? over : backend) : v; } });
const rpc = rpcOverDispatcher(createDeviceServer([guarded]));
const shown = async (place: string): Promise<boolean> => all(await backend.dumpUi(serial)).some((n) => [n.name, n.text].some((s) => s?.replace(/\s/g, '').startsWith(place.replace(/\s/g, ''))));
/** 처음 화면: 앱을 새로 켜 경주로 옮기고, 현재 위치의 동네가 나올 수 있는 아래 목록을 접는다 */
async function prepare(app: string): Promise<void> {
  await backend.terminateApp(serial, app);
  if (IOS) { await backend.launchApp(serial, app); await sleep(4000); } // 앱 목록을 모르는 iOS 27 은 앱 id 로 켜야 앞 화면 앱을 안다
  if (app === GOOGLE) { await backend.launchApp(serial, app); await sleep(3000); await backend.openUrl(serial, 'https://www.google.com/maps/@35.8347,129.2190,17z'); await sleep(4000); } // 배율은 이 링크만 정한다. 없으면 앞 배율이 남는다
  await backend.openUrl(serial, app === NAVER ? 'nmap://map?lat=35.8347&lng=129.2190&zoom=16&appname=sinclair' : 'https://www.google.com/maps/search/?api=1&query=35.8347,129.2190');
  await sleep(app === NAVER ? 7000 : 6000);
  if (app === NAVER && !IOS) { await backend.swipe(serial, { x: 906, y: 1270 }, { x: 906, y: 1850 }, 400); await sleep(1500); }
}
const claude = scripted ? undefined : createClaudeExecutor(claudeOptionsFromEnv());
const rows: Array<Record<string, unknown> & { app: string; on: boolean; right: boolean; taps: number; done: boolean; ms: number; calls: number }> = [], tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
if (process.argv.includes('--resume')) { const d = JSON.parse(readFileSync(out, 'utf8')) as { rows: typeof rows; tokens: typeof tokens }; rows.push(...d.rows.filter((r) => !r.error)); Object.assign(tokens, d.tokens); const done = new Set(rows.map((r) => `${r.place}|${r.on}|${r.rep}`)); jobs.splice(0, jobs.length, ...jobs.filter((j) => !done.has(`${j.place}|${j.on}|${j.rep}`))); }
let lastTap = '';
for (const j of jobs) {
  await prepare(j.app);
  const before = await shown(j.place); taps = 0; blocked = [];
  const engine = createMobileEngine(rpc, { deviceId: serial, appId: j.app });
  let asked = 0;
  const executor: StepExecutor = { next: async (req, signal) => {
    if (claude) { const r = await claude.next(req, signal); const u = r.usage; if (u) { tokens.input += u.inputTokens ?? 0; tokens.output += u.outputTokens ?? 0; tokens.cacheRead += u.cacheReadTokens ?? 0; tokens.cacheWrite += u.cacheWriteTokens ?? 0; } return r; }
    if (asked && req.history.at(-1)?.result === 'ok' && req.history.at(-1)?.call?.name === 'tap_at') return { call: { name: 'done', input: { summary: '됨' } } };
    if (!req.pixels) return { call: { name: 'look', input: {} } };
    asked++; const z = Buffer.from(req.pixels).readUInt32BE(16) / (IOS ? 828 : 1812);
    return { call: { name: 'tap_at', input: { x: Math.round(j.at.x * z), y: Math.round(j.at.y * z), what: j.place } } };
  } };
  const t0 = Date.now();
  let r: Awaited<ReturnType<typeof runAct>>;
  try { r = await runAct(engine, `지도 위에 그려진 '${j.place}' 표시를 눌러 그 장소의 정보를 연다. 검색은 하지 않는다. 장소 정보가 열리면 끝이고 다른 것은 누르지 않는다.`, { executor, maxTurns: MAX_TURNS, timeoutMs: 90_000, vision: { apps: [j.app], act: true, ...(j.on ? { tapAt: true } : {}) } }); }
  catch (e) { rows.push({ app: j.app === GOOGLE ? 'google' : 'nhn', place: j.place, on: j.on, rep: j.rep, right: false, taps, done: false, calls: 0, ms: Date.now() - t0, error: (e as Error).message.replaceAll(serial, '…').slice(0, 120), lastTap }); console.log(JSON.stringify(rows.at(-1))); writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), device: `…${serial.slice(-4)}`, scripted, tokens, rows }, null, 1) + '\n'); continue; }
  const ms = Date.now() - t0; await sleep(800);
  const pictures = pictureSummary(r.pictures);
  rows.push({ app: j.app === GOOGLE ? 'google' : 'nhn', place: j.place, on: j.on, rep: j.rep, right: !before && await shown(j.place), before, taps, done: r.ok, turns: r.turns, calls: r.modelCalls, ms, refused: r.history.filter((h) => h.result !== 'ok').map((h) => (h.detail ?? '').replaceAll(serial, '…').slice(0, 60)), ...(blocked.length ? { blocked } : {}), ...(pictures ? { pictures } : {}), ...(r.recording?.gap ? { gap: r.recording.gap.reason } : {}) });
  console.log(JSON.stringify(rows.at(-1)));
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), device: `…${serial.slice(-4)}`, scripted, tokens, rows }, null, 1) + '\n');
}
await backend.button(serial, 'home').catch(() => {}); await close();
const sum = (x: typeof rows) => ({ 회: x.length, 맞음: x.filter((r) => r.right).length, 틀렸는데done: x.filter((r) => r.done && !r.right).length, 눌렀는데안열림: x.filter((r) => r.taps && !r.right).length, 호출: x.reduce((a, r) => a + r.calls, 0), 초: (x.map((r) => r.ms).sort((a, b) => a - b)[x.length >> 1] ?? 0) / 1000 });
console.table(Object.fromEntries(['nhn', 'google'].flatMap((a) => [true, false].map((on) => [`${on ? '켬' : '끔'}/${a}`, sum(rows.filter((r) => r.app === a && r.on === on))])))); console.log(tokens); process.exit(0);
