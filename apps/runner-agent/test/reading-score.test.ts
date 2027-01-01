import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
const DIR = path.resolve(import.meta.dirname, '../../../evals/screen-vision/reading');
type Item = { kind: 'text' | 'icon'; text: string | [string, string]; tap?: true; x: number; y: number; w: number; h: number };
type Screen = { id: string; items: Item[] };
type Read = { kind: 'text' | 'icon'; text: string; x: number; y: number };
type Total = { buttons: number; buttonsOf: number; labels: number; labelsOf: number; icons: number; iconsOf: number; misread: number; missed: number; invented: number };
const { SCREENS, LANGS, VIEWPORT, say } = await import(`${DIR}/screens.ts`) as { SCREENS: Screen[]; LANGS: Array<'en' | 'ko'>; VIEWPORT: { width: number; height: number }; say(t: Item['text'], l: string): string };
const { score, total } = await import(`${DIR}/score.ts`) as { score(s: Screen, l: string, r: Read[], v: typeof VIEWPORT): unknown; total(all: unknown[]): Total };
const read = (i: Item, lang: string): Read => ({ kind: i.kind, text: say(i.text, lang), x: (i.x + i.w / 2) / VIEWPORT.width, y: (i.y + i.h / 2) / VIEWPORT.height });
const run = (lang: string, f: (s: Screen) => Read[]): Total => total(SCREENS.map((s) => score(s, lang, f(s), VIEWPORT)));

describe('글 읽기 채점', () => {
  it.each(LANGS)('%s: 모두 맞게 읽으면 만점이고 지어낸 것이 없다', (lang) => {
    const t = run(lang, (s) => s.items.map((i) => read(i, lang)));
    expect([t.buttons, t.labels, t.icons]).toEqual([t.buttonsOf, t.labelsOf, t.iconsOf]);
    expect([t.misread, t.missed, t.invented]).toEqual([0, 0, 0]);
  });
  it.each(LANGS)('%s: 글만 읽으면 그림 버튼은 모두 놓친다', (lang) => {
    const t = run(lang, (s) => s.items.filter((i) => i.kind === 'text').map((i) => read(i, lang)));
    expect([t.buttons, t.labels, t.icons]).toEqual([t.buttonsOf, t.labelsOf, 0]);
  });
  it('글이 맞아도 자리가 틀리면 찾은 것이 아니고, 글자가 틀리면 잘못 읽음이다', () => {
    const menu = SCREENS.find((s) => s.id === 'menu')!, quit = menu.items.find((i) => say(i.text, 'en') === 'Quit')!;
    expect(total([score(menu, 'en', [{ ...read(quit, 'en'), x: 0.02 }], VIEWPORT)])).toMatchObject({ buttons: 0, misread: 0, invented: 1 });
    expect(total([score(menu, 'en', [{ ...read(quit, 'en'), text: 'Ouit' }], VIEWPORT)])).toMatchObject({ buttons: 0, misread: 1, invented: 0 });
    expect(total([score(menu, 'en', [{ ...read(quit, 'en'), text: ' QUIT. ' }], VIEWPORT)])).toMatchObject({ buttons: 1, misread: 0 });
  });
});
