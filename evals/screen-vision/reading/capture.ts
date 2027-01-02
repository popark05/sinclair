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
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1440 / VIEWPORT.height }), shots: Shot[] = [];
    for (const s of SCREENS) for (const lang of LANGS) {
      // 그림마다 새 페이지: 한 페이지에 거듭 넣으면 앞 화면의 const 가 남아 스크립트가 멈추고 하얀 그림이 나온다(맥에서 12장 중 11장, 2027-01-02)
      const page = await context.newPage(), errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
      await page.setContent(readingHtml(s, lang));
      const drawn = await page.evaluate('window.drawn') as { tooWide: string[]; blank: string[] } | undefined;
      if (errors.length || !drawn) throw new Error(`${s.id}.${lang} 화면을 그리지 못함: ${errors.join(', ') || '끝까지 그리지 않음'}`);
      if (drawn.blank.length) throw new Error(`${s.id}.${lang} 에 그려지지 않은 것: ${drawn.blank.join(', ')}`);
      const png = await page.screenshot(); await page.close();
      shots.push({ screen: s.id, lang, png, width: png.readUInt32BE(16), height: png.readUInt32BE(20), tooWide: drawn.tooWide });
    }
    return shots;
  } finally { await browser.close(); }
}
if (process.argv[1] && import.meta.url.endsWith('reading/capture.ts') && process.argv[1].endsWith('reading/capture.ts')) {
  const dir = process.argv[2]!; mkdirSync(dir, { recursive: true });
  const shots = await shoot(); for (const s of shots) writeFileSync(path.join(dir, `${s.screen}.${s.lang}.png`), s.png);
  console.log(`화면 ${shots.length}장 (${shots[0]!.width}x${shots[0]!.height}) → ${dir}`); const wide = shots.flatMap((s) => s.tooWide); if (wide.length) console.log('글이 칸보다 넓음:', wide.join(', '));
}
