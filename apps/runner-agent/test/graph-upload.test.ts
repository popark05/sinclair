// @vitest-environment node
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startControlPlane, type RunningControlPlane } from '@sinclair/control-plane';
import { graphUpload } from '../src/graph-upload.ts';
import { main } from '../src/main.ts';

const OLD = fileURLToPath(new URL('../../../packages/screen-graph/test/fixtures/shop-graph.qa-factory.json', import.meta.url));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
let cp: RunningControlPlane, url: string, dir: string;
beforeEach(async () => {
  cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'unused' });
  url = `http://127.0.0.1:${cp.server.port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-upload-'));
  fs.mkdirSync(path.join(dir, 'screens'));
  fs.copyFileSync(OLD, path.join(dir, 'graph.json'));
  for (let i = 1; i <= 10; i++) fs.writeFileSync(path.join(dir, `screens/s${i}.png`), PNG);
});
afterEach(async () => { vi.restoreAllMocks(); await cp.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const go = async (...args: string[]) => { const lines: string[] = []; const code = await graphUpload(['--control-plane', url, '--graph', dir, ...args], {}, (l) => lines.push(l)); return { code, log: lines.join('\n') }; };
const graphs = async () => (await (await fetch(`${url}/graphs`)).json()) as Array<{ graphId: string; screens: number; moves: number }>;

describe('sinclair-agent graph-upload', () => {
  it('폴더의 그래프와 그림을 올리고, 다시 올리면 없는 그림만 보낸다', async () => {
    fs.renameSync(path.join(dir, 'screens/s3.png'), path.join(dir, 'later.png'));
    const first = await go();
    expect(first.code).toBe(1); // 그림 하나가 없다
    expect(first.log).toMatch(/그림 없음 s3[\s\S]*화면 10개.*그림 9개 올림, 못 올린 그림 1개 → .*\/console\/graphs\/[0-9a-f]{12}$/);
    fs.renameSync(path.join(dir, 'later.png'), path.join(dir, 'screens/s3.png'));
    expect(await go()).toMatchObject({ code: 0, log: expect.stringContaining('그림 1개 올림') });
    const [g, ...rest] = await graphs();
    expect([g!.screens, rest.length]).toEqual([10, 0]);
    expect(((await (await fetch(`${url}/graphs/${g!.graphId}`)).json()) as { shots: string[] }).shots).toHaveLength(10);
  });

  it('그림이 아닌 파일은 빼고 알린다', async () => {
    fs.writeFileSync(path.join(dir, 'screens/s1.png'), 'not a picture');
    expect(await go()).toMatchObject({ code: 1, log: expect.stringMatching(/올리지 못함 s1: 400/) });
  });

  it('서버가 없으면 2, 읽을 수 없는 그래프는 3', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['graph-upload', '--control-plane', 'http://127.0.0.1:1', '--graph', dir], {})).toBe(2);
    expect(await main(['graph-upload', '--control-plane', url, '--graph', path.join(dir, 'none')], {})).toBe(3);
    fs.writeFileSync(path.join(dir, 'graph.json'), '{"schema":7}');
    expect(await main(['graph-upload', '--control-plane', url, '--graph', dir], {})).toBe(3);
    expect(error).toHaveBeenCalledTimes(3);
    expect(await graphs()).toEqual([]);
  });
});
