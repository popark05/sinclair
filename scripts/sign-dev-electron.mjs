/**
 * 개발용 Electron.app(node_modules/electron)을 ad-hoc 서명한다(ios-live 01). 배포판 Electron 은 서명이 전혀 없어 macOS 가 카메라 권한을
 * 묻지도 않고 거부하고(시스템 설정 목록에도 안 뜸) iPhone 실시간 화면이 막힌다. 이미 서명돼 있으면 하지 않는다 — pnpm install 이 새로 풀면 다시.
 * macOS 가 아니면 아무것도 하지 않는다. 사용: node scripts/sign-dev-electron.mjs  (apps/studio 의 dev 가 먼저 부른다)
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export function signDevElectron(log = console.log) {
  if (process.platform !== 'darwin') return;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const electronBin = createRequire(path.join(root, 'apps/studio/package.json'))('electron');
  const app = realpathSync(path.resolve(electronBin, '../../..'));
  if (spawnSync('codesign', ['--verify', app]).status === 0) return;
  const r = spawnSync('codesign', ['--force', '--deep', '--sign', '-', app], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`개발용 Electron ad-hoc 서명 실패: ${r.stderr}`);
  log(`[studio] 개발용 Electron ad-hoc 서명(카메라 권한용): ${path.relative(root, app)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) signDevElectron();
