// 샘플 상점 설치: 시스템 adb 없이 리포의 직접 ADB(USB) 로. 데몬·Studio 가 그 기기를 쓰는 중이면 USB 를 다투니 먼저 끈다.
//   node --experimental-transform-types samples/android-bugbash/scripts/install.ts [--fixed] [--serial <시리얼>]
// 기기가 여럿이면 --serial 필수. 시리얼은 끝 4자리만 찍는다(증거 마스킹 규칙).
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Dadb } from '../../../packages/device-layer/src/index.ts';

const argv = process.argv.slice(2);
const fixed = argv.includes('--fixed');
const si = argv.indexOf('--serial');
const serial = si >= 0 ? argv[si + 1] : undefined;
const apk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', fixed ? 'shop-fixed.apk' : 'shop-defects.apk');
const mask = (s: string): string => `…${s.slice(-4)}`;

const all = await Dadb.list({ includeEmulators: false });
const picked = serial ? all.filter((d) => d.serial === serial) : all;
if (picked.length !== 1) {
  console.error(picked.length === 0 ? `기기 없음${serial ? `(${mask(serial)})` : ''}` : `기기가 ${picked.length}대 — --serial 로 고른다: ${all.map((d) => mask(d.serial)).join(', ')}`);
  process.exit(2);
}
const dadb = picked[0]!;
try {
  const r = await dadb.install(apk, '-r', '-d'); // -d: 수정판(versionCode 2) 뒤에 결함판(1)으로 되돌릴 수 있게
  if (!r.success) { console.error(`설치 실패 ${mask(dadb.serial)}: ${r.reason}`); process.exit(1); }
  console.log(`설치 ${path.basename(apk)} → ${mask(dadb.serial)}`);
} finally {
  await dadb.close();
}
