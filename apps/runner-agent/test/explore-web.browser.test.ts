// @vitest-environment node
// 샘플 웹 상점(samples/web-shop, 수정판)을 실제 Chromium 으로 끝까지 돌고(spec 0008), 그 그래프로 만든 화면별 테스트가 같은 상점에서 통과하는지 본다.
// 조금 하다 멈춘 뒤 이어서 돈다. 데스크톱과 휴대폰 흉내 둘 다. 같은 상점을 흉내 낸 엔진으로 하는 확인은 packages/explorer 의 단위 테스트에 있다. 브라우저가 없으면 건너뛴다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { startControlPlane, type CycleView } from '@sinclair/control-plane';
import { findBrowser } from '@sinclair/engine-web';
import { parseScreenGraph } from '@sinclair/protocol';
import { graphExplore } from '../src/graph-explore.ts';
import { graphTests } from '../src/graph-tests.ts';

const SERVE = path.resolve(import.meta.dirname, '../../../samples/web-shop/scripts/serve.ts');
const BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
let server: ChildProcess, url: string, dir: string;

describe.skipIf(!findBrowser(process.env))('샘플 웹 상점 탐색 (실제 Chromium)', () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-explore-web-'));
    server = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', SERVE, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const base = await new Promise<string>((resolve, reject) => {
      let out = '';
      server.stdout!.on('data', (d) => { out += d; const m = /READY (\S+)/.exec(out); if (m) resolve(m[1]!); });
      server.on('exit', (c) => reject(new Error(`상점 서버 종료(code ${c})`)));
    });
    url = `${base}/fixed/`;
  });
  afterAll(() => { server.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

  it.each(['desktop', 'mobile'])('%s: 다 돌고, 만든 테스트가 같은 상점에서 모두 통과', async (view) => {
    const out = path.join(dir, view), tests = path.join(dir, `${view}-tests`), lines: string[] = [];
    const args = ['--engine', 'web', '--app', url, '--web-view', view, '--out', out, '--resume', 'on'];
    expect(await graphExplore([...args, '--steps', '6'], {}, { log: (l) => lines.push(l) }), lines.join('\n')).toBe(0);
    const code = await graphExplore(args, {}, { log: (l) => lines.push(l) }); // 브라우저를 새로 열어 이어서
    const log = lines.join('\n');
    expect(code, log).toBe(0);
    expect(log).toContain('갈 수 있는 곳을 다 돎');
    const read = parseScreenGraph(JSON.parse(fs.readFileSync(path.join(out, 'graph.json'), 'utf8')));
    if (!read.ok) throw new Error(read.errors.join('; '));
    const seen = JSON.stringify(read.value.screens.map((s) => [s.title, s.elements.map((e) => e.name ?? e.text)]));
    expect(read.value.screens, `${log}\n${seen}`).toHaveLength(3); // 상품 목록, 장바구니, 주문 완료
    for (const s of read.value.screens) expect(fs.existsSync(path.join(out, s.screenshot!)), s.id).toBe(true);

    expect(await graphTests(['--graph', out, '--out', tests], {}, (l) => lines.push(l)), lines.join('\n')).toBe(0);
    const cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' });
    try {
      const at = `http://127.0.0.1:${cp.server.port}`;
      await fetch(`${at}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: view, build: 'fixed', targets: [{ id: 'chromium', platform: 'web' }] }) });
      // 비동기 spawn: 같은 프로세스의 control-plane 이 그동안 보고를 받아야 한다
      const ran = await new Promise<string>((resolve) => {
        let text = '';
        const child = spawn(process.execPath, [BIN, 'run', '--control-plane', at, '--cycle', view, '--target', 'chromium', '--tests', tests, '--engine', 'web', '--app', url, '--web-view', view, '--cache', 'off', '--upload-artifacts', 'off', '--spool', path.join(dir, 'spool')], { stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (d) => { text += d; }); child.stderr.on('data', (d) => { text += d; });
        child.on('close', () => resolve(text));
      });
      const cycle = (await (await fetch(`${at}/cycles/${view}`)).json()) as CycleView;
      const got = Object.entries(cycle.matrix).map(([t, c]) => [t, c.chromium?.verdict ?? 'missing']);
      expect(got, `${ran}\n${log}`).toEqual(got.map(([t]) => [t, 'passed']));
      expect(got).toHaveLength(fs.readdirSync(tests).length);
    } finally { await cp.close(); }
  }, 300_000);

  it('화면은 그대로인데 난 오류(예외, 실패한 요청)와 빈 화면을 그때의 로그와 함께 그 버튼에 붙인다', async () => {
    const pages: Record<string, string> = {
      '/': `<h1>주문</h1><p>오늘의 주문입니다</p><button onclick="this.dataset.n=1">새로 고침</button><button onclick="fetch('/api/orders?token=abc123')">불러오기</button><button onclick="setTimeout(()=>{throw new TypeError('빈 장바구니')})">담기</button><a href="/empty">내역</a>`,
      '/empty': '<h1>내역</h1>',
    };
    const site = http.createServer((q, r) => { const at = new URL(q.url!, 'http://x').pathname, body = pages[at]; r.writeHead(body ? 200 : at.startsWith('/api') ? 500 : 404, { 'content-type': 'text/html; charset=utf-8' }); r.end(body ? `<!doctype html><meta charset="utf-8"><title>주문</title>${body}` : ''); });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    try {
      const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`, out = path.join(dir, 'logs-app'), lines: string[] = [];
      expect(await graphExplore(['--engine', 'web', '--app', `${base}/`, '--out', out, '--steps', '30'], {}, { log: (l) => lines.push(l) }), lines.join('\n')).toBe(0);
      const read = parseScreenGraph(JSON.parse(fs.readFileSync(path.join(out, 'graph.json'), 'utf8')));
      if (!read.ok) throw new Error(read.errors.join('; '));
      const label = (from?: string, action?: string): string | undefined => read.value.screens.find((s) => s.id === from)?.actions.find((a) => a.id === action)?.label;
      const met = read.value.problems!.map((p) => [label(p.from, p.action), p.kind, p.summary]);
      expect(met.sort(), lines.join('\n')).toEqual([['내역', 'blank', '보이는 것이 거의 없는 화면'], ['담기', 'log-error', 'TypeError: 빈 장바구니'], ['불러오기', 'log-error', `HTTP 500 GET ${base}/api/orders`]]);
      const thrown = read.value.problems!.find((p) => p.summary.startsWith('TypeError'))!;
      expect(fs.readFileSync(path.join(out, thrown.log!), 'utf8')).toMatch(/잡히지 않은 예외: TypeError: 빈 장바구니/);
      expect(JSON.stringify(read.value) + fs.readdirSync(path.join(out, 'logs')).map((f) => fs.readFileSync(path.join(out, 'logs', f), 'utf8')).join('')).not.toContain('abc123');
    } finally { site.closeAllConnections(); site.close(); }
  }, 120_000);
});
