// 앱 저장소 읽기: 작업 폴더의 파일(지금 모습)과 git(바뀐 것·바뀌기 전 모습). 고치지 않는다.
// 경로는 모두 저장소 기준 '/' 상대 경로이고 '' 는 저장소 자신이다. 심볼릭 링크는 따라가지 않는다(저장소 밖을 읽지 않고, 고리에 빠지지 않게).
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { byCodePoint } from './text.ts';

/** 분석할 수 없는 까닭(없는 커밋, git 저장소가 아님, 지원하지 않는 저장소). 쓰는 사람에게 그대로 보인다 */
export class ImpactError extends Error {
  constructor(message: string) { super(message); this.name = 'ImpactError'; }
}

export interface RepoCommit { id: string; subject: string; /** 커밋한 때(ISO 8601) */ at: string }

export const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);
export const inside = (folder: string, file: string): boolean => file !== folder && (folder === '' || file.startsWith(`${folder}/`));
export const partsOf = (file: string): string[] => (file ? file.split('/') : []);
export const nameOf = (file: string): string => file.slice(file.lastIndexOf('/') + 1);
/** folder 를 떼어 낸 경로의 조각들 */
export const partsIn = (folder: string, file: string): string[] => partsOf(folder ? file.slice(folder.length + 1) : file);

const decode = (b: Uint8Array): string => Buffer.from(b).toString('utf8').replaceAll('\r\n', '\n');

export class Repo {
  private readonly listed = new Map<string, { dirs: string[]; files: string[] }>();
  readonly root: string;
  constructor(root: string) {
    this.root = root;
    if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new ImpactError(`앱 저장소 폴더가 없음: ${root}`);
  }

  private list(folder: string): { dirs: string[]; files: string[] } {
    let found = this.listed.get(folder);
    if (!found) {
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(path.join(this.root, folder), { withFileTypes: true }); } catch { /* 없거나 읽을 수 없는 폴더 */ }
      entries.sort((a, b) => byCodePoint(a.name, b.name));
      found = { dirs: entries.filter((e) => e.isDirectory()).map((e) => join(folder, e.name)), files: entries.filter((e) => e.isFile()).map((e) => join(folder, e.name)) };
      this.listed.set(folder, found);
    }
    return found;
  }
  dirs(folder: string): readonly string[] { return this.list(folder).dirs; }
  files(folder: string): readonly string[] { return this.list(folder).files; }
  isDir(folder: string): boolean { return fs.lstatSync(path.join(this.root, folder), { throwIfNoEntry: false })?.isDirectory() === true; }

  /** 폴더 아래의 모든 파일. enter 가 false 인 폴더에는 들어가지 않는다 */
  *walk(folder: string, enter: (dir: string) => boolean = () => true): Generator<string> {
    yield* this.files(folder);
    for (const d of this.dirs(folder)) if (enter(d)) yield* this.walk(d, enter);
  }

  /** 지금 내용. 파일이 아니면 undefined */
  read(file: string): string | undefined {
    const at = path.join(this.root, file);
    return fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() ? decode(fs.readFileSync(at)) : undefined;
  }

  private git(...args: string[]): Buffer | undefined {
    try {
      return execFileSync('git', ['--literal-pathspecs', '-c', 'core.quotepath=off', '-C', this.root, ...args], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ImpactError('git 을 찾을 수 없음');
      return undefined;
    }
  }

  /** 커밋 이름 → 해시. '-' 로 시작하는 것은 git 의 옵션이 되므로 받지 않는다 */
  commit(revision: string): string {
    if (!revision || revision.startsWith('-')) throw new ImpactError(`커밋 이름이 아님: ${revision || '(빈 글)'}`);
    const hash = this.git('rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`)?.toString('ascii').trim();
    if (!hash) throw new ImpactError(this.git('rev-parse', '--git-dir') ? `저장소에 없는 커밋: ${revision}` : `git 저장소가 아님: ${this.root}`);
    return hash;
  }

  /** 커밋들, 최근 것부터. args 는 우리가 정한 것만(쓰는 사람의 글을 넣지 않는다) */
  private commits(...args: string[]): RepoCommit[] {
    const out = this.git('log', '--no-show-signature', '-z', '--format=%H%x00%s%x00%cI', ...args, 'HEAD', '--')?.toString('utf8').split('\0') ?? [];
    return Array.from({ length: Math.floor(out.length / 3) }, (_, i) => ({ id: out[i * 3]!, subject: out[i * 3 + 1]!, at: out[i * 3 + 2]! }));
  }
  recent(max: number): RepoCommit[] { return this.commits(`--max-count=${max}`); }
  /** 그때까지의 마지막 커밋 */
  lastBefore(at: Date): RepoCommit | undefined { return this.commits('--max-count=1', `--before=${at.toISOString()}`)[0]; }
  /** 지금 브랜치. 브랜치가 아닌 커밋에 있으면 undefined */
  branch(): string | undefined { return this.git('symbolic-ref', '--quiet', '--short', 'HEAD')?.toString('utf8').trim() || undefined; }
  /** 커밋하지 않은 변경이 있는가(이 폴더 안에서) */
  dirty(): boolean { return !!this.git('status', '--porcelain', '--untracked-files=no', '--', '.')?.length; }

  // 저장소의 한 폴더(모노레포의 앱)를 줘도 되게 --relative 로 그 안만 본다. 쓰는 사람의 색·외부 비교 도구 설정은 타지 않는다
  changedFiles(base: string, head: string): string[] {
    const out = this.git('diff', '--no-ext-diff', '--relative', '--name-only', '-z', `${base}..${head}`);
    if (!out) throw new ImpactError(`두 커밋을 견주지 못함: ${base}..${head}`);
    return out.toString('utf8').split('\0').filter(Boolean);
  }
  /** 더하거나 뺀 줄들. 알 수 없으면(그 파일의 차이가 없음) undefined */
  changedLines(base: string, head: string, file: string): string | undefined {
    const out = this.git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--relative', '-U0', `${base}..${head}`, '--', file);
    // 글자로 볼 수 있는 모든 줄바꿈에서 나눈다
    // eslint-disable-next-line no-control-regex
    const lines = out ? decode(out).split(/[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).filter((l) => /^[+-]/.test(l) && !l.startsWith('+++') && !l.startsWith('---')).map((l) => l.slice(1)) : [];
    return lines.length ? lines.join('\n') : undefined;
  }
  /** 그 커밋에서의 내용. 없었으면 빈 글 */
  readAt(commit: string, file: string): string { const out = this.git('show', '--no-textconv', `${commit}:./${file}`); return out ? decode(out) : ''; }
}
