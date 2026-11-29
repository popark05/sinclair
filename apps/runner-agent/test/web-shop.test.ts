// @vitest-environment node
// 샘플 웹 상점(samples/web-shop, spec 0004 티켓 05) 채점: 정답 테스트를 실제 Chromium 으로 두 판에 돌린다.
// 결함판은 W1~W5 실패·대조 통과, 수정판은 모두 통과 — 샘플 자체의 검증이자 웹 버그 배시의 채점표. 브라우저가 없으면 건너뛴다.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { startControlPlane, type RunningControlPlane, type CycleView } from '@sinclair/control-plane';
import { findBrowser } from '@sinclair/engine-web';

// 샘플은 워크스페이스 밖이라 테스트 파일의 '@sinclair/runner' 는 bin 의 resolve 훅으로 풀린다(리포 밖 테스트 폴더와 같은 길) — 그래서 실제 bin 으로 돌린다
const BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
const TESTS = path.resolve(import.meta.dirname, '../../../samples/web-shop/tests');
const SERVE = path.resolve(import.meta.dirname, '../../../samples/web-shop/scripts/serve.ts');
// 상점 서버는 샘플의 스크립트를 그대로 띄운다(샘플은 이 패키지 밖이라 import 하지 않는다)
let shop: { url: string; close(): Promise<void> };
async function startShop(): Promise<typeof shop> {
  const child = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', SERVE, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => { out += d; const m = /READY (\S+)/.exec(out); if (m) resolve(m[1]!); });
    child.on('exit', (c) => reject(new Error(`상점 서버 종료(code ${c})`)));
  });
  return { url, close: async () => { child.kill(); } };
}
let cp: RunningControlPlane | undefined;
let spool: string;
beforeAll(async () => { shop = await startShop(); });
afterAll(async () => { await shop.close(); });
beforeEach(async () => { cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' }); spool = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-shop-')); });
afterEach(async () => { await cp?.close(); fs.rmSync(spool, { recursive: true, force: true }); });

async function score(edition: 'defects' | 'fixed'): Promise<Record<string, string>> {
  const url = `http://127.0.0.1:${cp!.server.port}`;
  await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: edition, build: edition, targets: [{ id: 'chromium', platform: 'web' }] }) });
  let out = '';
  // 비동기 spawn: 같은 프로세스의 control-plane 이 그동안 보고를 받아야 한다
  await new Promise<void>((resolve) => {
    const child = spawn(process.execPath, [BIN, 'run', '--control-plane', url, '--cycle', edition, '--target', 'chromium', '--tests', TESTS, '--engine', 'web', '--app', `${shop.url}/${edition}/`, '--cache', 'off', '--upload-artifacts', 'off', '--spool', spool], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', () => resolve());
  });
  const v = (await (await fetch(`${url}/cycles/${edition}`)).json()) as CycleView;
  const got = Object.fromEntries(Object.entries(v.matrix).map(([t, c]) => [t.replace(/^.* > /, ''), c.chromium?.verdict ?? 'missing']));
  if (Object.values(got).length !== 7) console.log(out);
  return got;
}

describe.skipIf(!findBrowser(process.env))('샘플 웹 상점 정답 테스트 (실제 Chromium)', () => {
  it('결함판: W1~W5 실패, 대조 2개 통과', async () => {
    const got = await score('defects');
    expect(Object.keys(got)).toHaveLength(7);
    for (const [t, v] of Object.entries(got)) expect([t, v]).toEqual([t, /^W\d /.test(t) ? 'failed' : 'passed']);
  }, 180_000);

  it('수정판: 7개 모두 통과', async () => {
    const got = await score('fixed');
    expect(Object.keys(got)).toHaveLength(7);
    for (const [t, v] of Object.entries(got)) expect([t, v]).toEqual([t, 'passed']);
  }, 180_000);
});
