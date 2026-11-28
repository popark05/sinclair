// @vitest-environment node
// 스모크: 실제 bin 두 개(control-plane, agent)를 자식 프로세스로 띄워 `sinclair-agent run --engine fake` 가 0 으로 끝나고 Cycle 이 채워진다.
import { describe, it, expect, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';

const CP_BIN = path.resolve(import.meta.dirname, '../../control-plane/bin/sinclair-control-plane.mjs');
const AGENT_BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
const children: ChildProcess[] = [];
afterEach(() => { for (const c of children) if (c.exitCode === null) c.kill('SIGKILL'); children.length = 0; });

function spawnBin(bin: string, args: string[]) {
  const child = spawn(process.execPath, [bin, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  child.stdout!.on('data', (d) => { out += d; }); child.stderr!.on('data', (d) => { out += d; });
  const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
  return { child, exited, output: () => out };
}

// 실제 bin 두 개(control-plane·agent)를 띄운다: 평소 7초, 전체 스위트 병렬 부하에서 30초를 넘긴 적이 있어 60초
describe('sinclair-agent bin', { timeout: 60_000 }, () => {
  it('run --engine fake 가 Run 을 등록·실행·보고하고 0 으로 끝난다', async () => {
    const cp = spawnBin(CP_BIN, ['--port', '0', '--store', 'memory']);
    const port = await new Promise<number>((resolve, reject) => {
      const check = () => { const m = /READY .*port=(\d+)/.exec(cp.output()); if (m) resolve(Number(m[1])); };
      cp.child.stdout!.on('data', check);
      setTimeout(() => reject(new Error(`control-plane READY 시간 초과: ${cp.output()}`)), 15_000).unref(); // 셸 재실행 + TS 로드 여유
    });
    const url = `http://127.0.0.1:${port}`;
    await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: 'smoke', build: 'b', targets: ['android'] }) });

    const agent = spawnBin(AGENT_BIN, ['run', '--control-plane', url, '--cycle', 'smoke', '--target', 'android', '--tests', path.resolve(import.meta.dirname, 'fixtures/only-login'), '--engine', 'fake']);
    expect(await agent.exited).toBe(0);
    expect(agent.output()).toMatch(/passed 1, failed 0/);
    const view = (await (await fetch(`${url}/cycles/smoke`)).json()) as { state: string; verdict: string };
    expect(view).toMatchObject({ state: 'finished', verdict: 'verified' });

    const bad = spawnBin(AGENT_BIN, ['run', '--cycle', 'smoke']);
    expect(await bad.exited).toBe(3);
    expect(bad.output()).toMatch(/설정 오류: --control-plane/);
    const help = spawnBin(AGENT_BIN, ['run', '--help']);
    expect(await help.exited).toBe(0);
    expect(help.output()).toContain('사용법: sinclair-agent run');
    cp.child.kill('SIGTERM');
    await cp.exited;
  }); // 셸 재실행 bin 4개(control-plane 1 + agent 3) × TS 변환 로드: describe 수준 30초

  it('리포 밖 테스트 폴더(Studio 테스트 폴더 ~/Sinclair/tests 같은)의 `@sinclair/runner` import 도 에이전트의 runner 로 풀린다(studio-console 01)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-outside-'));
    try {
      fs.writeFileSync(path.join(dir, 'outside.sinclair.ts'), "import { test } from '@sinclair/runner';\ntest('리포 밖 테스트', async ({ screen, expect }) => { await expect(screen.getByRole('button', { name: '로그인' })).toBeVisible(); });\n");
      const cp = spawnBin(CP_BIN, ['--port', '0', '--store', 'memory']);
      const port = await new Promise<number>((resolve, reject) => {
        const check = () => { const m = /READY .*port=(\d+)/.exec(cp.output()); if (m) resolve(Number(m[1])); };
        cp.child.stdout!.on('data', check);
        setTimeout(() => reject(new Error(`control-plane READY 시간 초과: ${cp.output()}`)), 15_000).unref();
      });
      const url = `http://127.0.0.1:${port}`;
      await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: 'outside', build: 'b', targets: ['android'] }) });
      const agent = spawnBin(AGENT_BIN, ['run', '--control-plane', url, '--cycle', 'outside', '--target', 'android', '--tests', dir, '--engine', 'fake']);
      expect(await agent.exited, agent.output()).toBe(0);
      expect(agent.output()).toMatch(/passed 1, failed 0/);
      cp.child.kill('SIGTERM');
      await cp.exited;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('데몬은 같은 순간 중복으로 온 SIGTERM(런처 전달 + 직접 전송)에도 우아하게 끝난다 — 둘째 신호에 정리 없이 즉사하지 않는다', async () => {
    const cp = spawnBin(CP_BIN, ['--port', '0', '--store', 'memory']);
    const port = await new Promise<number>((resolve, reject) => {
      const check = () => { const m = /READY .*port=(\d+)/.exec(cp.output()); if (m) resolve(Number(m[1])); };
      cp.child.stdout!.on('data', check);
      setTimeout(() => reject(new Error(`control-plane READY 시간 초과: ${cp.output()}`)), 15_000).unref();
    });
    const spool = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-spool-'));
    const agent = spawnBin(AGENT_BIN, ['daemon', '--control-plane', `http://127.0.0.1:${port}`, '--tests', path.resolve(import.meta.dirname, 'fixtures/only-login'), '--engine', 'fake', '--agent', 'sig-test', '--spool', spool, '--poll', '200']);
    await new Promise<void>((resolve, reject) => {
      const t0 = Date.now();
      const tick = setInterval(() => { if (/fleet 보고|후보|데몬 시작/.test(agent.output())) { clearInterval(tick); resolve(); } else if (Date.now() - t0 > 20_000) { clearInterval(tick); reject(new Error(`데몬 기동 시간 초과: ${agent.output()}`)); } }, 100);
    });
    await new Promise((r) => setTimeout(r, 500)); // 클레임 루프가 돌기 시작한 뒤
    const daemonPid = (await new Promise<string>((resolve) => { const ps = spawn('pgrep', ['-P', String(agent.child.pid)]); let o = ''; ps.stdout.on('data', (d) => { o += d; }); ps.on('close', () => resolve(o.trim().split('\n')[0] ?? '')); }));
    // 런처에도, 그 자식(데몬)에도 직접 보낸다(런처는 하나를 더 전달해 데몬은 거의 동시에 SIGTERM 을 둘 받는다)
    agent.child.kill('SIGTERM');
    if (daemonPid) process.kill(Number(daemonPid), 'SIGTERM');
    expect(await agent.exited).toBe(0);
    const out = agent.output();
    expect(out.match(/SIGTERM 수신/g)).toHaveLength(1);
    expect(out).toMatch(/데몬 종료/);
    expect(out).toMatch(/데몬 요약/);
    expect(out).not.toMatch(/다시 받음/);
  });
});
