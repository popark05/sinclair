// 트레이스의 턴 시간을 모은다. 화면 글자는 싣지 않는다. 사용: node summary.mjs <artifacts 폴더> <usage.json>
import fs from 'node:fs';
import path from 'node:path';
const files = fs.readdirSync(process.argv[2], { recursive: true }).filter((f) => String(f).endsWith('trace.json'));
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const PH = ['observeMs', 'modelMs', 'guardMs', 'performMs'];
const runs = files.map((f) => JSON.parse(fs.readFileSync(path.join(process.argv[2], String(f)), 'utf8'))).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map((t) => {
  const act = t.steps.find((s) => s.kind === 'act');
  return { test: t.testId, result: t.result, ...(t.errorCode ? { errorCode: t.errorCode } : {}), actMs: act?.durationMs, turns: (act?.turns ?? []).map((x) => ({ tool: x.tool, result: x.result, ...x.timing })) };
});
const all = runs.flatMap((r) => r.turns), taps = all.filter((t) => t.tool === 'tap' && t.result === 'ok');
const sum = (k) => all.reduce((n, t) => n + (t[k] ?? 0), 0), total = PH.reduce((n, k) => n + sum(k), 0);
const row = (ts) => Object.fromEntries([...PH, 'reads'].map((k) => [k, med(ts.map((t) => t[k] ?? 0))]));
let usage; try { usage = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')); } catch { /* 없음 */ }
console.log(JSON.stringify({ at: new Date().toISOString(), passed: runs.filter((r) => r.result === 'passed').length, of: runs.length, actMsMedian: med(runs.map((r) => r.actMs ?? 0)), share: Object.fromEntries(PH.map((k) => [k, total ? +(sum(k) / total).toFixed(3) : null])), allTurnsMedian: row(all), okTapMedian: { n: taps.length, ...row(taps) }, runs, usage }, null, 1));
