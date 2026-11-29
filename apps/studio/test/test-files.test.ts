// @vitest-environment node
// 테스트 탭(studio-2 03): 메인 프로세스가 테스트 폴더(설정 testsDir) 안의 *.sinclair.ts 만 나열·읽기·쓰기·만들기·이름 바꾸기.
// 렌더러가 준 상대 경로는 폴더 밖(.., 절대 경로, 폴더 밖을 가리키는 심링크)을 가리키면 거부한다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { listTests, readTest, writeTest, createTest, renameTest, TestFileError } from '../src/main/test-files.ts';
import { MAX_EXPORT_BYTES } from '../src/shared/studio-ipc.ts';

let dir: string;
let outside: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tests-dir-'));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.mkdirSync(path.join(dir, 'shop'));
  fs.writeFileSync(path.join(dir, 'login.sinclair.ts'), '// login');
  fs.writeFileSync(path.join(dir, 'shop', 'cart.sinclair.ts'), '// cart');
  fs.writeFileSync(path.join(dir, 'notes.md'), 'x');
  fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'hidden.sinclair.ts'), '');
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });

describe('테스트 파일', () => {
  it('나열: *.sinclair.ts 만, 하위 폴더 포함, 경로순, node_modules·숨김 폴더 제외; 폴더가 없으면 빈 목록', async () => {
    expect(await listTests(dir)).toEqual(['login.sinclair.ts', 'shop/cart.sinclair.ts']);
    expect(await listTests(path.join(dir, 'none'))).toEqual([]);
  });

  it('읽기·쓰기·만들기(템플릿, 있으면 거부)·이름 바꾸기(대상이 있으면 거부)', async () => {
    expect(await readTest(dir, 'shop/cart.sinclair.ts')).toBe('// cart');
    await writeTest(dir, 'shop/cart.sinclair.ts', '// 고침');
    expect(fs.readFileSync(path.join(dir, 'shop', 'cart.sinclair.ts'), 'utf8')).toBe('// 고침');
    await createTest(dir, 'new/search.sinclair.ts', '// 새');
    expect(fs.readFileSync(path.join(dir, 'new', 'search.sinclair.ts'), 'utf8')).toBe('// 새');
    await expect(createTest(dir, 'login.sinclair.ts', '')).rejects.toThrow(TestFileError);
    await renameTest(dir, 'login.sinclair.ts', 'auth/login.sinclair.ts');
    expect(await listTests(dir)).toContain('auth/login.sinclair.ts');
    await expect(renameTest(dir, 'auth/login.sinclair.ts', 'shop/cart.sinclair.ts')).rejects.toThrow(/이미 있음/);
  });

  it.each([
    ['상위 폴더', '../x.sinclair.ts'],
    ['절대 경로', '/etc/x.sinclair.ts'],
    ['확장자가 다름', 'notes.md'],
    ['빈 이름', '.sinclair.ts'],
  ])('거부: %s', async (_, rel) => {
    await expect(readTest(dir, rel)).rejects.toThrow(TestFileError);
    await expect(writeTest(dir, rel, 'x')).rejects.toThrow(TestFileError);
  });

  it('폴더 밖을 가리키는 심링크는 따라가지 않는다', async () => {
    fs.writeFileSync(path.join(outside, 'secret.sinclair.ts'), 'secret');
    fs.symlinkSync(outside, path.join(dir, 'link'));
    await expect(readTest(dir, 'link/secret.sinclair.ts')).rejects.toThrow(/테스트 폴더 밖/);
    await expect(writeTest(dir, 'link/secret.sinclair.ts', 'x')).rejects.toThrow(/테스트 폴더 밖/);
    expect(await listTests(dir)).not.toContain('link/secret.sinclair.ts');
  });

  it('크기 상한을 넘는 내용은 쓰지 않는다', async () => {
    await expect(writeTest(dir, 'big.sinclair.ts', 'x'.repeat(MAX_EXPORT_BYTES + 1))).rejects.toThrow(/크기/);
  });
});
