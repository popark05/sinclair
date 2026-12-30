// scripts/check-private.mjs: 임시 git 리포에서 진짜로 돌린다. 이 파일 자신이 걸리지 않게 값은 이어 붙여 만든다.
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../scripts/check-private.mjs', import.meta.url));
let dir: string, terms: string;
const git = (...args: string[]): string => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const write = (name: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
const commit = (message: string): string => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
const check = (args: string[] = [], env: Record<string, string> = { SINCLAIR_PRIVATE_TERMS: terms }) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, SINCLAIR_PRIVATE_TERMS: '', ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
};
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-private-'));
  terms = `${dir}.terms`;
  fs.writeFileSync(terms, '# 지어낸 이름\nAcmeRover\n로버앱\n');
  git('init', '-q');
  write('readme.md', '깨끗한 글\n');
  commit('시작');
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(terms, { force: true }); });

describe('check-private', () => {
  it('깨끗하면 0', () => { expect(check()).toMatchObject({ code: 0, out: expect.stringContaining('이름 2개와 일반 규칙') }); });

  it('이름은 대소문자와 상관없이 찾고, 자리만 알린다', () => {
    write('docs/a.md', '첫 줄\nACMEROVER 화면\n');
    const r = check();
    expect(r.code).toBe(1);
    expect(r.out).toContain('docs/a.md:2: 사내 이름');
    expect(r.out.toLowerCase()).not.toContain('acmerover');
  });

  it('파일 이름에 든 이름도 찾고, 그 파일 이름은 보이지 않는다', () => {
    write('bench/acmerover.ts', '1\n');
    const r = check();
    expect(r).toMatchObject({ code: 1, out: expect.stringContaining('파일 이름에 사내 이름') });
    expect(r.out).not.toContain('acmerover');
  });

  it.each([
    ['iPhone 기기 번호', ['00008120', '-', '000A1B2C3D4E5F60'].join('')],
    ['Android 기기 번호', ['R5', 'CT', '9AB12CD'].join('')],
    ['사설망 주소', ['10.', '12.34.56'].join('')],
    ['사내 호스트', ['wiki.acme', '.corp'].join('')],
    ['메일 주소', ['someone', '@', 'acme.co.kr'].join('')],
    ['비밀 키', ['ghp', '_', 'a1'.repeat(18)].join('')],
  ])('%s 를 찾고 값은 보이지 않는다', (kind, value) => {
    write('a.txt', `x ${value} y\n`);
    const r = check();
    expect(r).toMatchObject({ code: 1, out: expect.stringContaining(`a.txt:1: ${kind}`) });
    expect(r.out).not.toContain(value);
  });

  it('예시로 쓰는 값은 걸리지 않는다', () => {
    write('a.txt', ['00008020-000000000000002E', '10.0.0.5', '192.168.0.9', '127.0.0.1', 'v110.1.2.3.4', 'a@example.com', 'noreply@anthropic.com', 'icon@2x.png', 'RECYCLERVIEW', 'R1000000000', 'obj.internal()', '@sinclair/runner'].join('\n'));
    expect(check()).toMatchObject({ code: 0 });
  });

  it('--commits 는 더한 줄과 커밋 메시지를 본다: 나중 커밋에서 지웠어도 역사에 남으므로 찾는다', () => {
    const base = git('rev-parse', 'HEAD');
    write('a.txt', '하나\n++ 로버앱 화면\n'); // '+' 를 붙이면 파일 이름 줄(+++)처럼 보이는 내용
    const first = commit('더함');
    write('a.txt', '하나\n');
    const second = commit('AcmeRover 를 지움');
    expect(check()).toMatchObject({ code: 0 });
    const r = check(['--commits', `${base}..HEAD`]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${first.slice(0, 8)} a.txt:2: 사내 이름`);
    expect(r.out).toContain(`${second.slice(0, 8)} 커밋 메시지 1째 줄: 사내 이름`);
    expect(check(['--commits', `${second}..HEAD`]).code).toBe(0);
  });

  it('목록이 없으면 일반 규칙만 봤다고 알리고, 리포 안의 .private-terms 를 쓴다', () => {
    write('a.txt', '로버앱\n');
    expect(check([], {})).toMatchObject({ code: 0, out: expect.stringContaining('일반 규칙만') });
    write('.gitignore', '.private-terms\n');
    write('.private-terms', '로버앱\n');
    expect(check([], {})).toMatchObject({ code: 1, out: expect.stringContaining('a.txt:1') });
  });

  it('검사하지 못하면 통과가 아니라 2', () => {
    expect(check(['--commits', 'none..HEAD']).code).toBe(2);
    expect(check(['--all']).code).toBe(2);
    expect(check([], { SINCLAIR_PRIVATE_TERMS: `${dir}/none` }).code).toBe(2);
  });
});
