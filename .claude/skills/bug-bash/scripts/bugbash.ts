// 버그 배시 보조(spec 0003): control-plane 위에서 charter → 탐색 Run → 발견 모으기 → 재현 테스트 판정.
// 판단(charter 쓰기, 알려진 원인 거르기, 재현 테스트 쓰기, 확정)은 스킬을 수행하는 에이전트가 한다 — 이 스크립트는 기계적인 부분만.
//
//   node --experimental-transform-types .claude/skills/bug-bash/scripts/bugbash.ts <명령> [옵션]
//   start    --cp <url> --charters <json> --build <이름> [--cycle <id>] [--platform android|ios]   (charter 마다 platform 을 주면 그것이 우선 — 한 Cycle 에 여러 플랫폼)
//   wait     --cp <url> --cycle <id> [--timeout-min 120]
//   findings --cp <url> --cycle <id> --out <디렉터리>
//   confirm  --cp <url> --tests <디렉터리> --build <이름> --out <json> [--device <시리얼>] [--app <앱 id>] [--cache read-write|off]
//
// charters JSON: { "forbid": "금지 문장", "budget": { "maxTurns": 25, "timeoutMs": 480000 }, "charters": [{ "area": "…", "lens": "…", "goal": "…" }] }
// 모든 goal 끝에 forbid 를 붙인다(spec 0003 안전: 되돌릴 수 없는 동작 금지). 기기 시리얼은 출력·파일에 끝 4자리만.
import { spawnSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const [cmd, ...argv] = process.argv.slice(2);
const opt = (k: string, d?: string): string => {
  const i = argv.indexOf(`--${k}`);
  const v = i >= 0 ? argv[i + 1] : d;
  if (v === undefined) { console.error(`--${k} 필요`); process.exit(3); }
  return v;
};
const has = (k: string): boolean => argv.includes(`--${k}`);
const mask = (s: string | undefined): string => (s ? `…${s.slice(-4)}` : '—');
const DEFAULT_FORBID = '결제·탈퇴·삭제·송금처럼 되돌릴 수 없는 동작은 그 직전에서 멈추고, 앱 밖(설정·다른 앱)으로 나가지 않는다.';
const DEFAULT_BUDGET = { maxTurns: 25, timeoutMs: 8 * 60_000 };
const TERMINAL = new Set(['finished', 'cancelled', 'infra-failed']);

async function api<T>(cp: string, p: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${cp.replace(/\/$/, '')}${p}`, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${p} → ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}
const post = <T>(cp: string, p: string, body: unknown) => api<T>(cp, p, { method: 'POST', body: JSON.stringify(body) });

interface Charter { area: string; lens: string; goal: string; /** 이 charter 를 돌 플랫폼(없으면 --platform). 앱은 데몬의 --app(Android)·--ios-app(iOS) */ platform?: 'android' | 'ios'; /** 이 charter 만의 예산(없으면 파일의 budget) */ budget?: typeof DEFAULT_BUDGET }
interface ExploreRow { runId: string; goal: string; state: string; deviceId?: string; endedBy?: string; assessment?: string; issues: number; warnings: number }
interface Finding { findingId: string; kind: 'issue' | 'warning'; severity: string; summary: string; expected: string; steps: string[]; screen?: string; artifacts?: Array<{ kind: string; key: string }> }
interface RunView { runId: string; state: string; deviceId?: string; findings?: Finding[]; explore?: { endedBy: string; assessment: string; usage?: { inputTokens: number; outputTokens: number }; actions?: string[] }; attempts: Attempt[] }
interface Attempt { testId?: string; attemptNo?: number; result?: string; errorCode?: string; steps: Array<{ kind: string; instruction?: string; modelCalls: number; cache?: string }> }

async function start(): Promise<void> {
  const cp = opt('cp');
  const file = JSON.parse(fs.readFileSync(opt('charters'), 'utf8')) as { forbid?: string; budget?: typeof DEFAULT_BUDGET; charters: Charter[] };
  if (!Array.isArray(file.charters) || file.charters.length === 0) throw new Error('charters 가 비어 있음');
  const fallback = opt('platform', 'android');
  const platformOf = (c: Charter): string => c.platform ?? fallback;
  if (file.charters.some((c) => !['android', 'ios'].includes(platformOf(c)))) throw new Error('platform 은 android|ios');
  const platforms = [...new Set(file.charters.map(platformOf))];
  const cycleId = opt('cycle', `bugbash-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`);
  // 조건 타깃: 그 플랫폼의 쓸 수 있는 기기 아무거나 — Fleet 의 기기 수만큼 동시에 돈다
  await post(cp, '/cycles', { cycleId, build: opt('build'), targets: platforms.map((p) => ({ id: p, platform: p })) });
  const forbid = (file.forbid ?? DEFAULT_FORBID).trim();
  const budget = file.budget ?? DEFAULT_BUDGET;
  const runs: Array<{ runId: string } & Charter> = [];
  for (const c of file.charters) {
    const goal = `${c.goal.trim()} ${forbid}`;
    const r = await post<{ runId: string }>(cp, `/cycles/${encodeURIComponent(cycleId)}/runs`, { targetId: platformOf(c), kind: 'explore', explore: { goal, budget: c.budget ?? budget } });
    runs.push({ runId: r.runId, ...c, platform: platformOf(c) as 'android' | 'ios' });
  }
  console.log(JSON.stringify({ cycleId, runs: runs.map((r) => ({ runId: r.runId, platform: r.platform, area: r.area, lens: r.lens })) }, null, 2));
}

async function wait(): Promise<void> {
  const cp = opt('cp');
  const cycleId = opt('cycle');
  const deadline = Date.now() + Number(opt('timeout-min', '120')) * 60_000;
  let last = '';
  for (;;) {
    const v = await api<{ explores?: ExploreRow[] }>(cp, `/cycles/${encodeURIComponent(cycleId)}`);
    const xs = v.explores ?? [];
    const line = xs.map((x) => `${x.runId.slice(0, 8)}:${x.state}${x.endedBy ? `/${x.endedBy}` : ''}(${x.issues}i ${x.warnings}w)`).join(' ');
    if (line !== last) { console.log(`[${new Date().toLocaleTimeString('ko-KR')}] ${line}`); last = line; }
    if (xs.length && xs.every((x) => TERMINAL.has(x.state))) { console.log('모든 탐색이 끝남'); return; }
    if (Date.now() > deadline) { console.error('대기 시간 초과 — 데몬이 떠 있는지(Fleet), 기기가 잠기지 않았는지 본다'); process.exit(2); }
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

async function findings(): Promise<void> {
  const cp = opt('cp');
  const cycleId = opt('cycle');
  const out = opt('out');
  fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
  const v = await api<{ explores?: ExploreRow[] }>(cp, `/cycles/${encodeURIComponent(cycleId)}`);
  const all: Array<Finding & { runId: string; charter: string; shot?: string }> = [];
  const explores: Array<{ runId: string; goal: string; state: string; device: string; endedBy?: string; assessment?: string; usage?: unknown; actions?: string[] }> = [];
  for (const x of v.explores ?? []) {
    // 아직 클레임되지 않은 Run(기기 불가 등)은 /runs/:id 가 404 — Cycle 행으로 대신한다
    const run = await api<RunView>(cp, `/runs/${encodeURIComponent(x.runId)}`).catch((e: Error) => { if (/→ 404/.test(e.message)) return { runId: x.runId, state: x.state, attempts: [] } as RunView; throw e; });
    explores.push({ runId: x.runId, goal: x.goal, state: run.state, device: mask(run.deviceId), ...(run.explore ? { endedBy: run.explore.endedBy, assessment: run.explore.assessment, usage: run.explore.usage, actions: run.explore.actions ?? [] } : {}) });
    for (const f of run.findings ?? []) {
      const key = f.artifacts?.find((a) => a.kind === 'screenshot')?.key;
      let shot: string | undefined;
      if (key) {
        const res = await fetch(`${cp.replace(/\/$/, '')}/artifacts/${encodeURIComponent(x.runId)}/${encodeURIComponent(key)}`);
        if (res.ok) { shot = path.join('shots', `${x.runId.slice(0, 8)}-${f.findingId}.png`); fs.writeFileSync(path.join(out, shot), Buffer.from(await res.arrayBuffer())); }
      }
      const { artifacts: _a, ...rest } = f;
      all.push({ ...rest, runId: x.runId, charter: x.goal, ...(shot ? { shot } : {}) });
    }
  }
  fs.writeFileSync(path.join(out, 'findings.json'), JSON.stringify({ cycleId, explores, findings: all }, null, 2) + '\n');
  const md = [`# 발견 — Cycle ${cycleId}`, '', '## 탐색', '', ...explores.map((e) => `- \`${e.runId.slice(0, 8)}\` ${e.state}/${e.endedBy ?? '—'} 기기 ${e.device}: ${e.goal}\n  - 평가: ${e.assessment ?? '—'}\n  - 실행한 액션 ${e.actions?.length ?? 0}개: ${(e.actions ?? []).map((a) => `\`${a}\``).join(' → ') || '(기록 없음)'}`), '', '## 발견', '',
    ...all.map((f) => `### ${f.runId.slice(0, 8)}/${f.findingId} [${f.kind} ${f.severity}] ${f.summary}\n- 기대: ${f.expected}\n- 단계: ${f.steps.map((s) => `\`${s}\``).join(' → ') || '(첫 화면)'}\n- 화면: ${f.screen ?? '—'}${f.shot ? `\n- 스크린샷: ${f.shot}` : ''}\n`)].join('\n');
  fs.writeFileSync(path.join(out, 'findings.md'), md);
  console.log(`탐색 ${explores.length}개, 발견 ${all.length}개(issue ${all.filter((f) => f.kind === 'issue').length}) → ${path.join(out, 'findings.md')}`);
}

/**
 * 재현 테스트를 한 Cycle 로 돌리고 테스트마다 어디서 끝났는지 가른다:
 * - reproduced: 행동(act·locator)은 모두 됐고 판정(assert·expect)에서 실패 — 결함 후보. 실패 사유가 그 결함인지는 사람(에이전트)이 본다
 * - not-reproduced: 통과
 * - inconclusive: 행동 단계에서 실패(재현 경로를 못 밟음)·blocked·인프라 — 확정에 쓰지 않는다(오탐 금지)
 */
async function confirm(): Promise<void> {
  const cp = opt('cp');
  const tests = path.resolve(opt('tests'));
  const out = opt('out');
  // 문법 오류 파일 하나가 러너를 통째로 죽여 나머지 테스트가 돌지 않는다(실기 버그 배시: 제목의 작은따옴표) — 돌리기 전에 거른다
  const files = fs.readdirSync(tests).filter((f) => f.endsWith('.sinclair.ts'));
  const broken = files.flatMap((f) => { try { stripTypeScriptTypes(fs.readFileSync(path.join(tests, f), 'utf8')); return []; } catch (e) { return [`${f}: ${(e as Error).message.split('\n')[0]}`]; } });
  if (broken.length) { console.error(`문법 오류 — 고친 뒤 다시:\n  ${broken.join('\n  ')}`); process.exit(3); }
  if (files.length === 0) { console.error(`재현 테스트가 없음: ${tests}`); process.exit(3); }
  const cycleId = `bugbash-confirm-${Date.now()}`;
  await post(cp, '/cycles', { cycleId, build: opt('build'), targets: [{ id: 'android', platform: 'android' }] });
  const spool = fs.mkdtempSync(path.join(os.tmpdir(), 'bugbash-spool-'));
  const run = spawnSync(process.execPath, [path.join(repo, 'apps/runner-agent/bin/sinclair-agent.mjs'), 'run', '--control-plane', cp, '--cycle', cycleId, '--target', 'android', '--tests', tests,
    '--engine', 'mobile', '--cache', opt('cache', 'read-write'), '--spool', spool,
    ...(has('device') ? ['--device', opt('device')] : []), ...(has('app') ? ['--app', opt('app')] : [])], { encoding: 'utf8', env: process.env });
  fs.rmSync(spool, { recursive: true, force: true });
  const v = await api<{ runs: Array<{ runId: string; state: string }> }>(cp, `/cycles/${cycleId}`);
  const attempts = (await Promise.all(v.runs.map(async (r) => (await api<RunView>(cp, `/runs/${r.runId}`)).attempts))).flat();
  const byTest = new Map<string, Attempt>();
  for (const a of attempts) if (a.testId && (!byTest.has(a.testId) || (a.attemptNo ?? 0) >= (byTest.get(a.testId)!.attemptNo ?? 0))) byTest.set(a.testId, a);
  const rows = [...byTest].map(([testId, a]) => {
    const failedAt = a.steps.find((s) => /→ 실패/.test(s.instruction ?? ''));
    const judging = failedAt?.kind === 'assert'; // agent.assert·expect 의 판정 실패(거짓·기한 초과·못 찾음)
    const outcome = a.result === 'passed' ? 'not-reproduced' : a.result === 'failed' && judging ? 'reproduced' : 'inconclusive';
    return {
      testId, result: a.result, errorCode: a.errorCode, outcome,
      failedStep: failedAt ? { kind: failedAt.kind, instruction: (failedAt.instruction ?? '').slice(0, 600) } : undefined,
      actModelCalls: a.steps.filter((s) => s.kind === 'act').reduce((n, s) => n + s.modelCalls, 0),
      actCache: a.steps.filter((s) => s.kind === 'act').map((s) => s.cache ?? 'live'),
    };
  });
  // 반쪽 결과를 성공처럼 보고하지 않는다: 에이전트가 0(전부 통과)·1(실패 있음)·2(막힌 테스트 있음) 말고 끝났거나, Run 이 끝나지 않았거나, 파일보다 테스트가 적으면 불완전.
  // 막힌(blocked) 테스트가 있으면 러너는 Run 을 infra-failed 로 닫는다(막힘 = 인프라 문제) — 테스트는 모두 돌았으니 불완전이 아니고 그 테스트만 inconclusive
  const unfinished = v.runs.filter((r) => r.state !== 'finished' && r.state !== 'infra-failed').map((r) => `${r.runId.slice(0, 8)}:${r.state}`);
  const problems = [
    ...(run.status === 0 || run.status === 1 || run.status === 2 ? [] : [`에이전트 종료 코드 ${run.status}`]),
    ...(unfinished.length ? [`끝나지 않은 Run ${unfinished.join(', ')}`] : []),
    ...(rows.length < files.length ? [`테스트 ${rows.length}개 < 파일 ${files.length}개`] : []),
  ];
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ cycleId, build: opt('build'), agentExit: run.status, complete: problems.length === 0, ...(problems.length ? { problems } : {}), rows }, null, 2) + '\n');
  for (const r of rows) console.log(`${r.outcome.padEnd(14)} ${r.testId}${r.failedStep ? `\n    [${r.failedStep.kind}] ${r.failedStep.instruction.slice(0, 240)}` : ''}  (act 모델 ${r.actModelCalls}회, ${r.actCache.join(',') || '-'})`);
  if (problems.length) {
    console.error(`\n불완전한 실행 — 이 결과로 확정하지 않는다: ${problems.join('; ')}\n--- 에이전트 출력 끝 ---\n${run.stdout.slice(-1500)}\n${run.stderr.slice(-2500)}`);
    process.exit(1);
  }
}

const commands: Record<string, () => Promise<void>> = { start, wait, findings, confirm };
if (!cmd || !commands[cmd]) { console.error(`명령: ${Object.keys(commands).join('|')} (파일 머리 주석 참고)`); process.exit(3); }
try { await commands[cmd]!(); } catch (e) { console.error((e as Error).message); process.exit(1); }
