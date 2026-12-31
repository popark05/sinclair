// 그래프 폴더에 쓰기: 탐색과 세션이 같은 모양(graph.json, screens/, logs/)으로 남긴다.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ScreenGraph } from '@sinclair/protocol';

export function graphWriter(dir: string) {
  const file = path.join(dir, 'graph.json');
  const put = async (to: string, data: string | Uint8Array): Promise<void> => { await fs.mkdir(path.dirname(path.join(dir, to)), { recursive: true }); await fs.writeFile(path.join(dir, to), data); };
  return {
    /** 쓰다가 끊겨도 앞의 그래프가 남게 옆에 쓰고 바꾼다 */
    save: async (g: ScreenGraph): Promise<void> => { await put('graph.json.tmp', `${JSON.stringify(g)}\n`); await fs.rename(`${file}.tmp`, file); },
    saveScreenshot: (to: string, png: Uint8Array): Promise<void> => put(to, png),
    saveLog: (to: string, text: string): Promise<void> => put(to, text),
  };
}
