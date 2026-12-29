// 앱 종류별 샘플을 띄운다: / 는 목록, /<화면> 은 화면. 사용: node --experimental-transform-types samples/app-kinds/scripts/serve.ts [--port 4811] [--host 0.0.0.0]
import { readFileSync } from 'node:fs';
import * as http from 'node:http';
import { pageHtml, PAGES } from '../pages.ts';

export async function serveKinds(port = 0, host = '127.0.0.1'): Promise<{ origin: string; close(): void }> {
  const shared = readFileSync(new URL('../site/kinds.js', import.meta.url));
  const server = http.createServer((req, res) => {
    const id = new URL(req.url!, 'http://x').pathname.slice(1);
    const page = PAGES.find((p) => p.id === id);
    if (id === 'kinds.js') { res.setHeader('content-type', 'text/javascript; charset=utf-8'); res.end(shared); return; }
    if (!page && id) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(page ? pageHtml(page) : `<!doctype html><html lang="ko"><meta charset="utf-8"><title>앱 종류별 샘플</title><ul>${PAGES.map((p) => `<li><a href="/${p.id}">${p.title}</a>`).join('')}</ul>`);
  });
  await new Promise<void>((ok) => server.listen(port, host, ok));
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
  console.log(`READY ${(await serveKinds(Number(arg('--port') ?? 4811), arg('--host'))).origin}`);
}
