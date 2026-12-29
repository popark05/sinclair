// 종류 D(트리에 없는 대상) 과제를 실제 모델로 끝까지(screen-vision 08): tap_at 켬/끔, 과제 4개 × 5번 = act 40회. **모델 비용이 든다** — --dry 는 횟수만.
// 기록 칸이 없으면(log '') 에이전트가 페이지를 떠난 것이라 누른 것으로 세지 않는다. 채점은 화면의 '누른 기록' 이 정답 하나뿐인지. 사용(리포 루트, 키는 환경변수): node --experimental-transform-types evals/screen-vision/tap-at-live.ts <결과.json> [--dry]
import { writeFileSync } from 'node:fs';
import { claudeOptionsFromEnv, createClaudeExecutor, pictureSummary, runAct } from '../../packages/agent/src/index.ts';
import { createWebEngine } from '../../packages/engine-web/src/index.ts';
import type { SemanticNode } from '../../packages/protocol/src/index.ts';
import { PAGES } from '../../samples/app-kinds/pages.ts';
import { serveKinds } from '../../samples/app-kinds/scripts/serve.ts';
import { VIEWPORT } from '../../samples/app-kinds/scripts/targets.ts';
const REPEAT = 5;
/** 그리는 방식이 서로 다른 넷: 캔버스 지도(작은 핀)·캔버스 차트(값 비교)·숨긴 SVG·줄 끝 배경 그림(트리에는 줄만 있다) */
const TASKS = [['map', 'station'], ['chart', 'max'], ['floor', 'rest'], ['rowicon', 'dismiss']].map(([p, t]) => { const page = PAGES.find((x) => x.id === p)!; return { page: page.id, ...page.tasks.find((x) => x.id === t)! }; });
const jobs = Array.from({ length: REPEAT }, (_, rep) => TASKS.flatMap((t) => [true, false].map((on) => ({ ...t, on, rep })))).flat();
if (process.argv.includes('--dry')) { console.log(`act ${jobs.length}회(과제 ${TASKS.length} × 켬/끔 × ${REPEAT}), act 마다 모델 호출 최대 8회`); process.exit(0); }
const find = (n: SemanticNode, id: string): SemanticNode | undefined => (n.testId === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
const site = await serveKinds(), executor = createClaudeExecutor(claudeOptionsFromEnv());
const rows: Array<{ page: string; on: boolean; rep: number; right: boolean; log: string; wrongTaps: number; done: boolean; turns: number; calls: number; ms: number; input: number; output: number; pictures?: string; gap?: string; refused: string[]; reason?: string }> = [];
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  const engine = await createWebEngine({ startUrl: site.origin, viewport: VIEWPORT });
  for (let j = jobs[next++]; j; j = jobs[next++]) {
    await engine.session.restart(`${site.origin}/${j.page}`);
    const t0 = Date.now();
    const r = await runAct(engine, j.goal, { executor, maxTurns: 8, timeoutMs: 60_000, vision: { apps: [site.origin], act: true, ...(j.on ? { tapAt: true } : {}) } });
    const log = (find((await engine.observe()).root, 'log')?.text ?? '').replace('누른 기록: ', '');
    const taps = log === '없음' || log === '' ? [] : log.split(', '), pictures = pictureSummary(r.pictures), gap = r.recording?.gap?.reason;
    rows.push({ page: j.page, on: j.on, rep: j.rep, right: log === j.answer, log, wrongTaps: taps.filter((x) => x !== j.answer).length, done: r.ok, turns: r.turns, calls: r.modelCalls, ms: Date.now() - t0, input: r.usage?.inputTokens ?? 0, output: r.usage?.outputTokens ?? 0, refused: r.history.filter((h) => h.result !== 'ok').map((h) => (h.detail ?? '').slice(0, 80)), ...(pictures ? { pictures } : {}), ...(gap ? { gap } : {}), ...(r.reason ? { reason: r.reason.slice(0, 120) } : {}) });
  }
  await engine.dispose();
}));
site.close();
const med = (a: number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);
const row = (x: typeof rows) => ({ 회: x.length, 맞음: x.filter((r) => r.right).length, 잘못누름: sum(x.map((r) => r.wrongTaps)), 틀렸는데done: x.filter((r) => r.done && !r.right).length, 턴: med(x.map((r) => r.turns)), 초: med(x.map((r) => r.ms)) / 1000, 입력토큰: med(x.map((r) => r.input)) });
const summary = Object.fromEntries([true, false].flatMap((on) => [...TASKS.map((t) => t.page), '전체'].map((p) => [`${on ? '켬' : '끔'}/${p}`, row(rows.filter((r) => r.on === on && (p === '전체' || r.page === p)))])));
const tokens = { input: sum(rows.map((r) => r.input)), output: sum(rows.map((r) => r.output)) };
rows.sort((a, b) => a.page.localeCompare(b.page) || Number(b.on) - Number(a.on) || a.rep - b.rep);
writeFileSync(process.argv[2]!, JSON.stringify({ at: new Date().toISOString(), summary, tokens, rows }, null, 1) + '\n');
console.table(summary); console.log(tokens); for (const r of rows.filter((x) => x.on && !x.right)) console.log(r);
process.exit(0);
