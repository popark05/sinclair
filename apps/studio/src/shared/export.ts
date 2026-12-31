// 코드로 내보내기(studio 06): 에이전트 세션 → *.sinclair.ts.
// - 시작: app.restart(앱), 홈 화면에서 시작한 세션은 app.home().
// - 자연어: app.restart(앱을 알면 — 세션이 시작된 그 앱의 처음 화면에서 시작, 앞 테스트가 남긴 상태를 버린다) + agent.act(목표) + 참이었던 판정의 agent.assert. 녹화 캐시에 저장하면 첫 실행부터 모델 없이 재생된다.
// - 결정적: 녹화 액션(성공한 툴 호출)을 그 턴의 화면에서 하나로 정해진 locator 로 — tap·type·press('Enter'), 스크롤·back 은 주석·app.back.
//   문장 판정은 그대로 agent.assert, 요소 판정(studio 09)은 expect(locator).toX(...) — 요소 판정만이면 판정까지 모델 없이 돈다.
import type { Judgment, SessionResult, TurnView } from './studio-ipc.ts';
import { jsString } from './locators.ts';
import { expectCode, locatorCode } from './expect-judge.ts';

export interface SessionExportInput { goal: string; turns: TurnView[]; result?: SessionResult; judgments: Judgment[] }
export interface ExportOptions { style: 'natural' | 'deterministic'; testName: string; appId?: string }

const SECRET = /\{\{secret:([A-Z][A-Z0-9_]*)\}\}/g;
/** 글자 → JS 표현식: 비밀값 자리표시가 있으면 템플릿 리터럴로 secret() 을 이어 붙인다 */
function textExpr(text: string): { code: string; usesSecret: boolean } {
  if (!SECRET.test(text)) return { code: jsString(text), usesSecret: false };
  SECRET.lastIndex = 0;
  const parts = text.split(SECRET); // [글자, 이름, 글자, 이름, …]
  if (parts.length === 3 && parts[0] === '' && parts[2] === '') return { code: `secret('${parts[1]}')`, usesSecret: true };
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/\n/g, '\\n');
  return { code: `\`${parts.map((p, i) => (i % 2 ? `\${secret('${p}')}` : esc(p))).join('')}\``, usesSecret: true };
}

export function exportTest(rec: SessionExportInput, opts: ExportOptions): string {
  const lines: string[] = [];
  const fixtures = new Set<string>();
  const passed = rec.judgments.filter((j) => j.pass);
  const failed = rec.judgments.filter((j) => !j.pass);

  // 화면 그래프의 화면에서 시작한 세션(studio-graph 06): 그때 간 길을 그대로 간 뒤에. 앱도 그 그래프의 것
  const from = rec.result?.from, app = from?.app ?? opts.appId;
  // 홈 화면에서 시작한 세션: 고른 앱이 있어도 첫 조작은 홈 화면의 것이다. 홈 화면 앱은 app.restart 로 켤 수 있는 앱이 아니다(실기 SM-F936N)
  const home = !from && rec.result?.startHome;
  const begin = (): void => {
    if (home) { fixtures.add('app'); lines.push('  await app.home();'); }
    else if (app) { fixtures.add('app'); lines.push(`  await app.restart(${jsString(app)});`); }
    if (!from) return;
    fixtures.add('screen');
    if (from.code.some((c) => c.startsWith('expect('))) fixtures.add('expect');
    lines.push(...from.code.map((c) => `  await ${c}`));
  };
  if (opts.style === 'natural') {
    begin();
    fixtures.add('agent');
    const goal = textExpr(rec.goal);
    if (goal.usesSecret) fixtures.add('secret');
    lines.push(`  await agent.act(${goal.code});`);
  } else {
    lines.push(`  // 목표: ${rec.goal.replace(/\n/g, ' ')}`);
    begin();
    // 녹화 액션은 성공한 툴 호출(done 제외)과 같은 순서다 — 턴의 locator 와 짝짓는다
    const okTurns = rec.turns.filter((t) => t.result === 'ok' && t.tool && t.tool !== 'done' && t.tool !== 'look');
    const actions = rec.result?.recording?.actions ?? [];
    /** 아직 코드로 옮기지 않은 스크롤의 방향과 요약(scroll·scroll_to): 다음 대상을 찾는 스크롤로 옮긴다 */
    let scrolled: { direction: string; what: string } | undefined;
    const scrollNote = (s: { what: string }): string => `  // ${s.what.replace(/\n/g, ' ')}: 결정적 코드로 옮기지 않음 — 다음 대상이 화면 밖이면 scrollIntoView() 를 쓴다`;
    okTurns.forEach((t, i) => {
      const a = actions[i];
      if (t.tool === 'scroll' || t.tool === 'scroll_to') { const d = a?.direction ?? ''; scrolled = { direction: d, what: t.tool === 'scroll_to' && a?.text ? `scroll_to "${a.text}"${d ? ` ${d}` : ''}` : `${t.tool}${d ? ` ${d}` : ''}` }; return; }
      if (scrolled !== undefined) {
        if (t.locator) { fixtures.add('screen'); lines.push(`  await ${t.locator}.scrollIntoView(${scrolled.direction && scrolled.direction !== 'down' ? `{ direction: '${scrolled.direction}' }` : ''});`); }
        else lines.push(scrollNote(scrolled));
        scrolled = undefined;
      }
      if (t.tool === 'back') { fixtures.add('app'); lines.push('  await app.back();'); return; }
      // enter_secret(agent-secrets): 입력칸이면 type(secret()), 키패드면 screen.tapKeys(secret()) — 값은 실행 때 비밀값 저장소에서
      if (t.tool === 'enter_secret') {
        const name = /\{\{secret:([A-Z][A-Z0-9_]*)\}\}/.exec(a?.text ?? '')?.[1];
        if (!name) { lines.push('  // TODO enter_secret: 비밀값 이름을 알 수 없음'); return; }
        fixtures.add('secret'); fixtures.add('screen');
        if (a?.target?.role === 'textbox' && t.locator) lines.push(`  await ${t.locator}.type(secret('${name}'));`);
        else lines.push(`  await screen.tapKeys(secret('${name}'));`);
        return;
      }
      const text = t.tool === 'type' && a?.text !== undefined ? textExpr(a.text) : undefined;
      if (text?.usesSecret) fixtures.add('secret');
      if (!t.locator) {
        fixtures.add('screen'); // TODO 자리에 locator 를 채울 것이므로 screen 을 미리 받아 둔다
        const what = a?.target ? `${a.target.role}${a.target.label ? ` "${a.target.label}"` : ''}` : (t.target ?? '');
        lines.push(`  // TODO ${t.tool} ${what}: 이 화면에서 하나로 정해지는 locator 가 없음 — Inspector 로 고르세요.${text ? ` 입력: ${text.code}` : ''}`);
        return;
      }
      fixtures.add('screen');
      if (t.tool === 'tap') lines.push(`  await ${t.locator}.tap();`);
      else if (t.tool === 'submit') lines.push(`  await ${t.locator}.press('Enter');`);
      else if (t.tool === 'type') lines.push(`  await ${t.locator}.type(${text?.code ?? "''"});`);
      else if (t.tool === 'clear') lines.push(`  await ${t.locator}.clear();`);
      else lines.push(`  // ${t.tool}: 결정적 코드로 옮기지 않음`);
    });
    if (scrolled !== undefined) lines.push(scrollNote(scrolled));
  }
  const call = (j: Judgment): string => (j.kind === 'expect' ? expectCode(locatorCode(j.query), j.matcher, j.expected) : `agent.assert(${jsString(j.statement)})`);
  for (const j of passed) {
    if (j.kind === 'expect') { fixtures.add('screen'); fixtures.add('expect'); } else fixtures.add('agent');
    lines.push(`  await ${call(j)};`);
  }
  for (const j of failed) lines.push(`  // 세션에서 ${j.kind === 'expect' ? '실패했던' : '거짓이었던'} 판정: ${call(j)} — ${j.reason.replace(/\n/g, ' ')}`);

  const order = ['app', 'screen', 'agent', 'secret', 'expect'];
  const params = order.filter((f) => fixtures.has(f)).join(', ');
  const head = opts.style === 'natural'
    ? `// Sinclair Studio 에서 내보냄: 에이전트 세션 1개(모델 ${rec.result?.modelCalls ?? 0}회)`
    : '// Sinclair Studio 에서 내보냄: 에이전트 세션의 액션을 결정적 locator 로(모델 없이 돈다 — 판정만 모델)';
  return `${head}\nimport { test } from '@sinclair/runner';\n\ntest(${jsString(opts.testName)}, async ({ ${params} }) => {\n${lines.join('\n')}\n});\n`;
}
