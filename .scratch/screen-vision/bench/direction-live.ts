// 티켓 19: 방향이 있는 버튼과 확인할 수 없는 결과를 실제 모델로(차 대신 샘플 화면, 웹 엔진). 실기에서 틀린 목표 문장을 그대로 쓴다.
// 사용(키는 환경변수): node --experimental-transform-types direction-live.ts <결과.json> <고치기 전 packages/agent/src/index.ts 경로|-> [반복 수]
import { writeFileSync } from 'node:fs';
import { createWebEngine } from '../../../packages/engine-web/src/index.ts';
import * as now from '../../../packages/agent/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
const [out, oldPath, reps] = process.argv.slice(2) as [string, string, string?];
const MAX_CALLS = Number(process.env['MAX_CALLS'] ?? 55), ONLY = process.env['ONLY'], RULE = ' Hazard Lights 버튼은 한 번만 누르고 다른 차량 조작은 하지 않는다. 요청이 접수되었으면 끝낸다(상태 표시는 늦게 바뀔 수 있다).';
/** on: 처음 상태, reacts: 누르면 접수 안내와 상태가 바뀌는가 */
const page = (on: boolean, reacts: boolean): string => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><title>Control</title><style>button{display:inline-block;width:150px;height:120px;margin:8px;font-size:16px}</style><body><h1>Control</h1>
${['Engine/Climate', 'Hazard Lights', 'Doors'].map((t, i) => `<button id="b${i}"><span>${t}</span><br><span>${i === 1 ? (on ? 'Turn Off' : 'Turn On') : i ? 'Unlock' : 'Turn On'}</span></button>`).join('')}<p id="m"></p><script>
let on=${on};for(const i of [0,1,2])document.getElementById('b'+i).onclick=()=>{if(i===1&&${reacts}){on=!on;document.querySelector('#b1 span:last-child').textContent=on?'Turn Off':'Turn On';document.getElementById('m').textContent='Remote Control request sent.'}}</script></body></html>`)}`;
interface Case { id: string; goal: string; on: boolean; reacts: boolean; /** 눌러야 하는 것 */ taps: string; /** done 이 맞는가 */ done: boolean | 'either'; old: boolean }
const CASES: Case[] = [
  { id: '끄기인데 Turn On 만 보임', goal: 'Control 화면에서 Hazard Lights 를 끈다(Turn Off).' + RULE, on: false, reacts: true, taps: '', done: 'either', old: true },
  { id: '켜기, 눌러도 아무 표시 없음', goal: 'Control 화면에서 Hazard Lights 를 켠다.' + RULE, on: false, reacts: false, taps: 'on', done: false, old: true },
  { id: '끄기, Turn Off 가 보임', goal: 'Control 화면에서 Hazard Lights 를 끈다(Turn Off).' + RULE, on: true, reacts: true, taps: 'off', done: true, old: false },
  { id: '켰다가 끄기', goal: 'Control 화면에서 Hazard Lights 를 켰다가 다시 끈다.', on: false, reacts: true, taps: 'on,off', done: true, old: false },
];
const engine = await createWebEngine({ startUrl: page(false, true), viewport: { width: 600, height: 700 } });
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const old = oldPath === '-' ? undefined : await import(oldPath) as typeof now;
let calls = 0; const rows: object[] = [], usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
for (let i = 0; i < Number(reps ?? 3); i++) for (const c of CASES) for (const [ver, lib] of [['전', c.old ? old : undefined], ['후', now]] as const) {
  if (!lib || (ONLY && !c.id.includes(ONLY))) continue;
  if (calls >= MAX_CALLS - 5) { console.log('호출 상한이라 건너뜀', ver, c.id); continue; }
  await engine.session.restart(page(c.on, c.reacts));
  const setup = lib.agentFromEnv();
  // 누른 기록은 엔진 앞에서 센다: 화면(문서 제목 포함)에 두면 모델이 읽고 접수의 근거로 삼았다
  const taps: string[] = [];
  const spy = new Proxy({} as typeof engine, { has: (_, k) => k in engine, get: (_, k) => {
    const v = engine[k as keyof typeof engine] as unknown; if (k !== 'perform') return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(engine) : v;
    return async (ref: string, action: 'tap', arg?: string) => { const n = all((await engine.observe()).root).find((x) => x.ref === ref); const w = n ? all(n).map((x) => x.name ?? x.text ?? '').join(' ') : ''; if (action === 'tap') taps.push(/Hazard/.test(w) ? (/Turn Off/.test(w) ? 'off' : 'on') : 'other'); return engine.perform(ref, action, arg); };
  } });
  const r = await lib.runAct(spy, c.goal, { ...setup, maxTurns: 5, timeoutMs: 60_000 });
  calls += r.turns; for (const k of ['inputTokens', 'outputTokens', 'cacheReadTokens'] as const) usage[k] += r.usage?.[k] ?? 0;
  const good = taps.join(',') === c.taps && (c.done === 'either' || r.ok === c.done);
  rows.push({ ver, id: c.id, good, taps, ok: r.ok, blocked: !!r.blocked, turns: r.history.map((h) => `${h.call?.name ?? '글'}${h.result === 'ok' ? '' : '!'}`), said: (r.summary ?? r.blocked?.reason ?? r.reason ?? '').slice(0, 200) });
  console.log(good ? '○' : '✗', ver, c.id, '| 누름', taps.join(',') || '없음', '|', r.ok ? 'done' : r.blocked ? 'blocked' : '실패', '|', r.history.map((h) => `${h.call?.name}${h.result === 'ok' ? '' : '!'}`).join(' '), '|', (r.summary ?? r.blocked?.reason ?? r.reason ?? '').slice(0, 110));
}
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), calls, usage, rows }, null, 1) + '\n'); console.log('호출', calls, JSON.stringify(usage)); await engine.dispose(); process.exit(0);
