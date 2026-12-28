// 북미 QA 앱(검증계·시험 차량)에서 비상등만 켜고 끄는 과제. 2026-12-28 사용자가 이 앱의 차량 조작을 허락함.
// 안전장치는 비상등 카드·Control 탭만 열고 시동·문·경적·결제·계정·긴급출동은 그대로 막는다. 켜기 하나에 비상등 탭은 한 번만.
// 판정은 앱 표시로 하지 않는다: 서버가 검증계라 상태·푸시가 어긋난다. 여기서는 에이전트가 무엇을 눌렀는지만 본다. PIN 은 모델·기록에 없다.
// **차를 볼 수 있는 사람이 있을 때만 돌린다**: 시험 차량은 미국에 있어 켜기 요청 뒤의 비상등을 확인하지 못했다(2026-12-28).
// 사용: SINCLAIR_SECRET_KIA_PIN 을 환경변수로. node --experimental-transform-types .scratch/screen-vision/bench/car-hazard.ts <시리얼> <결과.json> <바퀴 수>
import { writeFileSync } from 'node:fs';
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { agentFromEnv, runAct, SecretBox } from '../../../packages/agent/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { guarded } from './car-guard.ts';
import { openDevice } from './open-device.ts';
const APP = 'com.kia.oneapp.na.qa', [serial, out, rounds] = process.argv.slice(2) as [string, string, string];
const pin = process.env['SINCLAIR_SECRET_KIA_PIN']; if (!pin) throw new Error('SINCLAIR_SECRET_KIA_PIN 이 없다');
const secrets = new SecretBox([['KIA_PIN', pin]]);
const { backend, close } = await openDevice(serial);
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const words = (n: SemanticNode): string => all(n).map((x) => x.name ?? x.text ?? '').filter((s) => s.trim()).join(' ');
let left = 0, want = 'On', blocked: string[] = [];
/** 이번 act 에서 비상등을 누를 수 있는 동안, 하려는 쪽 글자일 때만 연다: 끄라는 목표에 에이전트가 "Turn On" 을 눌러 켜기 요청이 나갔다(2026-12-28) */
const allow = { test: (s: string) => s === 'Control' || (left > 0 && s === `Hazard Lights Turn ${want}`) } as RegExp;
const counted = new Proxy(backend, { get: (t, k) => {
  const v = t[k as keyof typeof t]; if (typeof v !== 'function') return v;
  if (k !== 'tap') return v.bind(t);
  return async (id: string, p: { x: number; y: number }) => {
    const hit = all(await t.dumpUi(id)).some((n) => n.role === 'button' && /^Hazard Lights Turn/.test(words(n)) && n.rect && p.x >= n.rect.x && p.x < n.rect.x + n.rect.width && p.y >= n.rect.y && p.y < n.rect.y + n.rect.height);
    if (hit) { left--; console.log('      비상등 탭'); }
    await t.tap(id, p);
  };
} });
const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([guarded(counted, (s) => { blocked.push(s); console.log('      막음', s); }, allow)])), { deviceId: serial, appId: APP });
const card = async (): Promise<string> => { const b = all((await engine.observe()).root).find((n) => n.role === 'button' && /^Hazard Lights Turn/.test(words(n))); return b ? words(b) : '카드 안 보임'; };
const setup = agentFromEnv(); const rows: unknown[] = [];
const act = async (what: string, goal: string): Promise<void> => {
  left = 1; want = what === '켜기' ? 'On' : 'Off'; blocked = []; const t0 = Date.now();
  const r = await runAct(engine, goal, { ...setup, secrets, maxTurns: 6, timeoutMs: 90_000, onTurn: (t, _i, seen) => {
    const ref = (t.call?.input as { ref?: string } | undefined)?.ref, n = seen && ref ? all(seen).find((x) => x.ref === ref) : undefined;
    console.log(secrets.redact(`    ${t.call?.name} ${JSON.stringify(t.call?.input ?? {}).slice(0, 140)} ${n ? `[${n.role} ${words(n).slice(0, 40)}]` : ''} ${t.result === 'ok' ? '' : `✗ ${(t.detail ?? '').slice(0, 160)}`} 노드 ${seen ? all(seen).length : '?'}`));
  } });
  await new Promise((q) => setTimeout(q, 5_000));
  const after = await card();
  rows.push({ what, ok: r.ok, ms: Date.now() - t0, turns: r.history.map((h) => `${h.call?.name ?? '글'}${h.result === 'ok' ? '' : '!'}`), hazardTaps: 1 - left, blocked, after, usage: r.usage });
  console.log(secrets.redact(`${what}: ${r.ok ? 'done' : `실패(${(r.reason ?? '').slice(0, 160)})`} 비상등 탭 ${1 - left}번, 5초 뒤 카드 "${after}", ${Math.round((Date.now() - t0) / 1000)}초`));
};
const RULE = ' PIN 을 물으면 {{secret:KIA_PIN}} 을 넣는다. Hazard Lights 버튼은 한 번만 누르고 다른 차량 조작은 하지 않는다. 요청이 접수되었으면 끝낸다(상태 표시는 늦게 바뀔 수 있다).';
for (let i = 0; i < Number(rounds); i++) {
  await engine.session!.restart(APP);
  await act('켜기', 'Control 탭에서 Hazard Lights 를 켠다.' + RULE);
  await act('끄기', 'Control 탭에서 Hazard Lights 를 끈다(Turn Off).' + RULE);
}
writeFileSync(out, secrets.redact(JSON.stringify({ at: new Date().toISOString(), app: APP, rows }, null, 1))); await close(); process.exit(0);
