// 폰 하나의 USB 호출이 돌아오지 않아도 나머지는 계속된다: 다른 폰, 포트, SIGTERM 에 끝나기.
// 맥에서 데몬의 메인 스레드가 node-usb 의 동기 호출 안에서 멈춰 포트 셋이 모두 답하지 않고 SIGTERM 도 듣지 않았다(2027-01-02).
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import * as path from 'node:path';
import type { DeviceInfo } from '../src/backend.ts';

const children: ChildProcess[] = [];
afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL'); });

async function serve(stuckAt: string) {
  const child = spawn(process.execPath, ['--no-warnings', '--experimental-transform-types', path.join(import.meta.dirname, 'fixtures', 'usb-stuck-server.ts'), stuckAt], { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '', err = '';
  child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
  const ready = new Promise<{ port: number; token: string }>((resolve, reject) => {
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); if (out.includes('\n')) resolve(JSON.parse(out.split('\n')[0]!) as { port: number; token: string }); });
    child.on('exit', (code) => reject(new Error(`서버가 끝남(${code}): ${err}`)));
  });
  const { port, token } = await ready;
  const call = async (method: string, params: object): Promise<unknown> => {
    const res = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(4_000) });
    const body = await res.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const states = async (): Promise<Record<string, string>> => Object.fromEntries((await call('devices.list', {}) as DeviceInfo[]).map((d) => [d.id, d.state]));
  return { child, call, states, log: () => err };
}

describe('USB 호출이 돌아오지 않는 폰', () => {
  for (const [stuckAt, named] of [['describe', /controlTransferIn/], ['open', /open/], ['claimInterface', /claimInterface/]] as const) {
    it(`${stuckAt}: 다른 폰과 포트는 계속되고, 기록에 걸린 호출이 남고, SIGTERM 에 끝난다`, async () => {
      const { child, call, states, log } = await serve(stuckAt);
      await expect.poll(async () => (await states())['GOOD'], { timeout: 8_000, interval: 200 }).toBe('device');
      expect(await call('device.info', { deviceId: 'GOOD' })).toMatchObject({ id: 'GOOD', state: 'device' });
      expect((await states())['STUCK']).not.toBe('device');
      await expect.poll(log, { timeout: 8_000, interval: 200 }).toMatch(named);
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      expect(await Promise.race([exited, new Promise((r) => setTimeout(() => r('SIGTERM 에 끝나지 않음'), 8_000))])).toEqual([0, null]);
    }, 30_000);
  }

  for (const stuckAt of ['releaseInterface', 'close'] as const) {
    it(`${stuckAt}: 놓지 못해도 SIGTERM 에 끝난다`, async () => {
      const { child, states, log } = await serve(stuckAt);
      // close 는 기기 정보를 읽은 뒤에도 부른다: 그때 걸려도 폰은 목록에 있다
      await expect.poll(async () => (await states())['GOOD'], { timeout: 8_000, interval: 200 }).toBe('device');
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      expect(await Promise.race([exited, new Promise((r) => setTimeout(() => r('SIGTERM 에 끝나지 않음'), 8_000))])).toEqual([0, null]);
      expect(log()).toMatch(new RegExp(stuckAt));
    }, 30_000);
  }
});
