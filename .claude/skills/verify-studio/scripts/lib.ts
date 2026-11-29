// verify-studio 스크립트들(verify.ts·verify-web.ts)이 같이 쓰는 것: 가짜 Claude API, 메모리 control-plane(Console 서빙), env 파일 읽기.
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';

/** 가짜 Claude API: 화면을 보고 아이디 입력 → 로그인 탭 → done, 판정은 "환영합니다" 가 보이면 참. userField 는 관찰 줄에서 아이디 칸을 알아보는 규칙(기기·웹의 testId 가 다르다) */
export interface FakeApi { baseURL: string; actCalls: number; judgeCalls: number; close(): Promise<void> }
export async function fakeClaudeApi(opts: { userField: RegExp }): Promise<FakeApi> {
  const api = { actCalls: 0, judgeCalls: 0 } as FakeApi;
  const textOf = (m: { content: unknown }): string => typeof m.content === 'string' ? m.content : (m.content as Array<{ type: string; text?: string; content?: unknown }>).map((b) => b.text ?? (typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? ''))).join('\n');
  const reply = (content: unknown[], stop: string) => ({ id: 'msg_verify', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 }, content });
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (body: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url?.includes('count_tokens')) return send({ input_tokens: 1 });
      const body = JSON.parse(raw) as { tools?: unknown[]; messages: Array<{ role: string; content: unknown }> };
      const screen = textOf(body.messages.at(-1)!);
      const home = screen.includes('"환영합니다"');
      if (!body.tools?.length) {
        api.judgeCalls++;
        return send(reply([{ type: 'text', text: JSON.stringify({ pass: home, reason: home ? '"환영합니다" 문구가 보인다' : '로그인 화면이다' }) }], 'end_turn'));
      }
      api.actCalls++;
      const lines = screen.split('\n');
      const last = (re: RegExp) => [...lines].reverse().find((l) => re.test(l));
      const user = last(opts.userField);
      const call = home ? { name: 'done', input: { summary: '"환영합니다" 화면이 보인다' } }
        : user && !/value="qa"/.test(user) ? { name: 'type', input: { ref: /(@\w+)/.exec(user)![1], text: 'qa' } }
        : { name: 'tap', input: { ref: /(@\w+)/.exec(last(/button "로그인"/) ?? '@e4')![1] } };
      send(reply([{ type: 'text', text: `${call.name} 한다` }, { type: 'tool_use', id: `toolu_${api.actCalls}`, ...call }], 'tool_use'));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  api.baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  api.close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });
  return api;
}

/** 리포 bin 으로 메모리 control-plane(Console 서빙). 끄기는 cleanups 에 */
export async function startVerifyControlPlane(repo: string, cleanups: Array<() => Promise<void> | void>): Promise<string> {
  const cp: ChildProcess = spawn(process.execPath, [path.join(repo, 'apps/control-plane/bin/sinclair-control-plane.mjs'), '--port', '0', '--store', 'memory', '--console-dir', path.join(repo, 'apps/console/dist')], { stdio: ['ignore', 'pipe', 'pipe'] });
  cleanups.push(() => { cp.kill('SIGTERM'); });
  let out = '';
  const port = await new Promise<number>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`control-plane READY 대기 초과: ${out}`)), 30_000);
    const on = (d: Buffer) => { out += d; const m = /READY .*port=(\d+)/.exec(out); if (m) { clearTimeout(t); resolve(Number(m[1])); } };
    cp.stdout!.on('data', on); cp.stderr!.on('data', on);
    cp.on('exit', (code) => { clearTimeout(t); reject(new Error(`control-plane 이 READY 전에 종료(code ${code}): ${out}`)); });
  });
  return `http://127.0.0.1:${port}`;
}

export function loadEnvFile(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
  return env;
}
