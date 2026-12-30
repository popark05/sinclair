// @vitest-environment node
/**
 * 실기기(opt-in): 스크린샷 비교(spec 0006)를 휴대폰의 브라우저로 연 샘플 웹 상점에서 확인한다. 기기의 설정은 바꾸지 않는다.
 *   iPhone:  SINCLAIR_TEST_IOS=1 npx vitest run apps/runner-agent/test/screenshot.device.test.ts      (Mac, Safari)
 *   시뮬레이터: SINCLAIR_TEST_SIMULATOR=1 npx vitest run apps/runner-agent/test/screenshot.device.test.ts  (Mac, Safari. 꽂힌 폰은 열지 않는다)
 *   Android: SINCLAIR_TEST_USB=1 npx vitest run apps/runner-agent/test/screenshot.device.test.ts      (Chrome)
 * 전제: 잠금 해제, 이 컴퓨터와 같은 Wi-Fi(페이지를 이 컴퓨터가 준다), 브라우저의 첫 실행 안내를 끝내 둠. 같은 종류가 여러 대면 1 대신 기기 id.
 * - iPhone: 서명한 러너 빌드가 있어야 한다(packages/device-layer/ios-runner/README.md, SINCLAIR_IOS_XCTESTRUN). Android USB 는 열지 않아 꽂아 둔 Android 폰을 건드리지 않는다.
 * - Android: 꽂힌 모든 Android 폰을 열고 헬퍼를 설치한다. 그 폰을 쓰는 다른 작업이 없을 때만 돌린다(adb 서버가 떠 있으면 USB 를 다툰다).
 * 주소를 잘못 고르면 SINCLAIR_TEST_HOST=<이 컴퓨터의 주소>. 그림은 이 폴더 아래 임시 폴더에만 두고 끝나면 지운다.
 * 그림을 보려면 SINCLAIR_SHOT_KEEP=<폴더>.
 * 1) 요소(웹 화면) 20번 + 화면 전체 21번(3초 간격이라 시계가 바뀐다) 2) 다시 열어 20번 3) 버튼 바탕색만 바꾼 페이지는 버튼 넓이만큼 달라 실패해야 한다.
 * iPhone 은 Safari 의 도구 막대가 웹 화면 위에 떠 있어 화면 아래 12% 를 덮는다.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAndroidBackend, createDeviceServer, createIosBackend, devicectlApps, devicectlLocked, iosLauncherFromEnv, iosSimulatorsFromEnv, type DeviceBackend } from '@sinclair/device-layer';
import { createMobileEngine, rpcOverDispatcher } from '@sinclair/engine-mobile';
import { runTests } from '@sinclair/runner';
import { defaultHelperCacheDir } from '../src/args.ts';
import { resolveHelperApk } from '../src/helper-apk.ts';

const PAGE = fs.readFileSync(path.resolve(import.meta.dirname, '../../../samples/web-shop/site/index.html'), 'utf8');
const TIMES = 20;
/** 바탕색만 바꾸려고 글자·테두리를 정해 둔다: 바탕색을 주면 브라우저가 버튼의 기본 모양을 버려 다른 것까지 바뀐다 */
const GRAY = '#e9e9ea', PINK = '#f5d0d0';
/** 버튼 넷의 바탕이 달라진 픽셀 수의 하한(iPhone 11 에서 버튼 넓이는 4,600픽셀쯤) */
const MIN_CHANGED = 2_000;
const APPROVAL_WAIT_MS = 60_000;
/** 새 시뮬레이터에서 Safari 가 처음 뜨는 시간의 상한 */
const FIRST_OPEN_MS = 60_000;
type Closable = DeviceBackend & { close(): Promise<void> };

function openIphone(): Closable {
  const apps = devicectlApps();
  return createIosBackend({ launcher: iosLauncherFromEnv(process.env, { log: console.log }).launcher, appInstalled: apps.installed, installedApps: apps.list, locked: devicectlLocked() });
}
const openSimulator = (): Closable => createIosBackend({ usbmux: false, simulators: iosSimulatorsFromEnv(process.env, { log: console.log }) });
async function openAndroid(): Promise<Closable> {
  const apk = await resolveHelperApk({ env: process.env, cacheDir: defaultHelperCacheDir(process.env), log: console.log });
  return createAndroidBackend({ dadb: { includeEmulators: false, authTimeoutMs: APPROVAL_WAIT_MS }, probeWaitMs: APPROVAL_WAIT_MS, helperApkPath: apk.path });
}
const PHONES = [
  { name: 'iPhone', target: process.env.SINCLAIR_TEST_IOS, appId: 'com.apple.mobilesafari', open: openIphone },
  { name: '시뮬레이터', target: process.env.SINCLAIR_TEST_SIMULATOR, appId: 'com.apple.mobilesafari', open: openSimulator },
  { name: 'Android', target: process.env.SINCLAIR_TEST_USB, appId: 'com.android.chrome', open: openAndroid },
];
const lanAddress = (): string | undefined => process.env.SINCLAIR_TEST_HOST ?? Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

/** 고를 기기 하나. 여러 대인데 정하지 않았으면 아무거나 쓰지 않는다 */
async function pickDevice(backend: DeviceBackend, target: string): Promise<string> {
  let ids: string[] = [];
  for (let i = 0; i < 10 && !ids.length; i++) { if (i) await new Promise((r) => setTimeout(r, 1000)); ids = (await backend.listDevices()).map((d) => d.id); }
  if (target !== '1') { if (!ids.includes(target)) throw new Error('지정한 기기가 목록에 없음'); return target; }
  if (ids.length !== 1) throw new Error(ids.length ? `기기가 ${ids.length}대: 1 대신 기기 id 를 준다` : '꽂힌 기기가 없음');
  return ids[0]!;
}

describe.each(PHONES)('실기기 toHaveScreenshot · $name', ({ name, target, appId, open }) => {
  it.skipIf(!target)(`그대로면 ${TIMES}번 이어서 통과하고, 버튼 색 하나를 바꾸면 실패한다`, async () => {
    const host = name === '시뮬레이터' ? '127.0.0.1' : lanAddress();
    if (!host) throw new Error('이 컴퓨터의 Wi-Fi 주소를 찾지 못함: SINCLAIR_TEST_HOST 로 준다');
    let buttonColor = GRAY;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(PAGE.replace('</style>', `button { background: ${buttonColor}; color: #000; border: 1px solid #999; }</style>`));
    });
    await new Promise<void>((r) => server.listen(0, '0.0.0.0', r));
    const page = `http://${host}:${(server.address() as AddressInfo).port}/fixed/`;
    const work = fs.mkdtempSync(path.join(import.meta.dirname, 'fixtures', 'tmp-shot-phone-'));
    const file = path.join(work, 'phone.sinclair.ts');
    const writeTest = (page_: string, floating: string) => fs.writeFileSync(file, `import { test } from '@sinclair/runner';
test('샘플 상점', async ({ app, screen, expect }) => {
  await app.openUrl(${JSON.stringify(page_)});
  await expect(screen.getByText('사과').first(), { timeoutMs: 30000 }).toBeVisible();
  for (let i = 0; i < ${TIMES}; i++) await expect(screen.getByRole('webview').first()).toHaveScreenshot('page', ${floating});
  if (process.env.SINCLAIR_SHOT_WHOLE) for (let i = 0; i <= ${TIMES}; i++) {
    await expect(screen).toHaveScreenshot('screen');
    await new Promise((r) => setTimeout(r, Number(process.env.SINCLAIR_SHOT_GAP_MS ?? 3000)));
  }
});
`);
    let backend: Closable | undefined;
    try {
      backend = await open();
      const deviceId = await pickDevice(backend, target!);
      const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId });
      if (backend.platform === 'android') await backend.keys(deviceId, ['KEYCODE_WAKEUP']);
      const ui = await backend.systemUi?.(deviceId);
      if (!ui) throw new Error('이 기기의 화면 크기와 막대를 읽지 못함');
      const top = Math.round(ui.screen.height * 0.88);
      writeTest(page, name !== 'Android' ? JSON.stringify({ maskRegions: [{ x: 0, y: top, width: ui.screen.width, height: ui.screen.height - top }] }) : '{}');
      const run = async (screenshots: 'all' | 'none', whole: boolean) => {
        if (whole) process.env.SINCLAIR_SHOT_WHOLE = '1'; else delete process.env.SINCLAIR_SHOT_WHOLE;
        const t = (await runTests([file], { engine, artifactsDir: path.join(work, 'out'), screenshots, deviceId: `…${deviceId.slice(-4)}`, testTimeoutMs: 600_000 })).tests[0]!;
        const shots = t.steps.filter((s) => s.instruction?.includes('toHaveScreenshot'));
        console.log(`[${name} · 기준 ${screenshots} · 버튼 바탕색 ${buttonColor}] ${t.result}, 그림 판정 ${shots.length}번, 한 번에 ${Math.round(shots.reduce((n, s) => n + (s.durationMs ?? 0), 0) / (shots.length || 1))}ms${t.error ? ` — ${t.error}` : ''}`);
        return t;
      };
      if (name === '시뮬레이터') {
        // 새 시뮬레이터의 Safari 는 처음 열 때 안내 풍선을 띄운다: 한 번 열었다 닫고 시작한다
        await engine.session!.openUrl!(page);
        for (const end = Date.now() + FIRST_OPEN_MS; Date.now() < end && !(await engine.locate({ text: '사과' })).length;) await new Promise((r) => setTimeout(r, 500));
        await backend.terminateApp(deviceId, appId);
      }
      // 하나가 실패해도 셋을 다 돌린다: 실기를 다시 잡는 값이 크다
      const made = await run('all', true), same = await run('none', false);
      buttonColor = PINK;
      const changed = await run('none', false);
      await backend.terminateApp(deviceId, appId).catch(() => undefined);
      await backend.button(deviceId, 'home').catch(() => undefined);
      expect([made.result, same.result, changed.result], [made.error, same.error].filter(Boolean).join('\n')).toEqual(['passed', 'passed', 'failed']);
      expect(Number(/(\d+)픽셀\([\d.]+%\)이 기준과 다름/.exec(changed.error ?? '')?.[1] ?? 0), `버튼 바탕이 아닌 까닭으로 실패함: ${changed.error}`).toBeGreaterThan(MIN_CHANGED);
    } finally {
      delete process.env.SINCLAIR_SHOT_WHOLE;
      if (process.env.SINCLAIR_SHOT_KEEP) fs.cpSync(work, process.env.SINCLAIR_SHOT_KEEP, { recursive: true });
      await backend?.close();
      server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(work, { recursive: true, force: true });
    }
  }, 1_200_000);
});
