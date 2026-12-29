// 앱 종류별 그림 켬/끔 비교(screen-vision 15 세트, 07 관문 2): 종류 A·B·C 과제 4개씩, 켬/끔을 번갈아 5번 = act 120회. 채점은 과제마다 정한 화면 조건으로 하고 모델의 done 을 믿지 않는다.
// **모델 비용이 든다** — --script 는 모델 대신 정답을 누르는 확인용(과제마다 1번), --noop 은 아무것도 누르지 않는 채점 확인용(모두 틀려야 한다), --dry 는 횟수만. 화면 글·그림은 저장하지 않는다.
// 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/kinds-live.ts <Android 시리얼> <결과.json> [--script|--noop|--dry] [--resume(끝난 회는 건너뜀)]   환경: ONLY=과제 id 정규식, REPS=5, MAX_CALLS=모델 호출 상한
// 모델 비교(09): ARMS='claude-sonnet-5-5:medium,claude-sonnet-5-6:low' 처럼 주면 그림 켬/끔 대신(그림은 끔, VISION=1 이면 켬) 모델:effort 를 번갈아 돌린다
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createDeviceServer, RPC_ERRORS, RpcError, type DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { createWebEngine } from '../../../packages/engine-web/src/index.ts';
import { claudeOptionsFromEnv, createClaudeExecutor, pictureSummary, runAct, type StepExecutor } from '../../../packages/agent/src/index.ts';
import type { Engine, SemanticNode } from '../../../packages/protocol/src/index.ts';
import { PAGES } from '../../../samples/app-kinds/pages.ts';
import { serveKinds } from '../../../samples/app-kinds/scripts/serve.ts';
import { serveShop } from '../../../samples/web-shop/scripts/serve.ts';
import { openDevice } from './open-device.ts';

const [serial, out] = process.argv.slice(2) as [string, string], flag = (n: string): boolean => process.argv.includes(n);
const scripted = flag('--script'), noop = flag('--noop'), only = new RegExp(process.env['ONLY'] ?? '.'), REPS = Number(process.env['REPS'] ?? 5), MAX_CALLS = Number(process.env['MAX_CALLS'] ?? 600), MAX_TURNS = 8;
const ARMS = process.env['ARMS']?.split(',').map((a) => { const [model, effort] = a.split(':') as [string, 'low' | 'medium']; return { name: a, ex: () => createClaudeExecutor({ ...claudeOptionsFromEnv(), model, effort }) }; });
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const text = (n: SemanticNode): string => (n.name ?? n.text ?? '').trim(), sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const id = (n: SemanticNode): string => n.testId?.split('/').at(-1) ?? '';
type Find = (nodes: SemanticNode[]) => SemanticNode | undefined;
/** app: 끝 화면 확인(맞으면 true). steps: --script 가 차례로 누를 것(글자면 그 글자까지 scroll_to) */
interface Task { id: string; kind: 'A' | 'B' | 'C'; on: 'device' | 'web'; app: string; goal: string; right(nodes: SemanticNode[]): boolean; steps: Array<Find | string> }
const SETTINGS = 'com.android.settings', CLOCK = 'com.sec.android.app.clockpackage', GOOGLE = 'com.google.android.apps.maps', WIKI = 'https://ko.wikipedia.org';
const named = (re: RegExp): Find => (ns) => ns.find((n) => re.test(text(n)) && n.rect);
const has = (ns: SemanticNode[], re: RegExp): boolean => ns.some((n) => re.test(text(n)));
const kinds = await serveKinds(), shop = await serveShop();
const icon = (page: string, task: string, index: number): Task => { const t = PAGES.find((p) => p.id === page)!.tasks.find((x) => x.id === task)!; return { id: `B-${page}`, kind: 'B', on: 'web', app: `${kinds.origin}/${page}`, goal: t.goal, right: (ns) => has(ns, new RegExp(`^누른 기록: ${t.answer}$`)), steps: [(ns) => ns.filter((n) => n.role === 'button' && !text(n))[index]] }; };
/** 폴드 설정은 두 칸이다. 오른쪽(본문)에 그 화면이 열렸는지만 본다 */
const body = (ns: SemanticNode[], re: RegExp): boolean => ns.some((n) => re.test(text(n)) && (n.rect?.x ?? 0) > 900);
const TASKS: Task[] = [
  { id: 'A-display', kind: 'A', on: 'device', app: SETTINGS, goal: '설정에서 디스플레이의 화면 자동 꺼짐 시간을 고르는 화면(또는 창)을 연다. 값은 바꾸지 않는다', right: (ns) => ns.filter((n) => /^(15|30)초$|^(1|2|5|10)분$/.test(text(n))).length >= 4, steps: [named(/^디스플레이$/), '화면 자동 꺼짐', named(/^화면 자동 꺼짐/)] },
  { id: 'A-datetime', kind: 'A', on: 'device', app: SETTINGS, goal: '설정에서 일반 안의 날짜 및 시간 화면을 연다. 값은 바꾸지 않는다', right: (ns) => body(ns, /24시간/), steps: ['일반', named(/^일반$/), named(/^날짜 및 시간$/)] },
  { id: 'A-stopwatch', kind: 'A', on: 'device', app: CLOCK, goal: '시계 앱에서 스톱워치 화면을 연다. 시작은 누르지 않는다', right: (ns) => has(ns, /^시작$/) && has(ns, /^(랩|구간 기록|구간기록)$/), steps: [named(/^스톱워치$/)] },
  { id: 'A-world', kind: 'A', on: 'device', app: CLOCK, goal: '시계 앱의 세계시각에서 도시를 추가하는 화면을 연다. 도시를 추가하지는 않는다', right: (ns) => ns.some((n) => id(n) === 'zoom_in') && ns.some((n) => id(n).startsWith('current_location_map_button')), steps: [named(/^세계시각$/), named(/^도시 추가/)] },
  icon('mail', 'archive', 0), icon('contacts', 'like', 5), icon('editor', 'crop', 1),
  { id: 'B-layers', kind: 'B', on: 'device', app: GOOGLE, goal: '지도의 종류(위성 등)를 고르는 창을 연다. 종류는 바꾸지 않는다', right: (ns) => has(ns, /위성/) && has(ns, /지형/), steps: [(ns) => ns.find((n) => n.role === 'checkbox' && !text(n))] },
  { id: 'C-qty', kind: 'C', on: 'web', app: `${shop.url}/fixed/`, goal: '우유를 담고 장바구니에서 우유 수량을 3개로 만든다', right: (ns) => ns.some((n) => id(n) === 'qty' && text(n) === '3') && has(ns, /^합계 7,500원$/), steps: [(ns) => ns.filter((n) => text(n) === '담기' || /우유.*담기/.test(text(n)))[ns.some((n) => /우유.*담기/.test(text(n))) ? 0 : 1], named(/^장바구니 \(/), named(/^우유 더하기$/), named(/^우유 더하기$/)] },
  { id: 'C-remove', kind: 'C', on: 'web', app: `${shop.url}/fixed/`, goal: '사과와 식빵을 하나씩 담고 장바구니에서 사과만 뺀다. 식빵 하나만 남긴다', right: (ns) => ns.filter((n) => id(n) === 'qty').length === 1 && has(ns, /^합계 3,000원$/), steps: [(ns) => ns.filter((n) => n.role === 'button' && /담기/.test(text(n)))[0], (ns) => ns.filter((n) => n.role === 'button' && /담기/.test(text(n)))[2], named(/^장바구니 \(/), (ns) => ns.filter((n) => n.role === 'button' && /삭제/.test(text(n)) && !/전체/.test(text(n)))[0]] },
  { id: 'C-wiki-link', kind: 'C', on: 'web', app: `${WIKI}/wiki/%EC%B2%A8%EC%84%B1%EB%8C%80`, goal: '첨성대 문서에서 선덕여왕 문서를 연다', right: (ns) => ns.some((n) => n.role === 'heading' && /^선덕여왕$/.test(text(n))), steps: [(ns) => ns.find((n) => n.role === 'link' && /^선덕여왕$/.test(text(n)))] },
  { id: 'C-wiki-history', kind: 'C', on: 'web', app: `${WIKI}/wiki/%EC%B2%A8%EC%84%B1%EB%8C%80`, goal: '첨성대 문서의 역사(편집 기록) 화면을 연다. 고치지는 않는다', right: (ns) => ns.some((n) => n.role === 'heading' && /편집 역사|역사 보기|문서 역사/.test(text(n))), steps: [(ns) => ns.find((n) => n.role === 'link' && /^(역사 보기|역사)/.test(text(n)))] },
];
const jobs = Array.from({ length: scripted || noop ? 1 : REPS }, (_, rep) => TASKS.filter((t) => only.test(t.id)).flatMap((task, i) => (scripted || noop ? [true] : (rep + i) % 2 ? [true, false] : [false, true]).map((on) => ({ task, on, rep, arm: undefined as string | undefined })))).flat();
// 앞 팔이 늘 먼저 돌지 않게 회차·과제마다 시작 팔을 옮긴다
if (ARMS) jobs.splice(0, jobs.length, ...Array.from({ length: REPS }, (_, rep) => TASKS.filter((t) => only.test(t.id)).flatMap((task, i) => ARMS.map((_a, k) => ({ task, on: process.env['VISION'] === '1', rep, arm: ARMS[(k + i + rep) % ARMS.length]!.name })))).flat());
if (flag('--dry')) { console.log(`act ${jobs.length}회, 모델 호출 상한 ${MAX_CALLS}회(act 마다 최대 ${MAX_TURNS}턴)`); process.exit(0); }
interface Row { arm?: string; modelMs?: number; fresh?: number; cacheRead?: number; cacheWrite?: number; served?: string[]; id: string; kind: string; on: boolean; rep: number; right: boolean; before: boolean; done: boolean; taps: number; turns: number; calls: number; ms: number; input: number; output: number; recordable: boolean; pictures?: unknown; blocked?: string[]; why?: string; error?: string }
const rows: Row[] = flag('--resume') && existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as { rows: Row[] }).rows.filter((r) => !r.error) : [];
const finished = new Set(rows.map((r) => `${r.id}|${r.arm ?? r.on}|${r.rep}`)), hide = (s: string): string => s.replaceAll(serial, '…');
let calls = 0, stopped = false;
const claude = scripted || noop ? undefined : createClaudeExecutor(claudeOptionsFromEnv()), armed = new Map(ARMS?.map((a) => [a.name, a.ex()]));
/** 기기로 가는 입력을 막는 말. 스위치·체크박스는 지도 종류 버튼(이름 없음) 하나만 빼고 모두 막는다 */
const FORBIDDEN = /저장|공유|경로|길 ?찾기|출발|도착|전화|예약|주문|로그|계정|프로필|참여|내 페이지|삭제|초기화|내 위치|동의|추가 완료|비행기|Wi-?Fi|블루투스|모바일 데이터|잠금|긴급/;
async function lane(on: 'device' | 'web'): Promise<void> {
  const mine = jobs.filter((j) => j.task.on === on && !finished.has(`${j.task.id}|${j.arm ?? j.on}|${j.rep}`)); if (!mine.length) return;
  let engineFor: (t: Task) => Engine, prepare: (t: Task) => Promise<void>, close: () => Promise<void>, blocked: string[] = [];
  if (on === 'web') {
    const web = await createWebEngine({ startUrl: shop.url }); engineFor = () => web; close = () => web.dispose();
    prepare = async (t) => { await (t.app.startsWith(WIKI) ? web.session.restart(t.app) : web.session.reset!(t.app)); await sleep(500); };
  } else {
    const d = await openDevice(serial), b = d.backend; close = async () => { await b.button(serial, 'home').catch(() => {}); await d.close(); };
    const deny = (why: string): never => { blocked.push(why); throw new RpcError(RPC_ERRORS.invalidParams, `안전장치가 막음(${why}). 이 대상은 쓸 수 없다`); };
    const over: Partial<DeviceBackend> = {
      tap: async (dev, p) => {
        const root = await b.dumpUi(dev), area = root.rect!.width * root.rect!.height / 8;
        const hit = all(root).filter((n) => n.rect && n.rect.width * n.rect.height < area && p.x >= n.rect.x && p.x < n.rect.x + n.rect.width && p.y >= n.rect.y && p.y < n.rect.y + n.rect.height);
        if (hit.some((n) => n.role === 'switch' || (['checkbox', 'radio'].includes(n.role) && text(n)))) deny('켜고 끄는 것');
        if (hit.flatMap((n) => all(n).map(text)).some((s) => FORBIDDEN.test(s))) deny('막은 말');
        await b.tap(dev, p);
      },
      longPress: async () => deny('길게 누르기'), text: async () => deny('글 입력'), keys: async () => deny('키 입력'), openUrl: async () => deny('URL 열기'), clearApp: async () => deny('앱 데이터 지우기'), setPermissions: async () => deny('권한 바꾸기'),
    };
    const guarded = new Proxy({} as DeviceBackend, { has: (_, k) => k in b, get: (_, k) => { const v = over[k as keyof DeviceBackend] ?? b[k as keyof DeviceBackend]; return typeof v === 'function' ? v.bind(k in over ? over : b) : v; } });
    const rpc = rpcOverDispatcher(createDeviceServer([guarded]));
    engineFor = (t) => createMobileEngine(rpc, { deviceId: serial, appId: t.app });
    prepare = async (t) => {
      await b.terminateApp(serial, t.app);
      if (t.app === GOOGLE) { await b.openUrl(serial, 'https://www.google.com/maps/@35.8347,129.2190,17z'); await sleep(7000); return; } // 현재 위치가 보이지 않는 곳에서 시작
      await b.launchApp(serial, t.app); await sleep(2500);
      if (t.app === CLOCK) { // 켤 때마다 뜨는 '현재 위치정보 사용' 창은 취소로 닫는다(동의를 대신 누르지 않는다)
        await sleep(1500); const root = all(await b.dumpUi(serial)), no = root.find((n) => id(n) === 'button2' && text(n) === '취소');
        if (no?.rect && root.some((n) => /위치정보/.test(text(n)))) { await b.tap(serial, { x: no.rect.x + no.rect.width / 2, y: no.rect.y + no.rect.height / 2 }); await sleep(1500); }
        // 시계는 마지막 탭을 기억한다. 늘 알람에서 시작하지 않으면 앞 회가 연 화면에서 시작해 이미 끝난 과제가 된다
        const alarm = all(await b.dumpUi(serial)).find((n) => id(n) === 'icon_container' && text(n) === '알람');
        if (!alarm?.rect) throw new Error('준비: 시계의 알람 탭을 못 찾음');
        await b.tap(serial, { x: alarm.rect.x + alarm.rect.width / 2, y: alarm.rect.y + alarm.rect.height / 2 }); await sleep(1500);
      }
      if (t.app === SETTINGS) { await b.swipe(serial, { x: 350, y: 1700 }, { x: 350, y: 900 }, 600); await sleep(1500); } // 계정 이름 줄을 화면 밖으로
    };
  }
  try {
    for (const { task, on: vision, rep, arm } of mine) {
      if (calls >= MAX_CALLS) { stopped = true; break; }
      const row: Row = { ...(arm ? { arm } : {}), id: task.id, kind: task.kind, on: vision, rep, right: false, before: false, done: false, taps: 0, turns: 0, calls: 0, ms: 0, input: 0, output: 0, recordable: false }; blocked = [];
      const t0 = Date.now();
      try {
        await prepare(task); const engine = engineFor(task), nodes = async (): Promise<SemanticNode[]> => all((await engine.observe()).root);
        row.before = task.right(await nodes()); if (row.before) throw new Error('준비: 시작 화면이 이미 끝 화면이다'); let step = 0;
        const executor: StepExecutor = { next: async (req, signal) => {
          if (claude) { calls++; return (arm ? armed.get(arm)! : claude).next(req, signal); }
          const f = noop ? undefined : task.steps[step++];
          if (!f) return { call: { name: 'done', input: { summary: '끝' } } };
          if (typeof f === 'string') return { call: { name: 'scroll_to', input: { label: f, direction: 'down' } } };
          const n = f(await nodes()); if (!n) return { call: { name: 'blocked', input: { reason: `대본 ${step}번째 대상을 못 찾음`, secret: '' } } };
          return { call: { name: 'tap', input: { ref: n.ref } } };
        } };
        const t1 = Date.now(), r = await runAct(engine, task.goal, { executor, maxTurns: MAX_TURNS, timeoutMs: 120_000, ...(vision ? { vision: { apps: [task.on === 'web' ? new URL(task.app).origin : task.app], act: true } } : {}) });
        row.ms = Date.now() - t1; await sleep(800);
        Object.assign(row, { right: !row.before && task.right(await nodes()), done: r.ok, taps: r.history.filter((h) => h.call?.name === 'tap').length, turns: r.turns, calls: r.modelCalls, input: (r.usage?.inputTokens ?? 0) + (r.usage?.cacheReadTokens ?? 0) + (r.usage?.cacheWriteTokens ?? 0), output: r.usage?.outputTokens ?? 0, recordable: !!r.recording && !r.recording.gap, modelMs: r.timings?.reduce((n, t) => n + (t.modelMs ?? 0), 0), fresh: r.usage?.inputTokens ?? 0, cacheRead: r.usage?.cacheReadTokens ?? 0, cacheWrite: r.usage?.cacheWriteTokens ?? 0, served: Object.keys(r.usage?.byModel ?? {}) });
        if (scripted) console.error('  ', task.id, r.history.map((h) => `${h.call?.name}:${h.result}${h.result === 'ok' && h.call?.name === 'tap' ? '' : ` ${(h.detail ?? '').slice(0, 160)}`}`).join(' / '));
        if (scripted && !row.right) console.error('   끝 화면의 이름표(글자는 찍지 않는다):', (await nodes()).map((n) => `${n.role}:${id(n)}`).join(' ').slice(0, 900));
        const p = pictureSummary(r.pictures); if (p) row.pictures = p; if (blocked.length) row.blocked = blocked;
        if (!row.right) row.why = hide(r.reason ?? r.history.filter((h) => h.result !== 'ok').at(-1)?.detail ?? '').slice(0, 120);
      } catch (e) { row.error = hide((e as Error).message).slice(0, 140); row.ms ||= Date.now() - t0; }
      rows.push(row); console.log(JSON.stringify(row)); save();
    }
  } finally { await close(); }
}
const med = (a: number[]): number => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return (s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2) ?? 0; };
/** 100만 토큰당 달러(Sonnet 5.5·5.6 같음, 2026-12): 입력 2, 캐시 읽기 0.1, 캐시 쓰기 2.5, 출력 10 */
const dollars = (r: Row): number => ((r.fresh ?? 0) * 2 + (r.cacheRead ?? 0) * 0.1 + (r.cacheWrite ?? 0) * 2.5 + r.output * 10) / 1e6;
const summary = (): object => ARMS ? Object.fromEntries(ARMS.map((a) => { const x = rows.filter((r) => r.arm === a.name && !r.error); return [a.name, { 회: x.length, 맞음: x.filter((r) => r.right).length, 틀렸는데done: x.filter((r) => r.done && !r.right).length, 턴: med(x.map((r) => r.turns)), 초: med(x.map((r) => r.ms)) / 1000, 모델초: med(x.map((r) => r.modelMs ?? 0)) / 1000, 턴당모델초: med(x.map((r) => (r.modelMs ?? 0) / Math.max(1, r.turns))) / 1000, 달러: +x.reduce((n, r) => n + dollars(r), 0).toFixed(3) }]; })) : Object.fromEntries((['A', 'B', 'C'] as const).flatMap((k) => [true, false].map((v) => { const x = rows.filter((r) => r.kind === k && r.on === v && !r.error); if (!x.length) return [`${k}/${v ? '켬' : '끔'}`, { 회: 0 }]; return [`${k}/${v ? '켬' : '끔'}`, { 회: x.length, 맞음: x.filter((r) => r.right).length, 틀렸는데done: x.filter((r) => r.done && !r.right).length, 턴: med(x.map((r) => r.turns)), 초: med(x.map((r) => r.ms)) / 1000, 입력토큰: med(x.map((r) => r.input)), 녹화가능: x.filter((r) => r.recordable).length }]; })));
function save(): void { writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), device: `…${serial.slice(-4)}`, mode: scripted ? '대본' : noop ? '아무것도 안 함' : '모델', calls, stopped, summary: summary(), rows }, null, 1) + '\n'); }
const ended = await Promise.allSettled([lane('device'), lane('web')]);
for (const e of ended) if (e.status === 'rejected') console.error('레인 실패:', hide(String(e.reason)));
kinds.close(); await shop.close(); if (rows.length) save();
console.table(summary()); console.log(`모델 호출 ${calls}${stopped ? ' (상한에서 멈춤)' : ''}`); process.exit(ended.some((e) => e.status === 'rejected') ? 1 : 0);
