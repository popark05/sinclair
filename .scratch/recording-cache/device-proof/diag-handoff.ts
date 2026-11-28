// 진단 전용(리포에 남기지 않을 수 있음): 실기기에서 gap 이어받기를 재현하며 에이전트 턴마다 도구·입력(글자 포함)·결과·검색창 value 를 찍는다.
// 사용: node --experimental-transform-types --no-warnings=ExperimentalWarning diag-handoff.ts   (데몬을 내려 USB 를 비운 뒤, ANTHROPIC_API_KEY 필요)
import { parseRunArgs } from '../../../apps/runner-agent/src/args.ts';
import { createEngine } from '../../../apps/runner-agent/src/engines.ts';
import { agentFromEnv } from '@sinclair/agent';
import { runAct } from '@sinclair/agent';
import type { SemanticNode } from '@sinclair/protocol';

const env = process.env;
const args = parseRunArgs(['--control-plane', 'http://127.0.0.1:1', '--cycle', 'c', '--target', 't', '--tests', '.', '--engine', 'mobile', '--app', 'com.google.android.youtube'], env);
if ('help' in args) throw new Error('help');
const handle = await createEngine(args, (l) => console.error('[engine]', l));
const engine = handle.engine;
const walk = (n: SemanticNode, f: (n: SemanticNode) => void): void => { f(n); n.children?.forEach((c) => walk(c, f)); };
const box = (root: SemanticNode): string => { let v = '(textbox 없음)'; walk(root, (n) => { if (n.role === 'textbox') v = `textbox value=${JSON.stringify(n.value ?? n.text ?? '')} name=${JSON.stringify(n.name ?? '')}`; }); return v; };
try {
  await engine.session!.restart('com.google.android.youtube');
  await new Promise((r) => setTimeout(r, 2500));
  // 재생이 한 앞 액션을 흉내: 검색 버튼 탭
  const first = (await engine.observe()).root; let search: SemanticNode | undefined;
  walk(first, (n) => { if (!search && n.role === 'button' && (n.name === '검색')) search = n; });
  if (!search) throw new Error('검색 버튼을 못 찾음');
  await engine.perform(search.ref, 'tap');
  await new Promise((r) => setTimeout(r, 1500));
  console.log('시작(재생 접두부 뒤):', box((await engine.observe()).root));
  if (process.env.OBSERVE) { const root = (await engine.observe()).root; let k = 0; walk(root, (n) => { if (k++ < 40 && n.ref && (n.name || n.text || ['textbox', 'button'].includes(n.role))) console.log("  ", n.ref, n.role, JSON.stringify(n.name ?? n.text ?? ""), n.testId ?? ""); }); throw new Error("OBSERVE 끝"); }
  const agent = agentFromEnv(env);
  const r = await runAct(engine, 'YouTube 앱에서 검색을 열고, 검색 기록 맨 위 항목의 글자를 읽어 그대로 검색창에 입력한다', {
    executor: agent.executor, maxTurns: 8,
    ...(process.env.NOPREFIX ? {} : { replayedPrefix: { done: ['tap button "검색"'], total: 1, reason: process.env.REASON ?? '이번 실행의 값이 필요함(whole-node) — 여기서부터는 지금 화면에서 값을 얻어야 한다', gap: 'whole-node' as const } }),
    onTurn: (t, i, observed) => console.log(`턴 ${i}: ${t.call?.name ?? '(툴 없음)'} ${JSON.stringify(t.call?.input ?? {})} → ${t.result}${t.detail ? ' ' + t.detail : ''}${t.change ? ' | 변화: ' + t.change : ''} | 관찰 전 ${observed ? box(observed) : ''}`),
  });
  console.log('결과:', r.ok, r.reason ?? '', '| gap:', JSON.stringify(r.recording?.gap), '| 모델 호출', r.modelCalls);
} finally { await handle.dispose().catch(() => undefined); }
