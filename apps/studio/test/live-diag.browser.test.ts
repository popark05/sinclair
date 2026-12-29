// @vitest-environment node
// 임시 측정: 같은 스와이프를 로그인 화면과 긴 화면에 하고 3초 동안 온 JPEG 프레임 수를 센다
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { it, afterAll } from 'vitest';
import { createWebDevice } from '../src/worker/web-device.ts';

const login = pathToFileURL(path.resolve(import.meta.dirname, '../../../packages/engine-web/test/fixtures/login.html')).href;
const body = (px: number) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><body style="margin:0"><h1>꼭대기</h1><h2 style="margin-top:${px}px">바닥</h2></body></html>`)}`;
const web = createWebDevice({ env: process.env });
afterAll(() => web.close());

it('프레임 수', async () => {
  for (const [name, url] of [['로그인(원래)', login], ['짧은 화면(200px)', body(200)], ['긴 화면(2000px)', body(2000)]] as const) {
    const counts: number[] = [];
    for (let i = 0; i < 10; i++) {
      await web.navigate(url);
      const s = await web.openStream();
      let n = 0;
      const reading = (async () => { for await (const f of s.frames) if (f.kind === 'jpeg') n++; })();
      await web.swipe({ x: 640, y: 600 }, { x: 640, y: 200 });
      await new Promise((r) => setTimeout(r, 1500));
      await s.close();
      await reading;
      counts.push(n);
    }
    console.log(`[프레임] ${name}: ${counts.join(' ')}`);
  }
}, 180_000);
