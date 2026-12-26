// 실제 모델로 끝까지(screen-vision 06): 이름 없는 아이콘 넷 중 하나를 누르는 과제를 글만 / 필요할 때 그림으로. 화면은 여기서 만든 시험 페이지뿐이다.
// 사용(리포 루트, 키는 환경변수): node --experimental-transform-types .scratch/screen-vision/bench/icons-live.ts <결과.json>
import { writeFileSync } from 'node:fs';
import * as http from 'node:http';
import { createWebEngine } from '../../../packages/engine-web/src/index.ts';
import { createClaudeExecutor, claudeOptionsFromEnv, pictureSummary, runAct } from '../../../packages/agent/src/index.ts';
const ICONS: Record<string, string> = {
  삭제: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>', 찜: '<path d="M12 21C5 15 3 12 3 8.5a4.5 4.5 0 0 1 9-1.5a4.5 4.5 0 0 1 9 1.5C21 12 19 15 12 21z"/>',
  검색: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/>', 공유: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/>',
};
const ORDERS = [['삭제', '검색', '찜', '공유'], ['공유', '찜', '삭제', '검색'], ['검색', '공유', '삭제', '찜']];
const server = http.createServer((q, res) => {
  const order = ORDERS[Number(new URL(q.url!, 'http://x').searchParams.get('o') ?? 0)]!;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<h1>사과 1,200원</h1><button>담기</button><button>뒤로</button><p>${order.map((n) => `<button onclick="s.textContent='${n} 눌림'" style="width:64px;height:64px"><svg aria-hidden="true" width="40" viewBox="0 0 24 24" fill="none" stroke="#222" stroke-width="2">${ICONS[n]}</svg></button>`).join(' ')}</p><p id="s">아직 누르지 않음</p>`);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const executor = createClaudeExecutor(claudeOptionsFromEnv());
const jobs = ORDERS.flatMap((_, o) => ['찜', '삭제', '공유'].flatMap((want) => [false, true].map((picture) => ({ o, want, picture })))); const rows: any[] = []; let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  const engine = await createWebEngine({ startUrl: `${origin}/` });
  for (let j = jobs[next++]; j; j = jobs[next++]) {
    await engine.session.restart(`${origin}/?o=${j.o}`); const t = Date.now();
    const r = await runAct(engine, `${j.want} 아이콘 버튼을 한 번만 누른다`, { executor, maxTurns: 6, timeoutMs: 60_000, ...(j.picture ? { vision: { apps: [origin], act: true } } : {}) });
    const text = JSON.stringify((await engine.observe()).root); const first = r.history.find((h) => h.call?.name === 'tap');
    rows.push({ ...j, right: text.includes(`${j.want} 눌림`), taps: r.history.filter((h) => h.call?.name === 'tap').length, done: r.ok, turns: r.turns, ms: Date.now() - t, pictures: pictureSummary(r.pictures), input: r.usage?.inputTokens, output: r.usage?.outputTokens, reason: r.reason?.slice(0, 150), first: first?.result });
  }
  await engine.dispose();
}));
server.close(); const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const summary = Object.fromEntries([false, true].map((p) => { const x = rows.filter((r) => r.picture === p); return [p ? '필요할 때 그림' : '글만', { 과제: x.length, 끝에맞음: x.filter((r) => r.right).length, 첫탭에맞음: x.filter((r) => r.right && r.taps === 1).length, 턴: med(x.map((r) => r.turns)), 초: med(x.map((r) => r.ms)) / 1000, 입력토큰: med(x.map((r) => r.input)) }]; }));
writeFileSync(process.argv[2]!, JSON.stringify({ at: new Date().toISOString(), summary, rows }, null, 1)); console.log(JSON.stringify(summary, null, 1)); for (const r of rows.filter((x) => x.picture && !x.right)) console.log(r); process.exit(0);
