// 전에 탐색한 화면 흐름에서 고른 값만 다른 화면을 묶은 사본(specs/0008 "고른 값만 다른 화면"). 원래 것은 고치지 않는다: 테스트와 세션이 그 화면들을 가리키고, 잘못 묶였으면 돌아갈 수 있어야 한다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { groupCopies } from '@sinclair/explorer';
import { readScreenGraph } from '@sinclair/screen-graph';
import { newExploreId } from './explorations.ts';
import { graphWriter } from './graph-dir.ts';
import { inside, readGraphDir } from './graph-reader.ts';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

export async function groupGraph(root: string, id: string): Promise<{ id: string }> {
  const from = path.join(root, id), found = groupCopies(await readGraphDir(from));
  if (!found) throw new Error('묶을 비슷한 화면이 없어요');
  const { graph } = found, checked = readScreenGraph(JSON.stringify(graph));
  if (!checked.ok) throw new Error(`묶은 화면 흐름이 올바르지 않음: ${checked.errors.slice(0, 3).join('; ')}`);
  const made = newExploreId(), dir = path.join(root, made), to = graphWriter(dir);
  try {
    // 그림과 로그를 먼저: 끊겨도 반쪽 기록이 목록에 나오지 않는다
    for (const file of [...graph.screens.flatMap((s) => s.screenshot ?? []), ...(graph.problems ?? []).flatMap((p) => p.log ?? [])]) {
      const data = await inside(from, file, MAX_FILE_BYTES);
      if (data) await to.saveScreenshot(file, data);
    }
    await to.save(graph);
  } catch (err) { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); throw err; }
  return { id: made };
}
