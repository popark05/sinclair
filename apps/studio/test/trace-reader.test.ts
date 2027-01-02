// @vitest-environment node
// 트레이스 읽기(studio-2 06): 작업 프로세스가 실행의 트레이스 폴더를 읽어(parseTrace 로 검증) 시도 목록을 주고, 스크린샷·트리는 하나씩.
// 파일 이름은 그 시도 폴더 안의 것만(경로 탈출 거부), 깨진 trace.json 은 사유와 함께 건너뛴다.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { runTests } from '@sinclair/runner';
import { createTraceReader, traceShot, TRACE_HANDLES } from '../src/worker/trace-reader.ts';

vi.setConfig({ testTimeout: 30_000 });
let root: string;
let runId: string;
beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-root-'));
  const r = await runTests([path.resolve(import.meta.dirname, 'fixtures/two.sinclair.ts')], { engine: new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) }), timeoutMs: 300, trace: { dir: root, mode: 'on' } });
  runId = r.runId;
});
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('createTraceReader', () => {
  it('실행 하나: 시도마다 trace(시작 순), 그리고 스크린샷(base64)·트리를 하나씩', async () => {
    const reader = createTraceReader();
    const r = await reader.load(path.join(root, runId));
    expect(r.attempts.map((a) => [a.trace.testId, a.trace.result])).toEqual([['로그인하면 환영 문구', 'passed'], ['없는 문구', 'failed']]);
    const step = r.attempts[0]!.trace.steps[0]!;
    const png = await reader.file(r.handle, r.attempts[0]!.attemptId, step.screenshot!);
    expect(png).toMatchObject({ kind: 'png', data: expect.any(String) });
    const tree = await reader.file(r.handle, r.attempts[0]!.attemptId, step.tree!);
    expect(tree).toMatchObject({ kind: 'tree', root: { role: 'root' } });
  });

  it('경로 탈출·모르는 손잡이·없는 시도는 거부', async () => {
    const reader = createTraceReader();
    const r = await reader.load(path.join(root, runId));
    const a = r.attempts[0]!.attemptId;
    await expect(reader.file(r.handle, a, '../trace.json')).rejects.toThrow(/파일 이름/);
    await expect(reader.file('nope', a, '000.png')).rejects.toThrow(/트레이스/);
    await expect(reader.file(r.handle, '../x', '000.png')).rejects.toThrow(/시도/);
  });

  it('시도 폴더 하나를 직접 열어도 되고, 깨진 trace.json 은 사유로 남기고 건너뛴다', async () => {
    const reader = createTraceReader();
    const attempt = fs.readdirSync(path.join(root, runId))[0]!;
    expect((await reader.load(path.join(root, runId, attempt))).attempts).toHaveLength(1);
    const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-broken-'));
    fs.mkdirSync(path.join(broken, 'a1'));
    fs.writeFileSync(path.join(broken, 'a1', 'trace.json'), JSON.stringify({ schema: 99 }));
    const r = await reader.load(broken);
    expect(r.attempts).toEqual([]);
    expect(r.problems.join('\n')).toMatch(/a1/);
    await expect(reader.load(path.join(os.tmpdir(), 'no-such-trace-dir'))).rejects.toThrow(/트레이스가 없음/);
    fs.rmSync(broken, { recursive: true, force: true });
  });

  it('스텝 하나의 그림은 trace.json 이 없어도(도는 중) 읽는다. 남긴 것이 없으면 null, 이름이 아닌 것은 거부', async () => {
    const attemptId = fs.readdirSync(path.join(root, runId))[0]!, live = path.join(root, 'live');
    fs.cpSync(path.join(root, runId, attemptId), path.join(live, 'a1'), { recursive: true });
    fs.rmSync(path.join(live, 'a1', 'trace.json'));
    expect(await traceShot(root, { runId: 'live', attemptId: 'a1', step: 0 })).toEqual({ type: 'image/png', data: fs.readFileSync(path.join(live, 'a1', '000.png')).toString('base64') });
    expect(await traceShot(root, { runId: 'live', attemptId: 'a1', step: 99 })).toBeNull();
    await expect(traceShot(root, { runId: '..', attemptId: 'a1', step: 0 })).rejects.toThrow(/이름/);
    fs.rmSync(live, { recursive: true, force: true });
  });

  // 코드 리뷰 c4: 연 손잡이가 지워지지 않고 쌓였다 — 최근 것만 둔다
  it('손잡이는 최근 TRACE_HANDLES 개만: 오래된 것은 다시 열라고 한다', async () => {
    const reader = createTraceReader();
    const first = await reader.load(path.join(root, runId));
    for (let i = 0; i < TRACE_HANDLES; i++) await reader.load(path.join(root, runId));
    const last = await reader.load(path.join(root, runId));
    const a = last.attempts[0]!;
    await expect(reader.file(first.handle, a.attemptId, a.trace.steps[0]!.tree!)).rejects.toThrow(/다시 연다/);
    await expect(reader.file(last.handle, a.attemptId, a.trace.steps[0]!.tree!)).resolves.toMatchObject({ kind: 'tree' });
  });
});

