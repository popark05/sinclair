// CLI 엔트리: `sinclair-agent run [옵션]`. bin/sinclair-agent.mjs 가 부른다.
import { parseRunArgs, parseResumeArgs, parseDaemonArgs, parseExploreArgs, AgentConfigError, RUN_HELP, RESUME_HELP, DAEMON_HELP, EXPLORE_HELP, type DaemonCliArgs, type ResumeArgs } from './args.ts';
import { graphExploreCommand } from './graph-explore.ts';
import { graphTestsCommand } from './graph-tests.ts';
import { graphUploadCommand } from './graph-upload.ts';
import { graphImpactCommand } from './graph-impact.ts';
import { exploreOnce } from './explore.ts';
import { agentFromEnv, ModelConfigError } from '@sinclair/agent';
import { runOnce, EXIT } from './run-once.ts';
import { resumeSpool } from './spool.ts';
import { runDaemon } from './daemon.ts';
import { workerMain } from './worker.ts';
import { createSignalPolicy } from './signals.ts';
import { endProcess, killLiveRunners } from '@sinclair/device-layer';
export { endProcess };

/** 명령 하나: 자기 옵션을 읽고(잘못되면 AgentConfigError) 끝 코드를 돌려준다. 명령을 더할 때는 자기 파일에 만들고 COMMANDS 에 한 줄만 더한다 */
export interface Command { summary: string; help: string; run(argv: string[], env: NodeJS.ProcessEnv): Promise<number> }

/** 옵션을 읽어 --help 면 도움말을, 아니면 일을 */
const withArgs = <A extends object>(parse: (argv: string[], env: NodeJS.ProcessEnv) => A | { help: true }, help: string, run: (args: A, env: NodeJS.ProcessEnv) => Promise<number>) =>
  async (argv: string[], env: NodeJS.ProcessEnv): Promise<number> => {
    const args = parse(argv, env);
    if ('help' in args) { process.stdout.write(help); return EXIT.ok; }
    return run(args as A, env);
  };

async function daemon(args: DaemonCliArgs, env: NodeJS.ProcessEnv): Promise<number> {
  agentFromEnv(env); // 잘못된 SINCLAIR_AGENT_* 는 클레임 전에(워커는 같은 환경변수를 물려받는다)
  const aborter = new AbortController();
  // 첫 신호는 우아한 종료, 같은 순간의 중복 전달은 무시, 그 뒤의 신호는 강제 종료(러너만 정리하고 끝낸다). once 로 받으면 둘째 SIGTERM 에 즉사해 iOS 러너가 남았다
  const onSignal = createSignalPolicy({
    graceful: (sig) => { console.log(`${sig} 수신, 멈춤(진행 중 run 이 있으면 현재 테스트까지 마치고 나머지는 skipped, run 은 cancelled)`); aborter.abort(); },
    force: (sig) => {
      console.log(`${sig} 를 다시 받음: 정리가 끝나지 않아 강제로 끝냄(iOS 러너만 닫음)`);
      killLiveRunners();
      process.exit(143);
    },
  });
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));
  // bin 으로 띄운 데몬은 run 을 워커 프로세스로 돌린다: 같은 node·같은 플래그·같은 bin(리포 체크아웃이든 설치본이든 bin 이 알아서 고른다)
  // 디버거 플래그는 넘기지 않는다: 워커마다 같은 포트를 잡으려다 실패하거나(--inspect) 중단점에서 멈춰 start 를 못 받는다(--inspect-brk)
  const execArgv = process.execArgv.filter((a) => !/^--(inspect|debug)/.test(a));
  const workerCommand = process.argv[1] ? [process.execPath, ...execArgv, process.argv[1]] : undefined;
  const summary = await runDaemon(args, { signal: aborter.signal, ...(workerCommand ? { workerCommand } : {}) });
  console.log(`데몬 요약: run ${summary.runs.length}개 (${summary.runs.map((r) => `${r.targetId}:${r.exitCode}`).join(', ')}), resume ${summary.resumed}`);
  // 중단(cancelled)된 run 은 이 노드의 실패가 아니다: 계획된 종료·lease 상실이고, 케이스 결과는 Cycle 뷰가 blocked·대체로 드러낸다
  return summary.runs.every((r) => r.exitCode === EXIT.ok || r.exitCode === EXIT.cancelled) ? EXIT.ok : EXIT.testsFailed;
}

async function resume(args: ResumeArgs): Promise<number> {
  const result = await resumeSpool({ dir: args.spool, ...(args.controlPlane ? { controlPlane: args.controlPlane } : {}), log: (l) => console.log(l) });
  for (const w of result.warnings) console.log(`  경고: ${w}`);
  console.log(`resume: 완료 ${result.resumed.length}, 미완 ${result.pending.length} (${args.spool})`);
  return result.pending.length ? EXIT.incomplete : EXIT.ok;
}

const COMMANDS: Record<string, Command> = {
  run: { summary: 'Cycle 의 Run 하나를 이 노드에서 실행하고 control-plane 에 보고한다', help: RUN_HELP, run: withArgs(parseRunArgs, RUN_HELP, (args, env) => runOnce(args, { env })) },
  explore: { summary: '테스트 파일 없이 목표 하나로 앱을 탐색해 발견·평가를 보고한다', help: EXPLORE_HELP, run: withArgs(parseExploreArgs, EXPLORE_HELP, (args, env) => exploreOnce(args, { env })) },
  'graph-explore': graphExploreCommand,
  'graph-tests': graphTestsCommand,
  'graph-upload': graphUploadCommand,
  'graph-impact': graphImpactCommand,
  daemon: { summary: '타깃별로 대기 중인 Run 을 클레임해 실행·보고를 반복한다', help: DAEMON_HELP, run: withArgs(parseDaemonArgs, DAEMON_HELP, daemon) },
  resume: { summary: '스풀에 남은(보내지 못한) 이벤트를 이어 보낸다', help: RESUME_HELP, run: withArgs(parseResumeArgs, RESUME_HELP, resume) },
};

const HELP = `사용법: sinclair-agent <명령> [옵션]

${Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(13)}  ${c.summary}`).join('\n')}

자세한 옵션: sinclair-agent <명령> --help
`;

export async function main(argv = process.argv.slice(2), env = process.env): Promise<number> {
  const [name, ...rest] = argv;
  if (name === '__worker') return workerMain(); // 데몬이 run 마다 띄우는 숨은 명령(device-fleet 04)
  if (!name || name === '--help' || name === '-h') { process.stdout.write(HELP); return name ? EXIT.ok : EXIT.config; }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) { console.error(`모르는 명령: ${name}\n\n${HELP}`); return EXIT.config; }
  try {
    return await command.run(rest, env);
  } catch (err) {
    if (err instanceof AgentConfigError || err instanceof ModelConfigError) { console.error(`설정 오류: ${err.message}\n\n${command.help}`); return EXIT.config; }
    throw err;
  }
}
