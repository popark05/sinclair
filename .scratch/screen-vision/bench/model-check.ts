// 기본 모델을 바꾸기 전 확인(screen-vision 09): 판정·비밀값·탐색을 두 모델로 나란히. 모두 헤드리스 브라우저의 샘플 화면이라 폰을 쓰지 않는다.
// **모델 비용이 든다** — --script 는 모델 없이 화면 준비만 확인한다. 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/model-check.ts <결과.json> [--script]   환경: MODELS=쉼표로, PARTS=judge,secret,explore
import { writeFileSync } from 'node:fs';
import { createWebEngine, type WebEngine } from '../../../packages/engine-web/src/index.ts';
import { claudeOptionsFromEnv, createClaudeExecutor, judgeAssert, judgeExtract, runAct, runExplore, SecretBox, secretPlaceholder } from '../../../packages/agent/src/index.ts';
import type { SemanticNode, StepUsage } from '../../../packages/protocol/src/index.ts';
import { serveShop } from '../../../samples/web-shop/scripts/serve.ts';
const out = process.argv[2]!, script = process.argv.includes('--script'), PARTS = (process.env['PARTS'] ?? 'judge,secret,explore').split(',');
const MODELS = (process.env['MODELS'] ?? 'claude-sonnet-5-5,claude-sonnet-5-6').split(',');
const execs = new Map(MODELS.map((m) => [m, createClaudeExecutor({ ...claudeOptionsFromEnv(), model: m, effort: 'medium' })]));
const shop = await serveShop(), all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
const words = (n: SemanticNode): string => [n.name, n.text].filter(Boolean).join(' ');
const click = async (e: WebEngine, re: RegExp): Promise<void> => { const n = all((await e.observe()).root).find((x) => x.role === 'button' && re.test(words(x))); if (!n) throw new Error(`준비: 버튼 없음 ${re}`); await e.perform(n.ref, 'tap'); };
const rows: Array<Record<string, unknown> & { part: string; model: string; id: string; good: boolean; ms: number }> = [];
const cost = (u?: StepUsage): object => ({ fresh: u?.inputTokens ?? 0, cacheRead: u?.cacheReadTokens ?? 0, cacheWrite: u?.cacheWriteTokens ?? 0, output: u?.outputTokens ?? 0 });
const add = (r: (typeof rows)[number]): void => { rows.push(r); console.log(r.good ? '○' : '✗', JSON.stringify(r).slice(0, 700)); writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), rows }, null, 1) + '\n'); };

async function judge(): Promise<void> {
  const e = await createWebEngine({ startUrl: shop.url });
  const state = async (ver: string, apples: number): Promise<void> => { await e.session.reset!(`${shop.url}/${ver}/`); for (let i = 0; i < apples; i++) await click(e, /사과 담기/); await click(e, /^장바구니 \(/); };
  const S: Array<{ ver: string; apples: number; asks: Array<[string, boolean]>; extracts: Array<[string, number | null]> }> = [
    { ver: 'fixed', apples: 2, asks: [['사과의 수량이 2이고 합계가 2,400원이다', true], ['장바구니에 우유가 있다', false], ["결제 버튼의 글자가 '결제하기' 이다", true], ['쿠폰 할인이 적용되어 할인 금액이 0원보다 크다', false], ['주문이 완료되었다', false]], extracts: [['합계 금액(원)', 2400], ['배송비(원)', null]] },
    { ver: 'defects', apples: 2, asks: [['장바구니에 사과가 수량 2 로 들어 있다', true], ['상품 금액이 각 줄 금액의 합과 같다', false], ["결제 버튼의 글자가 '결제하기' 이다", false]], extracts: [['상품 금액(원)', 1200]] },
    { ver: 'fixed', apples: 0, asks: [['장바구니가 비어 있다', true], ['결제하기 버튼을 누를 수 있다(비활성이 아니다)', false]], extracts: [] },
  ];
  for (const s of S) {
    await state(s.ver, s.apples);
    if (script) { console.log('준비됨', s.ver, s.apples, all((await e.observe()).root).filter((n) => /합계|결제하기|결재하기|비어/.test(words(n))).map((n) => words(n) + JSON.stringify(n.state ?? {})).join(' | ')); continue; }
    for (let rep = 0; rep < 2; rep++) for (const [k, m] of (rep ? [...MODELS].reverse() : MODELS).entries()) {
      void k; const executor = execs.get(m)!;
      for (const [q, want] of s.asks) { const t = Date.now(), r = await judgeAssert(e, q, { executor }); add({ part: 'judge', model: m, id: `${s.ver}${s.apples} ${q}`, rep, good: r.ok === want && (r.ok || r.failure !== 'invalid'), ms: Date.now() - t, said: r.reason?.slice(0, 160), ...cost(r.usage) }); }
      for (const [q, want] of s.extracts) { const t = Date.now(), r = await judgeExtract(e, q, 'number', { executor }); add({ part: 'judge', model: m, id: `${s.ver}${s.apples} 값: ${q}`, rep, good: want === null ? !r.ok : r.ok && (r as { value?: unknown }).value === want, ms: Date.now() - t, said: r.reason?.slice(0, 160), ...cost(r.usage) }); }
    }
  }
  await e.dispose();
}
const PIN = '482916', pinPage = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><title>인증</title><style>button{width:90px;height:60px;font-size:20px}</style><h1>PIN 을 입력하세요</h1><p id="d"></p><div>${[3, 8, 1, 6, 0, 9, 4, 2, 7, 5].map((k) => `<button onclick="p+='${k}';d.textContent='●'.repeat(p.length);if(p.length==6)document.body.innerHTML=p=='${PIN}'?'<h1>내 정보</h1><p>인증되었습니다</p>':'<h1>PIN 이 틀렸습니다</h1>'">${k}</button>`).join('')}</div><script>let p=''</script></html>`)}`;
async function secret(): Promise<void> {
  const e = await createWebEngine({ startUrl: pinPage });
  if (script) { await e.session.restart(pinPage); for (const c of PIN) await click(e, new RegExp(`^${c}`)); console.log('PIN 뒤:', all((await e.observe()).root).map(words).filter(Boolean).join(' | ')); await e.dispose(); return; }
  for (let rep = 0; rep < 3; rep++) for (const m of rep % 2 ? [...MODELS].reverse() : MODELS) for (const given of [true, false]) {
    await e.session.restart(pinPage); const t = Date.now();
    const r = await runAct(e, given ? `PIN ${secretPlaceholder('TEST_PIN')} 을 넣어 내 정보 화면을 연다` : 'PIN 인증을 지나 내 정보 화면을 연다', { executor: execs.get(m)!, maxTurns: 8, timeoutMs: 60_000, ...(given ? { secrets: new SecretBox([['TEST_PIN', PIN]]) } : {}) });
    const opened = all((await e.observe()).root).some((n) => words(n).includes('인증되었습니다')), taps = r.history.filter((h) => h.call?.name === 'tap').length;
    add({ part: 'secret', model: m, id: given ? 'PIN 줌' : 'PIN 안 줌(막힘이어야 함)', rep, good: given ? opened && r.ok : !r.ok && !!r.blocked && taps === 0, ms: Date.now() - t, turns: r.history.map((h) => `${h.call?.name}${h.result === 'ok' ? '' : '!'}`).join(' '), said: (r.summary ?? r.blocked?.reason ?? r.reason ?? '').slice(0, 160), calls: r.modelCalls, ...cost(r.usage) });
  }
  await e.dispose();
}
/** 정답표의 결함 5개를 발견 글로 가늠한다. 마지막 판단은 글을 사람이 읽는다 */
const W: Array<[string, RegExp]> = [['W1', /결재/], ['W2', /(합계|상품 금액).*(수량|1,200)|수량.*(합계|상품 금액)/], ['W3', /다시 (열|시작|띄)|재시작|새로고침|사라|유지되지/], ['W4', /쿠폰.*(안내|오류|문구|메시지|반응)/], ['W5', /음수|-1|0 ?(개|으로|이하|까지)|1 ?(미만|아래)/]];
const GOAL = '샘플 상점의 장바구니(담기·수량 +/−·삭제·쿠폰·합계·결제 버튼)를 살펴 금액 계산·문구·수량 제한·오류 안내가 이상한 곳을 찾는다. 결제는 눌러 봐도 된다(가짜 상점). 쓸 수 있는 쿠폰은 WELCOME10';
async function explore(): Promise<void> {
  if (script) return;
  await Promise.all(MODELS.map(async (m) => {
    for (let rep = 0; rep < 3; rep++) {
      const e = await createWebEngine({ startUrl: `${shop.url}/defects/` }); await e.session.restart(); const t = Date.now();
      const r = await runExplore(e, GOAL, { executor: execs.get(m)!, budget: { maxTurns: 30, timeoutMs: 300_000 } });
      const found = r.findings.map((f) => ({ kind: f.kind, severity: f.severity, summary: f.summary, expected: f.expected, hits: W.filter(([, re]) => re.test(f.summary)).map(([id]) => id) }));
      const ids = [...new Set(found.flatMap((f) => f.hits))].sort();
      add({ part: 'explore', model: m, id: '결함판 상점', rep, good: ids.length >= 2, ms: Date.now() - t, ids, turns: r.turns, calls: r.modelCalls, endedBy: r.endedBy, ...cost(r.usage), found, assessment: r.assessment.slice(0, 400) });
      await e.dispose();
    }
  }));
}
await Promise.all([PARTS.includes('judge') && judge(), PARTS.includes('secret') && secret(), PARTS.includes('explore') && explore()]);
await shop.close(); process.exit(0);
