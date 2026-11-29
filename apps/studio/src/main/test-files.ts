// 테스트 탭의 파일 접근(studio-2 03): 메인 프로세스가 테스트 폴더(설정 testsDir) 안의 *.sinclair.ts 만 다룬다.
// 렌더러가 준 경로는 믿지 않는다 — 상대 경로만, 정규화 뒤 폴더 안, 실제 경로(심링크 해석)도 폴더 안이어야 한다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { MAX_EXPORT_BYTES } from '../shared/studio-ipc.ts';

export class TestFileError extends Error { override name = 'TestFileError'; }

export const TEST_SUFFIX = '.sinclair.ts';
/** 나열에서 건너뛰는 폴더 */
const SKIP_DIRS = new Set(['node_modules']);

/** 상대 경로를 검사해 절대 경로로. 실제 경로(있는 만큼)도 폴더 안이어야 한다 */
export async function resolveInside(dir: string, rel: string): Promise<string> {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.includes('\0')) throw new TestFileError(`테스트 파일 경로가 아님: ${rel}`);
  const norm = path.normalize(rel);
  if (norm.startsWith('..') || norm.split(path.sep).includes('..')) throw new TestFileError(`테스트 폴더 밖: ${rel}`);
  if (!norm.endsWith(TEST_SUFFIX) || path.basename(norm) === TEST_SUFFIX) throw new TestFileError(`*${TEST_SUFFIX} 파일만: ${rel}`);
  const root = await fs.realpath(dir).catch(() => path.resolve(dir));
  const full = path.join(root, norm);
  // 있는 가장 가까운 조상까지 실제 경로를 따라가 폴더 안인지 본다(심링크로 밖을 가리키면 거부)
  let probe = full;
  for (;;) {
    const real = await fs.realpath(probe).catch(() => undefined);
    if (real !== undefined) {
      const rest = path.relative(probe, full);
      const target = path.join(real, rest);
      if (target !== root && !target.startsWith(root + path.sep)) throw new TestFileError(`테스트 폴더 밖: ${rel}`);
      return target;
    }
    const up = path.dirname(probe);
    if (up === probe) return full;
    probe = up;
  }
}

/** 폴더 안의 *.sinclair.ts(상대 경로, '/' 구분, 정렬). 폴더가 없으면 빈 목록. 숨김 폴더·node_modules·심링크는 건너뛴다 */
export async function listTests(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (abs: string, rel: string): Promise<void> => {
    const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(path.join(abs, e.name), r); }
      else if (e.isFile() && e.name.endsWith(TEST_SUFFIX) && e.name !== TEST_SUFFIX) out.push(r);
    }
  };
  await walk(dir, '');
  return out.sort();
}

export async function readTest(dir: string, rel: string): Promise<string> {
  return fs.readFile(await resolveInside(dir, rel), 'utf8');
}

export async function writeTest(dir: string, rel: string, content: string): Promise<void> {
  if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_EXPORT_BYTES) throw new TestFileError(`파일 크기 상한(${MAX_EXPORT_BYTES}바이트)을 넘음`);
  const full = await resolveInside(dir, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

/** 새 파일(내용은 렌더러가 준다 — 템플릿도). 이미 있으면 거부 */
export async function createTest(dir: string, rel: string, content: string): Promise<void> {
  const full = await resolveInside(dir, rel);
  if (await fs.stat(full).then(() => true, () => false)) throw new TestFileError(`이미 있음: ${rel}`);
  await writeTest(dir, rel, content);
}

export async function renameTest(dir: string, from: string, to: string): Promise<void> {
  const src = await resolveInside(dir, from);
  const dst = await resolveInside(dir, to);
  if (await fs.stat(dst).then(() => true, () => false)) throw new TestFileError(`이미 있음: ${to}`);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.rename(src, dst);
}
