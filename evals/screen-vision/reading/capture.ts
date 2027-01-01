// 견줄 화면 12장을 그림으로 저장한다. 모델을 부르지 않는다. 그림 크기는 제품이 Claude 에게 보내는 것과 같다(긴 변 1440).
// 사용(리포 루트): node --experimental-transform-types evals/screen-vision/reading/capture.ts <저장 폴더(리포 밖)>
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { findBrowser, launchBrowser } from '../../../packages/engine-web/src/index.ts';
import { LANGS, readingHtml, SCREENS, VIEWPORT, type Lang } from './screens.ts';
export interface Shot { screen: string; lang: Lang; png: Buffer; width: number; height: number; tooWide: string[] }

export async function shoot(): Promise<Shot[]> {
  const choice = findBrowser(process.env); if (!choice) throw new Error('브라우저 없음');
  const browser = await launchBrowser(choice, { headless: true });
  try {
    const page = await (await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1440 / VIEWPORT.height })).newPage(), shots: Shot[] = [];
    for (const s of SCREENS) for (const lang of LANGS) {
      await page.setContent(readingHtml(s, lang));
      const png = await page.screenshot();
      shots.push({ screen: s.id, lang, png, width: png.readUInt32BE(16), height: png.readUInt32BE(20), tooWide: await page.evaluate('window.fits') as string[] });
    }
    return shots;
  } finally { await browser.close(); }
}
if (process.argv[1] && import.meta.url.endsWith('reading/capture.ts') && process.argv[1].endsWith('reading/capture.ts')) {
  const dir = process.argv[2]!; mkdirSync(dir, { recursive: true });
  const shots = await shoot(); for (const s of shots) writeFileSync(path.join(dir, `${s.screen}.${s.lang}.png`), s.png);
  console.log(`화면 ${shots.length}장 (${shots[0]!.width}x${shots[0]!.height}) → ${dir}`); const wide = shots.flatMap((s) => s.tooWide); if (wide.length) console.log('글이 칸보다 넓음:', wide.join(', '));
}
