// 두 방법이 적은 것을 같은 규칙으로 채점해 나란히 보인다. 모델을 부르지 않는다.
// 사용(리포 루트): node --experimental-transform-types evals/screen-vision/reading/report.ts <mirage.json> [claude.json]
import { readFileSync } from 'node:fs';
import { score, total, type Reading } from './score.ts';
import { LANGS, SCREENS, VIEWPORT } from './screens.ts';
const med = (a: number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
for (const file of process.argv.slice(2)) {
  const { reader, readings, firstMs } = JSON.parse(readFileSync(file, 'utf8')) as { reader: string; readings: Reading[]; firstMs?: number };
  const marked = readings.map((r) => ({ r, s: score(SCREENS.find((x) => x.id === r.screen)!, r.lang, r.reads, VIEWPORT) }));
  console.log(`\n${reader}${firstMs === undefined ? '' : ` (처음 준비까지 ${firstMs}ms)`}`);
  console.table(Object.fromEntries(LANGS.map((lang) => {
    const x = marked.filter((m) => m.r.lang === lang), t = total(x.map((m) => m.s));
    // 같은 그림을 두 번 읽어 글이 모두 같은가
    const same = SCREENS.filter((s) => new Set(x.filter((m) => m.r.screen === s.id).map((m) => JSON.stringify(m.r.reads.map((q) => q.text).sort()))).size === 1).length;
    return [lang, { 버튼: `${t.buttons}/${t.buttonsOf}`, 이름표: `${t.labels}/${t.labelsOf}`, 그림버튼: `${t.icons}/${t.iconsOf}`, 잘못읽음: t.misread, 놓침: t.missed, 지어냄: t.invented, '두 번 같음': `${same}/${SCREENS.length}`, 초: med(x.map((m) => m.r.ms)) / 1000, 입력: med(x.map((m) => m.r.input ?? 0)), 출력: med(x.map((m) => m.r.output ?? 0)) }];
  })));
  for (const m of marked.filter((x) => x.r.rep === 1)) for (const [k, v] of [['잘못 읽음', m.s.misread], ['놓침', m.s.missed], ['지어냄', m.s.invented]] as const) if (v.length) console.log(`${m.r.screen}.${m.r.lang} ${k}: ${v.join(', ')}`);
}
