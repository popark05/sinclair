// `sinclair-agent graph-upload`(spec 0009): 이 노드의 화면 그래프(graph.json 과 화면 그림)를 control-plane 에 올린다. 다시 올리면 없는 그림만 보낸다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { readScreenGraph } from '@sinclair/screen-graph';
import { AgentConfigError, helpTable, parseWithTable, type OptionSpec } from './args.ts';
import { ControlPlaneError } from './control-plane-client.ts';
import { EXIT } from './run-once.ts';
import type { Command } from './main.ts';

const OPTIONS: readonly OptionSpec[] = [
  { name: 'control-plane', key: 'controlPlane', env: 'SINCLAIR_AGENT_CONTROL_PLANE', required: true, help: 'control-plane 주소 (예: http://127.0.0.1:4780)' },
  { name: 'graph', key: 'graph', env: 'SINCLAIR_AGENT_GRAPH', required: true, help: '화면 그래프 파일, 또는 graph.json 이 있는 탐색 결과 폴더. QA Factory 의 옛 그래프도 읽는다' },
];

export const GRAPH_UPLOAD_HELP = `사용법: sinclair-agent graph-upload [옵션]

${helpTable(OPTIONS)}
  --help

올린 그래프는 Console 의 "화면 그래프" 에서 본다. graph-tests 로 만든 테스트를 Cycle 에서 돌리면 화면마다 최근 결과가 붙는다.
화면 그림과 글자, 만난 오류의 한 줄 사유는 그대로 올라가므로 개인정보가 보일 수 있다. 오류의 기록 파일(logs/)은 올리지 않는다.
종료 코드: 0 올림, 1 일부 그림을 올리지 못함, 2 서버에 닿지 않음·거부, 3 설정 오류·읽을 수 없는 그래프
`;

export async function graphUpload(argv: string[], env: NodeJS.ProcessEnv, log: (line: string) => void = (l) => console.log(l), doFetch: typeof fetch = fetch): Promise<number> {
  const parsed = parseWithTable(OPTIONS, argv, env);
  if (parsed.help) { process.stdout.write(GRAPH_UPLOAD_HELP); return EXIT.ok; }
  const base = parsed.values.controlPlane!.replace(/\/$/, '');
  const given = path.resolve(parsed.values.graph!);
  const file = (await fs.stat(given).catch(() => undefined))?.isDirectory() ? path.join(given, 'graph.json') : given;
  const text = await fs.readFile(file, 'utf8').catch((err: unknown) => { throw new AgentConfigError(`그래프를 읽지 못함: ${err instanceof Error ? err.message : String(err)}`); });
  const read = readScreenGraph(text);
  if (!read.ok) throw new AgentConfigError(`그래프가 아님(${file}): ${read.errors.slice(0, 5).join('; ')}`);

  const send = async <T>(method: string, at: string, body: string | Uint8Array<ArrayBuffer>): Promise<T> => {
    let res: Response;
    try { res = await doFetch(`${base}${at}`, { method, body }); } catch (err) { throw new ControlPlaneError(`control-plane 에 연결할 수 없음(${base}): ${err instanceof Error ? err.message : String(err)}`); }
    const answer = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new ControlPlaneError(`${res.status} ${answer.error ?? ''}`, res.status);
    return answer;
  };
  let failed = 0, sent = 0;
  try {
    const { graphId, missing } = await send<{ graphId: string; missing: string[] }>('POST', '/graphs', JSON.stringify(read.value));
    const wanted = new Set(missing);
    for (const s of read.value.screens) {
      if (!s.screenshot || !wanted.has(s.id)) continue;
      const bytes = await fs.readFile(path.join(path.dirname(file), s.screenshot)).then((b) => new Uint8Array(b), () => undefined);
      if (!bytes) { failed++; log(`  그림 없음 ${s.id}: ${s.screenshot}`); continue; }
      try { await send('PUT', `/graphs/${graphId}/screens/${s.id}`, bytes); sent++; } catch (err) {
        if (!(err instanceof ControlPlaneError) || err.status === undefined) throw err; // 끊겼으면 나머지도 안 된다
        failed++; log(`  올리지 못함 ${s.id}: ${err.message}`);
      }
    }
    log(`graph-upload: 화면 ${read.value.screens.length}개, 이동 ${read.value.moves.length}개, 그림 ${sent}개 올림${failed ? `, 못 올린 그림 ${failed}개` : ''} → ${base}/console/graphs/${graphId}`);
    return failed ? EXIT.testsFailed : EXIT.ok;
  } catch (err) {
    if (!(err instanceof ControlPlaneError)) throw err;
    console.error(`올리지 못함: ${err.message}`);
    return EXIT.blocked;
  }
}

export const graphUploadCommand: Command = { summary: '화면 그래프와 화면 그림을 control-plane 에 올린다(Console 에서 본다)', help: GRAPH_UPLOAD_HELP, run: (argv, env) => graphUpload(argv, env) };
