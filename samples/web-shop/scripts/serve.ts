// 샘플 웹 상점 서버: /defects/ 결함판, /fixed/ 수정판(같은 index.html — 판은 페이지가 경로로 가른다).
//   node --experimental-transform-types samples/web-shop/scripts/serve.ts [--port 4810]
// 준비되면 `READY http://127.0.0.1:<port>` 를 찍는다(포트 0 이면 OS 배정).
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

const PAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../site/index.html');

/** 상점 서버를 띄운다(테스트·채점 스크립트가 같은 프로세스에서 쓴다) */
export async function serveShop(port = 0): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname;
    if (p === '/defects/' || p === '/fixed/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(PAGE));
    } else if (p === '/') { res.writeHead(302, { location: '/defects/' }); res.end(); }
    else { res.writeHead(404); res.end('없음'); }
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(() => r())) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const shop = await serveShop(i >= 0 ? Number(process.argv[i + 1]) : 4810);
  console.log(`READY ${shop.url}`);
}
