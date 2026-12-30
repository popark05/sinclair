// `sinclair-agent graph-tests`(spec 0007): 화면 그래프 → 화면마다 테스트 파일 하나. 기기도 control-plane 도 필요 없다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { APP_PERMISSIONS, type AppPermission } from '@sinclair/protocol';
import { GENERATED_MARK, readScreenGraph, screenTests, START_MODES, type StartMode } from '@sinclair/screen-graph';
import { AgentConfigError, helpTable, parseWithTable, type OptionSpec } from './args.ts';
import { EXIT } from './run-once.ts';
import type { Command } from './main.ts';

const OPTIONS: readonly OptionSpec[] = [
  { name: 'graph', key: 'graph', env: 'SINCLAIR_AGENT_GRAPH', required: true, help: '화면 그래프 파일, 또는 graph.json 이 있는 탐색 결과 폴더. QA Factory 의 옛 그래프도 읽는다' },
  { name: 'out', key: 'out', env: 'SINCLAIR_AGENT_GRAPH_TESTS', required: true, help: '테스트를 둘 폴더(<화면 id>.sinclair.ts). 전에 만든 파일만 덮어쓴다' },
  { name: 'app', key: 'app', env: 'SINCLAIR_AGENT_APP', required: false, help: '테스트가 띄울 앱 id·시작 URL (기본: 그래프에 적힌 앱)' },
  { name: 'start', key: 'start', env: 'SINCLAIR_AGENT_GRAPH_START', required: false, help: 'reset|restart — 앱 데이터를 지우고 시작할지 (기본: 탐색이 지우고 시작했으면 reset, iOS 는 restart). reset 은 되돌릴 수 없으니 테스트용 앱에만' },
  { name: 'allow', key: 'allow', env: 'SINCLAIR_AGENT_GRAPH_ALLOW', required: false, help: `reset 뒤 미리 허용할 권한, 쉼표 구분(${APP_PERMISSIONS.join('·')}). 앱이 선언한 것만` },
  { name: 'screens', key: 'screens', env: 'SINCLAIR_AGENT_GRAPH_SCREENS', required: false, help: '이 화면들만, 쉼표 구분 (예: s1,s8)' },
  { name: 'save-graph', key: 'saveGraph', env: 'SINCLAIR_AGENT_SAVE_GRAPH', required: false, help: '읽은 그래프를 Sinclair 형식으로 이 파일에 저장(옛 그래프를 옮길 때)' },
];

export const GRAPH_TESTS_HELP = `사용법: sinclair-agent graph-tests [옵션]

${helpTable(OPTIONS)}
  --help

화면마다 앱을 띄우고, 기록된 가장 짧은 길로 그 화면까지 가서, 제목과 주요 버튼이 보이는지 확인하는 테스트를 만든다. 모델을 쓰지 않는다.
같은 빌드에서 모두 통과하는지 먼저 확인한 뒤, 바뀐 빌드에서 돌린다. 문구가 달라지거나 버튼이 없어진 화면과 갈 수 없게 된 화면이 실패한다. 새로 생긴 것은 알리지 않는다.
종료 코드: 0 하나 이상 만듦, 1 만든 것이 없음, 3 설정 오류·읽을 수 없는 그래프
`;

const commaList = (v: string | undefined): string[] => (v ?? '').split(',').map((t) => t.trim()).filter(Boolean);

export async function graphTests(argv: string[], env: NodeJS.ProcessEnv, log: (line: string) => void = (l) => console.log(l)): Promise<number> {
  const parsed = parseWithTable(OPTIONS, argv, env);
  if (parsed.help) { process.stdout.write(GRAPH_TESTS_HELP); return EXIT.ok; }
  const o = parsed.values;
  if (o.start !== undefined && !(START_MODES as readonly string[]).includes(o.start)) throw new AgentConfigError(`--start 는 ${START_MODES.join('|')} 중 하나여야 함: ${o.start}`);
  const allow = commaList(o.allow);
  for (const p of allow) if (!(APP_PERMISSIONS as readonly string[]).includes(p)) throw new AgentConfigError(`--allow 에 모르는 권한: ${p} (${APP_PERMISSIONS.join('·')})`);

  const given = path.resolve(o.graph!);
  const file = (await fs.stat(given).catch(() => undefined))?.isDirectory() ? path.join(given, 'graph.json') : given;
  const text = await fs.readFile(file, 'utf8').catch((err: unknown) => { throw new AgentConfigError(`그래프를 읽지 못함: ${err instanceof Error ? err.message : String(err)}`); });
  const read = readScreenGraph(text);
  if (!read.ok) throw new AgentConfigError(`그래프가 아님(${file}): ${read.errors.slice(0, 5).join('; ')}${read.errors.length > 5 ? ` 외 ${read.errors.length - 5}건` : ''}`);
  const graph = read.value;
  const screens = commaList(o.screens);
  for (const s of screens) if (!graph.screens.some((x) => x.id === s)) throw new AgentConfigError(`--screens 에 그래프에 없는 화면: ${s}`);

  if (o.saveGraph) {
    const to = path.resolve(o.saveGraph);
    if (to === file) throw new AgentConfigError('--save-graph 는 읽는 그래프와 다른 파일이어야 함');
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.writeFile(to, `${JSON.stringify(graph)}\n`, 'utf8');
  }
  const made = screenTests(graph, { ...(o.app ? { appId: o.app } : {}), ...(o.start ? { start: o.start as StartMode } : {}), ...(allow.length ? { allow: allow as AppPermission[] } : {}), ...(screens.length ? { screens } : {}) });
  const dir = path.resolve(o.out!);
  await fs.mkdir(dir, { recursive: true });
  let kept = 0;
  for (const t of made.tests) {
    const to = path.join(dir, t.file);
    const before = await fs.readFile(to, 'utf8').catch(() => undefined);
    // 사람이 고친 파일(첫 줄을 지운 것)은 두고 알린다
    if (before !== undefined && !before.startsWith(GENERATED_MARK)) { kept++; log(`  그대로 둠 ${t.file}: 고쳐 쓴 파일`); continue; }
    await fs.writeFile(to, t.code, 'utf8');
  }
  // 전에 만들었지만 이제 만들지 않는 화면의 파일은 지우지 않고 알린다: 옛 테스트가 섞여 돌면 헷갈린다
  if (!screens.length) {
    const now = new Set(made.tests.map((t) => t.file));
    for (const f of await fs.readdir(dir)) if (f.endsWith('.sinclair.ts') && !now.has(f) && (await fs.readFile(path.join(dir, f), 'utf8')).startsWith(GENERATED_MARK)) log(`  옛 파일 ${f}: 이 그래프에는 없는 화면(지워도 됨)`);
  }
  for (const s of made.skipped) log(`  만들지 않음 ${s.screen} (${s.title}): ${s.reason}`);
  log(`graph-tests: 화면 ${made.tests.length + made.skipped.length}개 중 테스트 ${made.tests.length}개${kept ? `(그대로 둔 것 ${kept})` : ''}, 만들지 못함 ${made.skipped.length} → ${dir}`);
  return made.tests.length ? EXIT.ok : EXIT.testsFailed;
}

export const graphTestsCommand: Command = { summary: '화면 그래프에서 화면마다 테스트 파일을 만든다', help: GRAPH_TESTS_HELP, run: (argv, env) => graphTests(argv, env) };
