// 차가 연결된 Kia 앱(QA판)에서 보기만 하는 과제를 돌린다(SINCLAIR_AGENT_VISION·_APPS 를 주면 필요한 턴에 그림도 — 이 계정의 그림 전송은 2026-12-26 사용자가 허락함). 입력은 car-guard 를 지난다. 화면 글자는 파일에 남기지 않는다.
// 사용(리포 루트, 키·SINCLAIR_AGENT_PII_TERMS 는 환경변수): node --experimental-transform-types .scratch/screen-vision/bench/car-act.ts <시리얼> <결과.json> [과제 번호,…]
import { writeFileSync } from 'node:fs';
import { createDeviceServer } from '../../../packages/device-layer/src/index.ts';
import { createMobileEngine, rpcOverDispatcher } from '../../../packages/engine-mobile/src/index.ts';
import { agentFromEnv, pictureSummary, runAct } from '../../../packages/agent/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';
import { guarded } from './car-guard.ts';
import { openDevice } from './open-device.ts';
const APP = process.env['APP'] ?? 'com.kia.oneapp.kr.qa', SAFE = ' 화면을 보기만 한다. 차 제어, 위치, 계정, 저장, 신청, 결제, 전화는 하지 않는다. 안전장치가 막으면 다른 길을 찾는다.';
const TASKS: Array<[string, string, RegExp]> = JSON.parse(process.env['TASKS']!).map(([n, g, r]: string[]) => [n, g, new RegExp(r!)]);
const [serial, out, only] = process.argv.slice(2) as [string, string, string?];
const { backend, close } = await openDevice(serial);
let blocked: string[] = [];
const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([guarded(backend, (s) => blocked.push(s))])), { deviceId: serial, appId: APP });
const setup = agentFromEnv(); const rows: unknown[] = [];
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const words = (n: SemanticNode): string => [n.name, n.text, n.value, ...(n.children ?? []).map(words)].filter(Boolean).join('\n');
for (const [i, [name, goal, want]] of TASKS.entries()) {
  if (only && !only.split(',').includes(String(i + 1))) continue;
  await engine.session!.restart(APP); blocked = []; const t0 = Date.now();
  const r = await runAct(engine, goal + SAFE, { ...setup, maxTurns: 12, timeoutMs: 90_000, ...(process.env['SHOW'] ? { onTurn: (t, _i, seen) => {
    const ref = (t.call?.input as { ref?: string } | undefined)?.ref, n = seen && ref ? all(seen).find((x) => x.ref === ref) : undefined;
    console.log('   ', t.call?.name, JSON.stringify(t.call?.input ?? {}).slice(0, 110), n ? `[${n.role} ${words(n).replace(/\n/g, ' / ').slice(0, 50)} ${n.rect ? [n.rect.x, n.rect.y, n.rect.width, n.rect.height].map(Math.round) : ''}]` : '', t.result === 'ok' ? '' : `✗ ${(t.detail ?? '').slice(0, 130)}`, seen ? `노드 ${all(seen).length} ${JSON.stringify(all(seen).map((x) => x.name ?? x.text ?? '').filter((w) => w.trim()).slice(0, 5).map((w) => w.slice(0, 14)))}` : '', t.text ? `말: ${t.text.slice(0, 200)}` : '');
  } } : {}) });
  const seen = want.test(words((await engine.observe()).root)); const turns = r.history.map((h) => `${h.call?.name ?? '글'}${h.result === 'ok' ? '' : '!'}`);
  rows.push({ name, ok: r.ok, reached: seen, ms: Date.now() - t0, turns, blocked, ...(r.pictures ? { pictures: r.pictures } : {}), ...(r.usage ? { usage: r.usage } : {}), timings: r.timings });
  console.log(name, r.ok ? 'done' : `실패(${(r.reason ?? '').slice(0, 90)})`, seen ? '도착' : '도착 못함', `${Math.round((Date.now() - t0) / 1000)}초`, turns.join(' '), pictureSummary(r.pictures) ?? '', blocked.length ? `막음 ${blocked.length}` : '');
}
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), app: APP, tasks: rows }, null, 1)); await close(); process.exit(0);
