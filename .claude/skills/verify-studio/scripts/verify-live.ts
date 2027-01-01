// verify-studio 실시간 화면 실기(live-stream 05): 빌드된 Studio 를 데몬 없이(직접 모드) 띄워 USB Android 기기를 고르고,
// 기기 패널이 실시간 화면(헬퍼 StreamServer H.264 → 작업 프로세스 로컬 스트림 → WebCodecs → canvas)으로 그리는지,
// 패널에서 홈을 누르면 그 변화가 실시간 화면에 얼마 만에 보이는지 잰다. 화면 이미지는 남기지 않는다(개인정보) — 수치만 증거로.
//   adb kill-server(시스템 adb 가 USB 를 잡지 않게) 뒤
//   node --experimental-transform-types --no-warnings .claude/skills/verify-studio/scripts/verify-live.ts [--no-build] [--model SM-N981N]
import { spawnSync } from 'node:child_process';
import { signDevElectron } from '../../../../scripts/sign-dev-electron.mjs';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const repo = path.resolve(import.meta.dirname, '../../../..');
const studioDir = path.join(repo, 'apps/studio');
const studioRequire = createRequire(path.join(studioDir, 'package.json'));
const { _electron: electron, chromium } = studioRequire('playwright-core') as typeof import('playwright-core');
const electronBin = studioRequire('electron') as unknown as string;
const argv = process.argv.slice(2);
const model = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : undefined;
/** --platform ios: iPhone(macOS 화면 캡처, JPEG). 개인 iPhone 은 읽기 전용 — 조작 지연은 재지 않는다 */
const IOS = argv.includes('--platform') && argv[argv.indexOf('--platform') + 1] === 'ios';
/** --app <Sinclair Studio.app>: 리포 대신 설치본(리포 밖 복사본)을 띄운다 — --platform ios 와 함께(LaunchServices 로 띄우는 경로) */
const installedApp = argv.includes('--app') ? path.resolve(argv[argv.indexOf('--app') + 1]!) : undefined;
const evidenceFile = path.join(repo, '.scratch/live-stream/evidence', IOS ? (installedApp ? 'verify-live-ios-installed-latest.json' : 'verify-live-ios-latest.json') : 'verify-live-android-latest.json');
const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string): void => { checks.push({ name, ok, ...(detail ? { detail } : {}) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-live-'));

async function main(): Promise<void> {
  if (installedApp && !IOS) throw new Error('--app 은 --platform ios 와 함께 쓴다');
  if (!argv.includes('--no-build') && !installedApp) {
    const b = spawnSync('pnpm', ['--filter', '@sinclair/studio', 'build'], { cwd: repo, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('Studio 빌드 실패');
  }
  const env: Record<string, string> = { ...(process.env as Record<string, string>), SINCLAIR_STUDIO_USER_DATA: path.join(tmp, 'userdata'), SINCLAIR_DEVICE_RPC_FILE: path.join(tmp, 'no-daemon.json') };
  delete env.ELECTRON_RUN_AS_NODE;
  // iPhone 화면 캡처는 macOS 카메라 권한(TCC)이다: 권한은 '책임 앱' 에 묻는데, 터미널·에이전트 데몬이 띄운 프로세스는 그쪽이 책임 앱이라 창을 못 띄운다.
  // --platform ios 는 LaunchServices(open)로 Electron 을 띄워 Electron 이 스스로 책임 앱이 되게 하고(권한 창이 Electron 에 뜬다), DevTools 포트로 붙는다
  let studio: { close(): Promise<void> } ;
  let win: import('playwright-core').Page;
  if (IOS) {
    if (!installedApp) signDevElectron(); // 서명 없는 Electron 은 카메라 권한을 묻지도 않고 거부당한다
    const port = 9300 + Math.floor(Math.random() * 500);
    const app = installedApp ?? path.resolve(electronBin, '../../..');
    const envArgs = Object.entries({ SINCLAIR_STUDIO_USER_DATA: env.SINCLAIR_STUDIO_USER_DATA!, SINCLAIR_DEVICE_RPC_FILE: env.SINCLAIR_DEVICE_RPC_FILE!, PATH: env.PATH ?? '' }).flatMap(([k, v]) => ['--env', `${k}=${v}`]);
    const opened = spawnSync('open', ['-n', '-a', app, ...envArgs, '--args', `--remote-debugging-port=${port}`, ...(installedApp ? [] : [studioDir])], { encoding: 'utf8' });
    if (opened.status !== 0) throw new Error(`open 실패: ${opened.stderr}`);
    let browser: import('playwright-core').Browser | undefined;
    for (let i = 0; i < 60 && !browser; i++) { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined); if (!browser) await new Promise((r) => setTimeout(r, 500)); }
    if (!browser) throw new Error('Studio DevTools 포트에 붙지 못함');
    const ctx = browser.contexts()[0]!;
    win = ctx.pages()[0] ?? await ctx.waitForEvent('page');
    studio = { close: async () => { await win.evaluate(() => window.close()).catch(() => {}); spawnSync('pkill', ['-f', `remote-debugging-port=${port}`]); } };
  } else {
    const e = await electron.launch({ executablePath: electronBin, args: [studioDir], cwd: studioDir, env });
    studio = e;
    win = await e.firstWindow();
  }
  try {
    await win.getByRole('region', { name: '상태' }).getByText(/연결됨$/).waitFor({ timeout: 60_000 });
    await win.getByRole('button', { name: '새로 고침' }).hover(); // 연결 방식은 '새로 고침' 의 도움말에 있다
    await win.getByText(/직접 연결됨$/).first().waitFor({ timeout: 10_000 });
    // Android 기기 고르기(툴바 라벨은 모델·끝 4자리)
    const combo = win.getByRole('combobox', { name: '기기' });
    await combo.click();
    const options = win.getByRole('option');
    await options.first().waitFor({ timeout: 60_000 });
    const labels = await options.allInnerTexts();
    const pick = labels.findIndex((l) => (model ? l.includes(model) : IOS ? /iPhone/.test(l) : /\(…\w{4}\)/.test(l) && !/iPhone|Chromium/.test(l)));
    if (pick < 0) throw new Error(`${IOS ? 'iPhone' : 'Android'} 기기가 목록에 없음: ${labels.map((l) => l.replace(/\(…\w{4}\)/, '(…)')).join(' / ')}`);
    const label = labels[pick]!.split('\n')[0]!;
    await options.nth(pick).click();
    const t0 = Date.now();
    const canvas = win.getByRole('img', { name: /^실시간 화면/ });
    await canvas.waitFor({ timeout: 60_000 }).catch(async (err: unknown) => {
      const why = await win.getByText(/실시간 화면 대신 사진으로/).first().innerText({ timeout: 1_000 }).catch(() => '(사유 표시 없음)');
      throw new Error(`실시간 화면이 뜨지 않음: ${why} (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`);
    });
    // 첫 디코드 프레임이 그려질 때까지(canvas 요소는 설정만 와도 생긴다 — 기본 300×150)
    const framesDrawn = () => canvas.evaluate((el: HTMLCanvasElement) => Number(el.dataset.frames) || 0);
    await win.waitForFunction(() => Number((document.querySelector('canvas[aria-label^="실시간 화면"]') as HTMLCanvasElement | null)?.dataset.frames) >= 1, undefined, { timeout: IOS ? 120_000 : 30_000 }); // iPhone: 처음엔 macOS 카메라 권한 창
    const firstFrameMs = Date.now() - t0;
    const fingerprint = () => canvas.evaluate((el: HTMLCanvasElement) => {
      const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
      let inked = 0, sum = 0;
      for (let i = 0; i < d.length; i += 4 * 97) { if (d[i]! > 8 || d[i + 1]! > 8 || d[i + 2]! > 8) inked++; sum = (sum * 31 + d[i]! + d[i + 1]! * 7 + d[i + 2]! * 13) >>> 0; }
      return { w: el.width, h: el.height, inked, sum, samples: Math.floor(d.length / (4 * 97)) };
    });
    const first = await fingerprint();
    check(IOS ? 'iPhone 실시간 화면: macOS 화면 캡처(JPEG)를 canvas 에 그림' : 'Android 실시간 화면: H.264 를 WebCodecs 로 디코드해 canvas 에 그림', first.w > 0 && first.inked > first.samples * 0.05, `${label.replace(/\(…\w{4}\)/, '(…)')} · 영상 ${first.w}×${first.h} · 칠한 표본 ${first.inked}/${first.samples} · 첫 프레임까지 ${firstFrameMs}ms`);
    const f0 = await framesDrawn();
    await win.waitForTimeout(2_000);
    const fps = ((await framesDrawn()) - f0) / 2;
    check(IOS ? '프레임이 이어진다(캡처 장치)' : '정지 화면에서도 프레임이 이어진다(서버가 반복)', fps >= (IOS ? 1 : 3), `${fps.toFixed(1)} fps`);
    if (!IOS) {
    // 프레임은 멈춘 화면에서 약 2초 뒤 그친다. 그래도 실시간 화면으로 남아야 한다(live-stream 07)
    await win.waitForTimeout(15_000);
    check('멈춘 화면을 15초 두어도 실시간 화면으로 남는다', (await canvas.count()) === 1 && (await win.getByText(/실시간 화면 대신 사진으로/).count()) === 0);
    // 홈 화면에서 시작(앞 화면에 무엇이 있었든)
    await win.getByRole('button', { name: '홈', exact: true }).click();
    await win.waitForTimeout(1_500);
    // 기준 그림의 표본을 페이지에 두고, 표본의 10% 넘게 40 단계 넘게 바뀌면 "바뀜"(손실 인코딩의 반복 프레임 잡음은 걸러진다)
    await canvas.evaluate((el: HTMLCanvasElement) => {
      const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
      const ref: number[] = []; for (let i = 0; i < d.length; i += 4 * 97) ref.push(d[i]! + d[i + 1]! + d[i + 2]!);
      (window as unknown as { __ref: number[] }).__ref = ref;
    });
    const noise = await canvas.evaluate(async (el: HTMLCanvasElement) => {
      await new Promise((r) => setTimeout(r, 800)); // 조작 없이 0.8초 — 잡음 수준
      const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
      const ref = (window as unknown as { __ref: number[] }).__ref; let moved = 0, k = 0;
      for (let i = 0; i < d.length; i += 4 * 97, k++) if (Math.abs(d[i]! + d[i + 1]! + d[i + 2]! - ref[k]!) > 120) moved++;
      return moved / ref.length;
    });
    // 패널에서 위로 드래그(홈 화면이면 앱 목록이 열린다 — 화면이 크게 바뀐다). 끝나면 홈으로 되돌린다
    const outer = (await canvas.boundingBox())!;
    // 화면은 비율을 지켜 가운데 맞춰 그린다: 펼친 폴더블(거의 정사각)은 위아래가 여백이라 그림이 있는 곳만 쓴다
    const px = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
    const fit = Math.min(outer.width / px.w, outer.height / px.h);
    const box = { x: outer.x + (outer.width - px.w * fit) / 2, y: outer.y + (outer.height - px.h * fit) / 2, width: px.w * fit, height: px.h * fit };
    console.log(`패널 ${Math.round(outer.width)}×${Math.round(outer.height)}, 그림 ${Math.round(box.width)}×${Math.round(box.height)}`);
    await win.mouse.move(box.x + box.width / 2, box.y + box.height * 0.85);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3, { steps: 8 });
    const t1 = Date.now();
    await win.mouse.up();
    const changed = await win.waitForFunction(() => {
      const c = document.querySelector('canvas[aria-label^="실시간 화면"]') as HTMLCanvasElement | null;
      if (!c) return false;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const ref = (window as unknown as { __ref: number[] }).__ref; let moved = 0, k = 0;
      for (let i = 0; i < d.length; i += 4 * 97, k++) if (Math.abs(d[i]! + d[i + 1]! + d[i + 2]! - ref[k]!) > 120) moved++;
      return moved / ref.length > 0.1;
    }, undefined, { timeout: 5_000, polling: 16 }).then(() => Date.now() - t1, () => -1);
    check('조작 없을 때 반복 프레임의 잡음은 작다(표본 10% 미만)', noise < 0.1, `${(noise * 100).toFixed(1)}%`);
    check('패널 조작(위로 드래그)이 실시간 화면에 곧바로(2초 안)', changed >= 0 && changed < 2_000, changed >= 0 ? `${changed}ms(놓음 → IPC → 기기 스와이프 → 화면 → 인코드 → 디코드 → canvas, 표본 10% 넘게 바뀜)` : '5초 안에 바뀌지 않음');
    await win.getByRole('button', { name: '홈', exact: true }).click(); // 되돌려 둔다
    }
    const note = await win.getByText(/실시간 화면 대신 사진으로/).count();
    check('스트림이 끊기지 않음(스냅샷으로 돌아가지 않음)', note === 0);
  } finally {
    await studio.close().catch(() => {});
  }
}

let failed = false;
try { await main(); } catch (err) { failed = true; check('중단', false, err instanceof Error ? err.message : String(err)); }
fs.rmSync(tmp, { recursive: true, force: true });
const ok = !failed && checks.every((c) => c.ok);
fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
fs.writeFileSync(evidenceFile, JSON.stringify({ skill: 'verify-studio', mode: IOS ? (installedApp ? 'live-ios-installed' : 'live-ios') : 'live-android', at: new Date().toISOString(), ok, checks }, null, 2) + '\n');
console.log(`${ok ? 'OK' : 'FAILED'} ${checks.filter((c) => c.ok).length}/${checks.length} — 증거 ${path.relative(repo, evidenceFile)}`);
process.exit(ok ? 0 : 1);
