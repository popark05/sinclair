// HTTP 전송: POST /rpc 에 JSON-RPC 본문. 127.0.0.1 에만 바인딩하고 토큰을 요구한다.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import type { RpcDispatcher } from './rpc.ts';
import { RPC_ERRORS, RpcError } from './rpc.ts';
import { encodeStreamFrame } from '@sinclair/protocol';

export interface HttpServerOptions { port?: number; token?: string }

export async function serveHttp(dispatcher: RpcDispatcher, opts: HttpServerOptions = {}) {
  const token = opts.token ?? randomBytes(16).toString('hex');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const streamId = req.method === 'GET' && /^\/stream\/[^/]+$/.test(url.pathname) ? decodeURIComponent(url.pathname.slice('/stream/'.length)) : undefined;
    if (streamId === undefined && (req.method !== 'POST' || req.url !== '/rpc')) { res.writeHead(404).end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    if (streamId !== undefined) { await serveStream(dispatcher, streamId, url, req, res); return; }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { body = null; }
    const response = body === null
      ? { jsonrpc: '2.0', id: 0, error: { code: RPC_ERRORS.parse, message: 'JSON 파싱 실패' } }
      : await dispatcher.handle(body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(response));
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, '127.0.0.1', r));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  // 보고 있던 실시간 화면도 함께 끊는다: server.close 는 열린 응답이 끝나기를 기다려, Studio 가 화면을 보는 동안 데몬이 끝나지 않고 USB 를 쥐고 있었다
  return { port, token, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) };
}

/**
 * GET /stream/:deviceId?maxSize=&bitRate= (live-stream 02): 백엔드 stream() 의 프레임을 protocol stream-frames 형식 그대로 흘린다.
 * 연결이 끊기면 기기 스트림을 닫는다(기기 쪽 서버까지). 없는 기기·스트림 없는 백엔드는 404 와 사유
 */
async function serveStream(dispatcher: RpcDispatcher, deviceId: string, url: URL, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const int = (k: string): number | undefined => { const v = url.searchParams.get(k); return v && /^\d{1,9}$/.test(v) ? Number(v) : undefined; };
  const maxSize = int('maxSize'), bitRate = int('bitRate');
  if (!dispatcher.openStream) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('이 서버는 실시간 화면이 없음'); return; }
  let stream: Awaited<ReturnType<NonNullable<RpcDispatcher['openStream']>>>;
  try { stream = await dispatcher.openStream(deviceId, { ...(maxSize ? { maxSize } : {}), ...(bitRate ? { bitRate } : {}) }); }
  catch (err) {
    const notFound = err instanceof RpcError && (err.code === RPC_ERRORS.deviceNotFound || err.code === RPC_ERRORS.methodNotFound);
    res.writeHead(notFound ? 404 : 503, { 'content-type': 'text/plain; charset=utf-8' }).end(err instanceof Error ? err.message : String(err));
    return;
  }
  let done = false;
  const finish = (): void => { if (done) return; done = true; void stream.close(); };
  req.on('close', finish);
  res.on('close', finish);
  // 헤더는 첫 프레임 뒤에: 그 전에 실패하면(iPhone 권한·장치 없음) 503 과 사유
  let started = false;
  try {
    for await (const f of stream.frames) {
      if (done) break;
      if (!started) { started = true; res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }); }
      if (!res.write(encodeStreamFrame(f))) await new Promise<void>((r) => { const go = () => { res.off('drain', go); res.off('close', go); r(); }; res.on('drain', go); res.on('close', go); });
    }
  } catch (err) {
    if (!started) { finish(); res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end(err instanceof Error ? err.message : String(err)); return; }
    /* 시작한 뒤 끊김 — 응답을 끝낸다 */
  }
  finish();
  if (!started) res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
  res.end();
}
