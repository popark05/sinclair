// 트레이스 읽기(studio-2 06): 실행 폴더(<traceDir>/<runId>, 시도 폴더들) 또는 시도 폴더 하나를 읽어 parseTrace 로 검증한 시도 목록을 준다.
// 스크린샷·트리는 고를 때 하나씩(실행 하나가 수 MB). 손잡이(handle)로 연 폴더만, 그 시도 폴더 안 파일 이름만 읽는다.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseTrace, type Trace } from '@sinclair/runner';
import type { SemanticNode } from '@sinclair/protocol';
import type { GraphShotView, TraceFileView as TraceFile } from '../shared/studio-ipc.ts';

export interface TraceAttemptView { attemptId: string; trace: Trace }
const NAME = /^[\w.-]{1,128}$/;
/** 실행 하나의 시도가 남긴 스텝 하나의 그림. 도는 중인 실행은 trace.json 이 없어 열 수 없으므로 손잡이 없이 읽는다. 남긴 것이 없으면 null */
export async function traceShot(root: string, { runId, attemptId, step }: { runId: string; attemptId: string; step: number }): Promise<GraphShotView | null> {
  if (!NAME.test(runId) || !NAME.test(attemptId) || [runId, attemptId].some((n) => n.startsWith('.'))) throw new Error('트레이스의 이름이 아님');
  const data = await fs.readFile(path.join(root, runId, attemptId, `${String(step).padStart(3, '0')}.png`)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; });
  return data ? { type: 'image/png', data: data.toString('base64') } : null;
}
/** 기억하는 손잡이 수: 트레이스를 열 때마다 늘지 않게 최근 것만(코드 리뷰 c4) — 화면은 한 번에 하나를 본다 */
export const TRACE_HANDLES = 5;

export function createTraceReader() {
  /** handle → 시도 id → 시도 폴더 */
  const opened = new Map<string, Map<string, string>>();
  const readTrace = async (dir: string): Promise<{ ok: true; trace: Trace } | { ok: false; why: string } | undefined> => {
    const text = await fs.readFile(path.join(dir, 'trace.json'), 'utf8').catch(() => undefined);
    if (text === undefined) return undefined;
    try {
      const r = parseTrace(JSON.parse(text));
      return r.ok ? { ok: true, trace: r.value } : { ok: false, why: r.errors.slice(0, 3).join('; ') };
    } catch (err) { return { ok: false, why: err instanceof Error ? err.message : String(err) }; }
  };
  return {
    async load(dir: string): Promise<{ handle: string; attempts: TraceAttemptView[]; problems: string[] }> {
      const attempts: Array<TraceAttemptView & { dir: string }> = [];
      const problems: string[] = [];
      const add = async (attemptDir: string): Promise<boolean> => {
        const r = await readTrace(attemptDir);
        if (!r) return false;
        if (r.ok) attempts.push({ attemptId: path.basename(attemptDir), trace: r.trace, dir: attemptDir });
        else problems.push(`${path.basename(attemptDir)}: ${r.why}`);
        return true;
      };
      if (!(await add(dir))) {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => undefined);
        if (!entries) throw new Error(`트레이스가 없음: ${dir}`);
        for (const e of entries) if (e.isDirectory() && NAME.test(e.name)) await add(path.join(dir, e.name));
      }
      attempts.sort((a, b) => a.trace.startedAt.localeCompare(b.trace.startedAt));
      const handle = randomUUID();
      opened.set(handle, new Map(attempts.map((a) => [a.attemptId, a.dir])));
      while (opened.size > TRACE_HANDLES) opened.delete(opened.keys().next().value!);
      return { handle, attempts: attempts.map(({ attemptId, trace }) => ({ attemptId, trace })), problems };
    },
    async file(handle: string, attemptId: string, file: string): Promise<TraceFile> {
      const dirs = opened.get(handle);
      if (!dirs) throw new Error('열린 트레이스가 아님 — 다시 연다');
      const dir = dirs.get(attemptId);
      if (!dir) throw new Error(`트레이스에 없는 시도: ${attemptId}`);
      if (!NAME.test(file) || file.startsWith('.')) throw new Error(`트레이스 파일 이름이 아님: ${file}`);
      if (file.endsWith('.png')) return { kind: 'png', data: (await fs.readFile(path.join(dir, file))).toString('base64') };
      if (file.endsWith('.tree.json')) return { kind: 'tree', root: (JSON.parse(await fs.readFile(path.join(dir, file), 'utf8')) as { root: SemanticNode }).root };
      throw new Error(`트레이스 파일 이름이 아님: ${file}`);
    },
  };
}
