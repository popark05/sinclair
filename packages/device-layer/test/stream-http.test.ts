// @vitest-environment node
// 실시간 화면 HTTP(live-stream 02): GET /stream/:deviceId(토큰) — 백엔드 stream() 의 프레임을 같은 바이너리 형식으로 흘린다.
// 데몬이 기기(USB)를 가진 경우에도 Studio 가 이 길로 받는다. 연결이 끊기면 기기 스트림을 닫는다.
import { describe, it, expect } from 'vitest';
import { createStreamFrameParser, encodeStreamFrame, type StreamFrame } from '@sinclair/protocol';
import { createDeviceServer, serveHttp, type DeviceStream } from '../src/index.ts';
import { FakeBackend } from './fake-backend.ts';

class StreamingFake extends FakeBackend {
  opened: Array<{ id: string; opts: unknown }> = [];
  closed = 0;
  async stream(id: string, opts?: unknown): Promise<DeviceStream> {
    this.opened.push({ id, opts });
    let open = true;
    const self = this;
    async function* frames(): AsyncGenerator<StreamFrame> {
      yield { kind: 'config', config: { codec: 'h264', width: 8, height: 16, deviceWidth: 80, deviceHeight: 160 } };
      for (let i = 0; open; i++) { yield { kind: 'h264', key: i === 0, data: new Uint8Array([0, 0, 0, 1, i]) }; await new Promise((r) => setTimeout(r, 20)); }
    }
    return { frames: frames(), close: async () => { if (open) { open = false; self.closed++; } } };
  }
}

describe('GET /stream/:deviceId', () => {
  it('토큰이 맞으면 설정·프레임을 같은 형식으로, 연결을 끊으면 기기 스트림을 닫는다', async () => {
    const b = new StreamingFake();
    const srv = await serveHttp(createDeviceServer([b]));
    try {
      const ac = new AbortController();
      const res = await fetch(`http://127.0.0.1:${srv.port}/stream/FAKE1?maxSize=720`, { headers: { authorization: `Bearer ${srv.token}` }, signal: ac.signal });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/octet-stream');
      const parser = createStreamFrameParser();
      const got: StreamFrame[] = [];
      const reader = res.body!.getReader();
      while (got.length < 4) { const { value } = await reader.read(); got.push(...parser.push(value!)); }
      expect(got.map((f) => f.kind)).toEqual(['config', 'h264', 'h264', 'h264']);
      expect(b.opened).toEqual([{ id: 'FAKE1', opts: { maxSize: 720 } }]);
      ac.abort();
      for (let i = 0; i < 50 && b.closed === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(b.closed).toBe(1);
    } finally { await srv.close(); }
  });

  it('닫으면 보고 있던 실시간 화면도 끝내고 기기 스트림을 닫는다(기다리면 Studio 가 보는 동안 데몬이 끝나지 않는다)', async () => {
    const b = new StreamingFake();
    const srv = await serveHttp(createDeviceServer([b]));
    const res = await fetch(`http://127.0.0.1:${srv.port}/stream/FAKE1`, { headers: { authorization: `Bearer ${srv.token}` } });
    const reader = res.body!.getReader();
    await reader.read();
    const closed = await Promise.race([srv.close().then(() => 'closed'), new Promise((r) => setTimeout(() => r('아직'), 1_000))]);
    await reader.cancel().catch(() => {});
    expect(closed).toBe('closed');
    for (let i = 0; i < 50 && b.closed === 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(b.closed).toBe(1);
  });

  it('토큰이 틀리면 401, 없는 기기·스트림 없는 백엔드는 404 와 사유', async () => {
    const srv = await serveHttp(createDeviceServer([new StreamingFake(['S1']), new FakeBackend(['P1'])]));
    try {
      expect((await fetch(`http://127.0.0.1:${srv.port}/stream/S1`)).status).toBe(401);
      const auth = { headers: { authorization: `Bearer ${srv.token}` } };
      expect((await fetch(`http://127.0.0.1:${srv.port}/stream/NOPE`, auth)).status).toBe(404);
      const noStream = await fetch(`http://127.0.0.1:${srv.port}/stream/P1`, auth);
      expect(noStream.status).toBe(404);
      expect(await noStream.text()).toMatch(/실시간 화면/);
    } finally { await srv.close(); }
  });

  it('첫 프레임 전에 기기 스트림이 실패하면 503 과 사유', async () => {
    class Failing extends FakeBackend { async stream(): Promise<DeviceStream> { async function* f(): AsyncGenerator<StreamFrame> { throw new Error('카메라 권한이 거부됨'); } return { frames: f(), close: async () => {} }; } }
    const srv = await serveHttp(createDeviceServer([new Failing()]));
    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/stream/FAKE1`, { headers: { authorization: `Bearer ${srv.token}` } });
      expect(res.status).toBe(503);
      expect(await res.text()).toMatch(/카메라 권한/);
    } finally { await srv.close(); }
  });

  it('형식 확인: 첫 바이트는 설정 프레임', () => {
    expect(encodeStreamFrame({ kind: 'jpeg', data: new Uint8Array([1]) })[0]).toBe(3);
  });
});
