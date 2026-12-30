// `sinclair-agent graph-impact`(spec 0010): 바뀐 코드 + 화면 그래프 → 다시 확인할 화면. 기기도 control-plane 도 모델도 필요 없다. 앱 저장소는 읽기만 한다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ChangeImpact, ImpactLevel, ImpactReason } from '@sinclair/protocol';
import { analyzeImpact, ImpactError, screensToCheck } from '@sinclair/change-impact';
import { readScreenGraph } from '@sinclair/screen-graph';
import { AgentConfigError, helpTable, parseWithTable, type OptionSpec } from './args.ts';
import { EXIT } from './run-once.ts';
import type { Command } from './main.ts';

const OPTIONS: readonly OptionSpec[] = [
  { name: 'graph', key: 'graph', env: 'SINCLAIR_AGENT_GRAPH', required: true, help: '화면 그래프 파일, 또는 graph.json 이 있는 폴더. QA Factory 의 옛 그래프도 읽는다' },
  { name: 'repo', key: 'repo', env: 'SINCLAIR_AGENT_APP_REPO', required: true, help: '앱의 git 저장소 폴더(Android Gradle 또는 Swift). --head 를 체크아웃해 둔다. 읽기만 한다' },
  { name: 'base', key: 'base', env: 'SINCLAIR_AGENT_BASE', required: false, help: '바뀌기 전 커밋 (기본 HEAD~1). 그래프를 만든 빌드의 커밋을 주면 가장 맞다' },
  { name: 'head', key: 'head', env: 'SINCLAIR_AGENT_HEAD', required: false, help: '바뀐 뒤 커밋 (기본 HEAD)' },
  { name: 'out', key: 'out', env: 'SINCLAIR_AGENT_IMPACT_OUT', required: false, help: '결과 파일 (기본: 그래프 옆의 impact.json, 있으면 덮어쓴다)' },
];

export const GRAPH_IMPACT_HELP = `사용법: sinclair-agent graph-impact [옵션]

${helpTable(OPTIONS)}
  --help

바뀐 파일에서 화면에 보일 글자(문자열 리소스·문자열·시험 id)를 찾아, 그 글자가 보이는 화면을 고른다. 앱을 빌드하지 않는 어림이라 화면마다 근거를 적는다.
화면에 이을 수 없던 소스는 따로 알린다: 그것은 사람이 봐야 한다. 웹 코드는 아직 지원하지 않는다.
종료 코드: 0 분석함(확인할 화면이 없어도), 3 설정 오류·읽을 수 없는 그래프·지원하지 않는 저장소
`;

const LEVEL: Record<ImpactLevel, string> = { high: '높음', medium: '중간', low: '낮음' };
/** 화면 하나에 적는 근거의 수, 근거 하나에 적는 글자의 수. 전부는 결과 파일에 있다 */
const REASONS = 5, EVIDENCE = 4;

function basisOf(r: ImpactReason): string {
  const evidence = r.evidence.slice(0, EVIDENCE).map((e) => JSON.stringify(e)).join(', ');
  if (r.shell) return '모든 화면을 감싸는 앱 모듈의 변경';
  if (r.untouched) return `모든 화면을 감싸는 앱 모듈의 변경(바뀐 줄 밖의 글자가 이 화면에 있음: ${evidence})`;
  if (r.beside) return `바뀐 줄의 글자는 다른 화면에 있고, 이 화면에는 같은 파일의 다른 글자가 있음: ${evidence}`;
  return `근거 ${evidence}${r.weak ? '(여러 화면에 있는 단어 하나뿐)' : ''}`;
}

export function describeImpact(v: ChangeImpact, total: number): string[] {
  const lines = [`변경 ${v.base}..${v.head}: 파일 ${v.changed.length}개, 영향받는 화면 ${v.screens.length}개 / 기록된 화면 ${total}개`];
  if (v.wholeApp.length) lines.push(`빌드 설정이 바뀜: 모든 화면을 확인한다(${v.wholeApp.join(', ')})`);
  for (const s of v.screens) {
    lines.push(`[${LEVEL[s.level]}] ${s.id} ${s.title} — ${s.path.length ? `가는 길: ${s.path.join(' > ')}` : s.reachable ? '시작 화면' : '기록된 길 없음'}`);
    const shown = new Set<string>();
    for (const r of s.reasons) {
      const key = JSON.stringify([r.file, r.via]);
      if (shown.has(key) || shown.size >= REASONS) continue;
      shown.add(key);
      lines.push(`    ${LEVEL[r.level]}: ${r.file}${r.via ? ` (${r.via} 모듈을 거쳐)` : ''} — ${basisOf(r)}`);
    }
  }
  if (v.unmapped.length) lines.push(`화면에 잇지 못한 소스 ${v.unmapped.length}개(사람이 볼 것):`, ...v.unmapped.map((f) => `    ${f}`));
  if (v.ignored.length) lines.push(`앱에 들어가지 않는 변경 ${v.ignored.length}개는 뺐음(테스트·문서·CI)`);
  return lines;
}

export async function graphImpact(argv: string[], env: NodeJS.ProcessEnv, log: (line: string) => void = (l) => console.log(l)): Promise<number> {
  const parsed = parseWithTable(OPTIONS, argv, env);
  if (parsed.help) { process.stdout.write(GRAPH_IMPACT_HELP); return EXIT.ok; }
  const o = parsed.values;
  const given = path.resolve(o.graph!);
  const file = (await fs.stat(given).catch(() => undefined))?.isDirectory() ? path.join(given, 'graph.json') : given;
  const text = await fs.readFile(file, 'utf8').catch((err: unknown) => { throw new AgentConfigError(`그래프를 읽지 못함: ${err instanceof Error ? err.message : String(err)}`); });
  const read = readScreenGraph(text);
  if (!read.ok) throw new AgentConfigError(`그래프가 아님(${file}): ${read.errors.slice(0, 5).join('; ')}`);
  const out = path.resolve(o.out ?? path.join(path.dirname(file), 'impact.json'));
  if (out === file) throw new AgentConfigError('--out 은 그래프와 다른 파일이어야 함');

  let impact: ChangeImpact;
  try { impact = analyzeImpact(read.value, path.resolve(o.repo!), o.base ?? 'HEAD~1', o.head ?? 'HEAD'); } catch (err) {
    throw err instanceof ImpactError ? new AgentConfigError(err.message) : err;
  }
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, `${JSON.stringify(impact)}\n`, 'utf8');
  for (const line of describeImpact(impact, read.value.screens.length)) log(line);
  const check = screensToCheck(read.value, impact).map((s) => s.id);
  log(check.length ? `확인할 화면 ${check.length}개, 많이 걸린 것부터 → graph-tests --screens ${check.join(',')}` : '확인할 화면 없음');
  log(`저장: ${out}`);
  return EXIT.ok;
}

export const graphImpactCommand: Command = { summary: '바뀐 코드로 다시 확인할 화면을 화면 그래프에서 고른다', help: GRAPH_IMPACT_HELP, run: (argv, env) => graphImpact(argv, env) };
