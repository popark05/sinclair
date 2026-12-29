// @vitest-environment node
/**
 * 실기기(opt-in): 스크린샷 비교(spec 0006)를 휴대폰의 브라우저로 연 샘플 웹 상점에서 확인한다. 기기의 설정은 바꾸지 않는다.
 *   Android: adb kill-server && SINCLAIR_TEST_USB=1 npx vitest run apps/runner-agent/test/screenshot.device.test.ts
 *   iPhone:  SINCLAIR_TEST_IOS=1 npx vitest run apps/runner-agent/test/screenshot.device.test.ts      (macOS, 서명한 러너)
 * 전제: 잠금 해제, 이 컴퓨터와 같은 Wi-Fi(페이지를 이 컴퓨터가 준다), 브라우저의 첫 실행 안내를 끝내 둠, 기기를 쓰는 다른 Studio·데몬 없음.
 * 여러 대면 1 대신 시리얼. 주소를 못 고르면 SINCLAIR_TEST_HOST=<이 컴퓨터의 주소>. 그림은 임시 폴더에만 두고 끝나면 지운다.
 * 1) 화면 전체를 20번 견준다(1분을 넘겨 시계가 바뀐다) 2) 같은 페이지를 다시 열어 20번 3) 버튼 바탕색만 바꾼 페이지는 실패해야 한다.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { startControlPlane, type CycleView } from '@sinclair/control-plane';

const BIN = path.resolve(import.meta.dirname, '../bin/sinclair-agent.mjs');
const PAGE = fs.readFileSync(path.resolve(import.meta.dirname, '../../../samples/web-shop/site/index.html'), 'utf8');
const TIMES = 20;
const PHONES = [
  { name: 'Android', target: process.env.SINCLAIR_TEST_USB, app: ['--app', 'com.android.chrome'] },
  { name: 'iPhone', target: process.env.SINCLAIR_TEST_IOS, app: ['--ios-app', 'com.apple.mobilesafari'] },
];
const lanAddress = (): string | undefined => process.env.SINCLAIR_TEST_HOST ?? Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

describe.each(PHONES)('실기기 toHaveScreenshot · $name', ({ name, target, app }) => {
  it.skipIf(!target)(`그대로면 ${TIMES}번 이어서 통과하고, 버튼 색 하나를 바꾸면 실패한다`, async () => {
    const host = lanAddress();
    if (!host) throw new Error('이 컴퓨터의 Wi-Fi 주소를 찾지 못함: SINCLAIR_TEST_HOST 로 준다');
    let buttonColor = '';
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(PAGE.replace('</style>', `${buttonColor ? `button { background: ${buttonColor}; }` : ''}</style>`));
    });
    await new Promise<void>((r) => server.listen(0, '0.0.0.0', r));
    const page = `http://${host}:${(server.address() as AddressInfo).port}/fixed/`;
    const cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'x' });
    const url = `http://127.0.0.1:${cp.server.port}`;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-shot-phone-'));
    fs.writeFileSync(path.join(work, 'phone.sinclair.ts'), `import { test } from '@sinclair/runner';
test('샘플 상점', async ({ app, screen, expect }) => {
  await app.openUrl(${JSON.stringify(page)});
  await expect(screen.getByText('사과').first()).toBeVisible({ timeoutMs: 20000 });
  for (let i = 0; i < ${TIMES}; i++) await expect(screen.getByRole('webview').first()).toHaveScreenshot('page');
  if (process.env.SINCLAIR_SHOT_WHOLE) for (let i = 0; i <= ${TIMES}; i++) {
    await expect(screen).toHaveScreenshot('screen');
    await new Promise((r) => setTimeout(r, 3000));
  }
});
`);
    let cycles = 0;
    const run = async (update: 'all' | 'none', whole: boolean): Promise<{ verdict: string | undefined; out: string }> => {
      const cycle = `phone-${++cycles}`;
      await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: cycle, build: cycle, targets: ['phone'] }) });
      let out = '';
      await new Promise<void>((resolve) => {
        const child = spawn(process.execPath, [BIN, 'run', '--control-plane', url, '--cycle', cycle, '--target', 'phone', '--tests', work, '--engine', 'mobile', ...app, ...(target === '1' ? [] : ['--device', target!]), '--cache', 'off', '--trace', 'off', '--upload-artifacts', 'off', '--artifacts', path.join(work, 'out'), '--spool', path.join(work, 'spool'), '--test-timeout', '600000', '--update-screenshots', update], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...(whole ? { SINCLAIR_SHOT_WHOLE: '1' } : {}) } });
        child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
        child.on('close', () => resolve());
      });
      const view = (await (await fetch(`${url}/cycles/${cycle}`)).json()) as CycleView;
      const verdict = Object.values(view.matrix)[0]?.phone?.verdict;
      console.log(`[${name} · 기준 ${update} · 버튼 바탕색 ${buttonColor || '원래'}] ${verdict ?? '결과 없음'}`);
      return { verdict, out };
    };
    try {
      const made = await run('all', true);
      expect(made.verdict, made.out).toBe('passed');
      const same = await run('none', false);
      expect(same.verdict, same.out).toBe('passed');
      buttonColor = '#f5d0d0';
      const changed = await run('none', false);
      expect(changed.verdict, changed.out).toBe('failed');
      expect(changed.out, '색 차이가 아닌 까닭으로 실패함').toContain('기준과 다름');
    } finally {
      await cp.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(work, { recursive: true, force: true });
    }
  }, 1_200_000);
});
