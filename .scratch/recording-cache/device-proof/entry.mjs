// 저장소 항목 요약(typed 글자는 gap 검사에 필요한 만큼만): node entry.mjs <port> <testId> <app> <instruction>
import { createHash } from 'node:crypto';
// 러너의 cacheKey 와 같은 식(packages/runner/src/recording-cache.ts) — 러너를 import 하면 protocol 의 TS 문법을 Node 가 못 벗겨 직접 계산한다
const POLICY = process.env.CACHE_POLICY ?? 'exact/8';
const cacheKey = (f) => createHash('sha256').update(JSON.stringify(['rc-1', POLICY, f.testId, f.engine, f.app, f.instruction.replace(/\r\n?/g, '\n').normalize('NFC').trim(), f.callIndex])).digest('hex');
const [port, testId, app, instruction] = process.argv.slice(2);
const key = cacheKey({ testId, engine: 'mobile', app, instruction, callIndex: 0 });
const res = await fetch(`http://127.0.0.1:${port}/cache/${key}`);
if (!res.ok) { console.log(`ENTRY ${testId}: 없음(HTTP ${res.status}) key=${key.slice(0, 12)}`); process.exit(0); }
const e = await res.json();
console.log(`ENTRY ${testId}: key=${key.slice(0, 12)} actions=${e.actions.length} [${e.actions.map((a) => a.summary).join(' | ')}] anchors=${e.end.anchors.length} gone=${(e.end.gone ?? []).length} gap=${JSON.stringify(e.gap ?? null)}`);
console.log('  anchors:', JSON.stringify(e.end.anchors.map((t) => t.label)));
console.log('  gone   :', JSON.stringify((e.end.gone ?? []).map((t) => t.label)));
console.log('  typed  :', JSON.stringify(e.actions.filter((a) => a.tool === 'type').map((a) => a.text)));
