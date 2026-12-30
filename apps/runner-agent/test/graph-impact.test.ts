// @vitest-environment node
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseChangeImpact } from '@sinclair/protocol';
import { graphImpact } from '../src/graph-impact.ts';
import { main } from '../src/main.ts';

/** 예시 상점(QA Factory 가 남긴 기록): s 번호와 제목은 그 그래프의 것 */
const GRAPH = path.resolve(import.meta.dirname, '../../../packages/screen-graph/test/fixtures/shop-graph.qa-factory.json');
let dir: string, repo: string, out: string;
const git = (...args: string[]): void => { execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' }); };
const write = (name: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
const commit = (): void => { git('add', '-A'); git('commit', '-q', '-m', 'x'); };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-impact-')); repo = path.join(dir, 'app'); out = path.join(dir, 'out/impact.json');
  fs.mkdirSync(repo); git('init', '-q');
  write('app/build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies { implementation(project(":orders")) }');
  write('app/src/main/kotlin/Main.kt', 'class Main');
  write('orders/build.gradle.kts', '');
  write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 내역") }');
  commit();
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
const go = async (...args: string[]) => { const lines: string[] = []; const code = await graphImpact(['--graph', GRAPH, '--repo', repo, '--out', out, ...args], {}, (l) => lines.push(l)); return { code, log: lines.join('\n') }; };

describe('sinclair-agent graph-impact', () => {
  it('바뀐 글자가 보이는 화면을 근거와 함께 고르고, 결과를 파일로 남긴다', async () => {
    write('orders/src/main/kotlin/Orders.kt', 'fun Orders() { Text("주문 내역 보기") }'); commit();
    const r = await go();
    expect(r.code).toBe(0);
    const saved = parseChangeImpact(JSON.parse(fs.readFileSync(out, 'utf8')));
    if (!saved.ok) throw new Error(saved.errors.join());
    // 그 화면과, 그리로 가는 메뉴가 있는 화면
    expect(saved.value.screens.map((s) => [s.title, s.level])).toEqual([['내 정보', 'high'], ['주문 내역', 'high']]);
    const top = saved.value.screens[1]!;
    expect(r.log).toContain(`[높음] ${top.id} 주문 내역 — 가는 길:`);
    expect(r.log).toContain('높음: orders/src/main/kotlin/Orders.kt — 근거 "주문 내역"');
    expect(r.log).toMatch(new RegExp(`graph-tests --screens ${top.id},s6$`, 'm'));
  });

  it('빌드 설정이 바뀌면 모든 화면, 문서만 바뀌면 없음, 잇지 못한 소스는 알린다', async () => {
    write('orders/build.gradle.kts', '// x'); commit();
    expect((await go()).log).toMatch(/빌드 설정이 바뀜[^]*확인할 화면 10개/);
    write('README.md', 'x'); commit();
    expect((await go()).log).toMatch(/뺐음[^]*확인할 화면 없음/);
    write('moved/Old.kt', 'class Old'); commit();
    expect((await go()).log).toMatch(/화면에 잇지 못한 소스 1개[^]*moved\/Old\.kt/);
  });

  it('지원하지 않는 저장소·없는 커밋·읽을 수 없는 그래프는 설정 오류(3)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const web = path.join(dir, 'web'); fs.mkdirSync(web); const was = repo;
    repo = web; git('init', '-q'); write('package.json', '{}'); commit(); write('a.ts', ''); commit(); repo = was;
    for (const [args, want] of [[['--repo', web], /웹 코드는 아직/], [['--repo', repo, '--base', 'nope'], /없는 커밋/], [['--repo', path.join(dir, 'none')], /폴더가 없음/], [['--repo', repo, '--graph', path.join(dir, 'none.json')], /그래프를 읽지 못함/]] as const) {
      error.mockClear();
      expect(await main(['graph-impact', '--graph', GRAPH, '--out', out, ...args], {})).toBe(3);
      expect(String(error.mock.calls[0]![0])).toMatch(want);
    }
  });
});
