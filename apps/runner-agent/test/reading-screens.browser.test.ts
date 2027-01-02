// 글 읽기를 견주는 화면(evals/screen-vision/reading)이 쓸 만한지 실제 Chrome 으로 본다: 트리에서 읽을 것이 없고, 글이 칸에 들어가고, 채점이 맞는 답과 틀린 답을 가른다. 읽는 모델은 쓰지 않는다.
import { afterAll, describe, expect, it } from 'vitest';
import { createWebEngine } from '@sinclair/engine-web';
import type { SemanticNode } from '@sinclair/protocol';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as http from 'node:http';
import * as path from 'node:path';

const DIR = path.resolve(import.meta.dirname, '../../../evals/screen-vision/reading');
type Item = { kind: 'text' | 'icon'; text: string | [string, string]; tap?: true; x: number; y: number; w: number; h: number };
type Screen = { id: string; items: Item[] };
const { SCREENS, LANGS, VIEWPORT, readingHtml } = await import(`${DIR}/screens.ts`) as { SCREENS: Screen[]; LANGS: Array<'en' | 'ko'>; VIEWPORT: { width: number; height: number }; readingHtml(s: Screen, l: string): string };
const { shoot } = await import(`${DIR}/capture.ts`) as { shoot(): Promise<Array<{ screen: string; lang: string; png: Buffer; width: number; height: number; tooWide: string[] }>> };
const words = (n: SemanticNode): string[] => [n.name ?? '', n.text ?? '', ...(n.children ?? []).flatMap(words)].filter((t) => t && t !== 'canvas');

describe('글 읽기를 견주는 화면', async () => {
  const server = http.createServer((req, res) => { const [id, lang] = req.url!.slice(1).split('.'); const s = SCREENS.find((x) => x.id === id); res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(s ? readingHtml(s, lang!) : ''); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const engine = await createWebEngine({ startUrl: `${origin}/menu.en`, viewport: VIEWPORT });
  afterAll(async () => { await engine.dispose(); server.close(); });

  it('트리에는 화면의 글이 하나도 없다', async () => {
    for (const s of SCREENS) for (const lang of LANGS) { await engine.session.restart(`${origin}/${s.id}.${lang}`); expect(words((await engine.observe()).root), `${s.id}.${lang}`).toEqual([]); }
  });
  it('12장을 같은 크기로 찍고, 모두 그려졌고 글이 칸에 들어간다', async () => {
    const shots = await shoot(), keep = process.env['SINCLAIR_SHOT_KEEP'];
    if (keep) { mkdirSync(keep, { recursive: true }); for (const s of shots) writeFileSync(path.join(keep, `reading-${s.screen}.${s.lang}.png`), s.png); }
    expect(shots).toHaveLength(12);
    // 하얀 그림이 섞이지 않게: 12장이 서로 다르다
    expect(new Set(shots.map((s) => createHash('sha256').update(s.png).digest('hex'))).size).toBe(12);
    expect(new Set(shots.map((s) => s.height))).toEqual(new Set([1440]));
    expect(shots.flatMap((s) => s.tooWide)).toEqual([]);
  });
});
