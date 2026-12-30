import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { graphTests } from '../src/graph-tests.ts';
import { main } from '../src/main.ts';

const OLD = fileURLToPath(new URL('../../../packages/screen-graph/test/fixtures/shop-graph.qa-factory.json', import.meta.url));
let dir: string, out: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-cli-')); out = path.join(dir, 'screens'); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
const go = async (...args: string[]) => { const lines: string[] = []; const code = await graphTests(['--out', out, ...args], {}, (l) => lines.push(l)); return { code, log: lines.join('\n') }; };

describe('sinclair-agent graph-tests', () => {
  it('옛 그래프로 화면마다 파일을 만들고, 옮긴 그래프로도 같은 파일이 나온다', async () => {
    const saved = path.join(dir, 'moved/graph.json');
    const first = await go('--graph', OLD, '--save-graph', saved);
    expect(first).toMatchObject({ code: 0, log: expect.stringContaining('화면 10개 중 테스트 10개') });
    const files = fs.readdirSync(out);
    expect(files).toHaveLength(10);
    const before = files.map((f) => fs.readFileSync(path.join(out, f), 'utf8'));
    expect((await go('--graph', path.dirname(saved))).code).toBe(0); // 폴더를 주면 그 안의 graph.json
    expect(files.map((f) => fs.readFileSync(path.join(out, f), 'utf8'))).toEqual(before);
  });

  it('사람이 고친 파일은 덮어쓰지 않고, 이제 없는 화면의 옛 파일은 알리기만 한다', async () => {
    await go('--graph', OLD);
    fs.writeFileSync(path.join(out, 's2.sinclair.ts'), '// 내가 고침\n');
    fs.copyFileSync(path.join(out, 's1.sinclair.ts'), path.join(out, 's99.sinclair.ts'));
    const r = await go('--graph', OLD);
    expect(fs.readFileSync(path.join(out, 's2.sinclair.ts'), 'utf8')).toBe('// 내가 고침\n');
    expect(r.log).toContain('그대로 둠 s2.sinclair.ts');
    expect(r.log).toContain('옛 파일 s99.sinclair.ts');
    expect(fs.existsSync(path.join(out, 's99.sinclair.ts'))).toBe(true);
  });

  it('고른 화면만, 고른 시작 방법으로', async () => {
    await go('--graph', OLD, '--screens', 's1', '--start', 'restart', '--app', 'com.example.other');
    expect(fs.readdirSync(out)).toEqual(['s1.sinclair.ts']);
    expect(fs.readFileSync(path.join(out, 's1.sinclair.ts'), 'utf8')).toContain("app.restart('com.example.other');");
  });

  it('잘못된 옵션과 읽을 수 없는 그래프는 설정 오류(3)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{"schema":7}');
    for (const args of [['--graph', OLD, '--start', 'wipe'], ['--graph', OLD, '--allow', 'everything'], ['--graph', OLD, '--screens', 's77'], ['--graph', bad], ['--graph', path.join(dir, 'none.json')], ['--graph', OLD, '--save-graph', OLD], []]) {
      expect(await main(['graph-tests', '--out', out, ...args], {})).toBe(3);
    }
    expect(error).toHaveBeenCalledTimes(7);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('도움말의 명령 목록은 표에서 나온다', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await main(['--help'], {})).toBe(0);
    for (const c of ['run', 'explore', 'graph-tests', 'graph-upload', 'daemon', 'resume', 'graph-explore']) expect(String(write.mock.calls[0]![0])).toMatch(new RegExp(`^  ${c} `, 'm'));
    expect(String(write.mock.calls[0]![0])).not.toContain('__worker');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['constructor'], {})).toBe(3);
  });
});
