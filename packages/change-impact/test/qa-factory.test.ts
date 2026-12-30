// @vitest-environment node
// QA Factory(Python)의 영향 분석 테스트를 그대로 옮긴 것. 작은 저장소·그래프·변경과 그때 Python 이 낸 결과가 fixtures/qa-factory-cases.json 에 있고, 여기서는 진짜 git 저장소로 되살려 같은 결과가 나오는지 본다.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseChangeImpact, type ChangeImpact, type ScreenGraph } from '@sinclair/protocol';
import { readScreenGraph } from '@sinclair/screen-graph';
import { analyzeImpact, screensToCheck } from '../src/index.ts';

interface Case { name: string; repo: number; graph: number; change: Record<string, string | null>; expect: Omit<ChangeImpact, 'schema' | 'base' | 'head'> & { check: string[] } }
const data = JSON.parse(fs.readFileSync(new URL('./fixtures/qa-factory-cases.json', import.meta.url), 'utf8')) as { repos: Array<Record<string, string>>; graphs: any[]; cases: Case[] };

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const git = (dir: string, ...args: string[]): void => { execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { stdio: 'ignore' }); };
function write(dir: string, files: Record<string, string | null>): void {
  for (const [name, text] of Object.entries(files)) {
    const at = path.join(dir, name);
    if (text === null) { fs.rmSync(at); continue; }
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, text);
  }
}
const commit = (dir: string, message: string): void => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', message); };
function repoOf(files: Record<string, string>, change: Record<string, string | null>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-impact-'));
  made.push(dir);
  git(dir, 'init', '-q');
  write(dir, files); commit(dir, 'base');
  write(dir, change); commit(dir, 'change');
  return dir;
}
/** 기본값이라 적지 않은 칸을 채운다 */
function graphOf(raw: any): ScreenGraph {
  const node = { activity: '', screenshot: '', size: [0, 0], depth: 0, visits: 0, actions: [], tried: [], aliases: [], selections: [], loading: false, first_seen: 0 };
  const element = { cls: '', resource_id: '', text: '', desc: '', bounds: [0, 0, 0, 0], clickable: false, scrollable: false, editable: false, enabled: true, selected: false };
  const read = readScreenGraph(JSON.stringify({ ...raw, nodes: raw.nodes.map((n: any) => ({ ...node, ...n, elements: n.elements.map((e: any) => ({ ...element, ...e })) })) }));
  if (!read.ok) throw new Error(read.errors.join('\n'));
  return read.value;
}

describe('QA Factory 와 같은 결과', () => {
  it.each(data.cases.map((c, i) => [`${i + 1}. ${c.name}`, c] as const))('%s', (_name, c) => {
    const graph = graphOf(data.graphs[c.graph]);
    // 저장소에 없는 파일을 넘기는 경우 하나는 바뀐 파일의 목록을 따로 준다
    const got = analyzeImpact(graph, repoOf(data.repos[c.repo]!, c.change), 'HEAD~1', 'HEAD', Object.keys(c.change).length ? undefined : c.expect.changed);
    const { check, ...want } = c.expect;
    expect(got).toEqual({ schema: 'ci-1', base: 'HEAD~1', head: 'HEAD', ...want });
    expect(screensToCheck(graph, got).map((s) => s.id)).toEqual(check);
    expect(parseChangeImpact(JSON.parse(JSON.stringify(got)))).toEqual({ ok: true, value: got });
  });
});

describe('분석할 수 없는 것', () => {
  const graph = graphOf(data.graphs[0]);
  it.each([
    ['웹 저장소', { 'package.json': '{}', 'src/App.tsx': 'export {}' }, 'HEAD~1', 'HEAD', /Android\(Gradle\)도 Swift 도 아닌.*웹 코드는 아직/],
    ['없는 커밋', {}, 'nope', 'HEAD', /저장소에 없는 커밋: nope/],
    ['git 의 옵션이 될 이름', {}, '--output=x', 'HEAD', /커밋 이름이 아님/],
    ['체크아웃하지 않은 커밋', {}, 'HEAD~1', 'HEAD~1', /체크아웃하고 있지 않음/],
  ])('%s', (_n, files, base, head, want) => {
    const dir = repoOf(Object.keys(files).length ? files as Record<string, string> : data.repos[0]!, { 'a.txt': 'x' });
    expect(() => analyzeImpact(graph, dir, base, head)).toThrow(want);
    expect(fs.existsSync(path.join(dir, 'x'))).toBe(false);
  });
  it('git 저장소가 아니거나 없는 폴더', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-impact-')); made.push(dir);
    expect(() => analyzeImpact(graph, dir, 'HEAD~1', 'HEAD')).toThrow(/git 저장소가 아님/);
    expect(() => analyzeImpact(graph, path.join(dir, 'none'), 'HEAD~1', 'HEAD')).toThrow(/폴더가 없음/);
  });
});
