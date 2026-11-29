// 실시간 화면 로컬 서버(live-stream 03): 작업 프로세스가 127.0.0.1 에 연다. 렌더러가 GET /live/:deviceId?token= 로 받아 그린다.
// 작업 프로세스 ↔ 메인 IPC 는 JSON(알려진 실수)이라 동영상을 싣지 않고, 렌더러가 이 주소로 바로 읽는다. 형식은 protocol stream-frames.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { encodeStreamFrame } from '@sinclair/protocol';
import type { DeviceStream } from '@sinclair/device-layer';

export interface LiveServer { urlFor(deviceId: string): string; close(): Promise<void> }

export async function startLiveServer(deps: { openStream: (deviceId: string) => Promise<DeviceStream> }): Promise<LiveServer> {
  const token = randomBytes(16).toString('hex');
  const open = new Set<DeviceStream>();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    // 렌더러(file:// 또는 dev 서버 출처)가 fetch 한다 — 토큰이 있어야 하므로 출처는 열어 둔다
    const cors = { 'access-control-allow-origin': '*' };
    const m = /^\/live\/([^/]+)$/.exec(url.pathname);
    if (req.method !== 'GET' || !m) { res.writeHead(404, cors).end(); return; }
    if (url.searchParams.get('token') !== token) { res.writeHead(401, cors).end(); return; }
    let stream: DeviceStream;
    try { stream = await deps.openStream(decodeURIComponent(m[1]!)); }
    catch (err) { res.writeHead(503, { ...cors, 'content-type': 'text/plain; charset=utf-8' }).end(err instanceof Error ? err.message : String(err)); return; }
    open.add(stream);
    let done = false;
    const finish = (): void => { if (done) return; done = true; open.delete(stream); void stream.close(); };
    req.on('close', finish);
    res.on('close', finish);
    // 헤더는 첫 프레임이 온 뒤에: 그 전에 기기 스트림이 실패하면(iPhone 권한·장치 없음 등) 503 과 사유를 렌더러가 받는다
    let started = false;
    try {
      for await (const f of stream.frames) {
        if (done) break;
        if (!started) { started = true; res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }); }
        if (!res.write(encodeStreamFrame(f))) await new Promise<void>((r) => { const go = () => { res.off('drain', go); res.off('close', go); r(); }; res.on('drain', go); res.on('close', go); });
      }
    } catch (err) {
      if (!started) { finish(); res.writeHead(503, { ...cors, 'content-type': 'text/plain; charset=utf-8' }).end(err instanceof Error ? err.message : String(err)); return; }
      /* 시작한 뒤 끊김 — 응답을 끝낸다(렌더러가 끝남으로 안다) */
    }
    finish();
    if (!started) res.writeHead(503, { ...cors, 'content-type': 'text/plain; charset=utf-8' });
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    urlFor: (deviceId) => `http://127.0.0.1:${port}/live/${encodeURIComponent(deviceId)}?token=${token}`,
    close: async () => { for (const s of open) await s.close().catch(() => {}); server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); },
  };
}
