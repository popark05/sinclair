// 실시간 화면 재생기(live-stream 04): 스트림(fetch)을 읽어 H.264 는 디코더(WebCodecs)에, JPEG 는 그림으로 — 그린 것은 draw 로.
// 디코더 설정은 SPS 에서(avc1.PPCCLL), 첫 키프레임 전의 델타는 버리고, 설정이 바뀌면(회전) 디코더를 다시 만든다. 실패는 onError(패널이 스냅샷으로).
import { describe, it, expect } from 'vitest';
import { encodeStreamFrame, type StreamFrame } from '@sinclair/protocol';
import { avcCodecString, startLivePlayer, type LiveDecoder } from '../src/renderer/src/live-player.ts';

const SPS = [0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0xaa]; // profile 66 · constraint c0 · level 31
const cfg = (w = 8, h = 16): StreamFrame => ({ kind: 'config', config: { codec: 'h264', width: w, height: h, deviceWidth: w * 10, deviceHeight: h * 10 } });
const key: StreamFrame = { kind: 'h264', key: true, data: new Uint8Array([...SPS, 0, 0, 0, 1, 0x68, 1, 0, 0, 0, 1, 0x65, 9]) };
const delta: StreamFrame = { kind: 'h264', key: false, data: new Uint8Array([0, 0, 0, 1, 0x41, 7]) };
const body = (frames: StreamFrame[], split = 5): ReadableStream<Uint8Array> => {
  const all = new Uint8Array(frames.flatMap((f) => [...encodeStreamFrame(f)]));
  let at = 0;
  return new ReadableStream({ pull(c) { if (at >= all.length) { c.close(); return; } c.enqueue(all.slice(at, at + split)); at += split; } });
};
const fakeDecoders = () => {
  const made: Array<{ codec: string; chunks: Array<{ type: string }>; closed: boolean }> = [];
  const create = (output: (frame: unknown) => void): LiveDecoder => {
    const d = { codec: '', chunks: [] as Array<{ type: string }>, closed: false };
    made.push(d);
    return { configure: (c) => { d.codec = c.codec; }, decode: (chunk) => { d.chunks.push({ type: chunk.type }); output({ frame: d.chunks.length }); }, close: () => { d.closed = true; } };
  };
  return { made, create };
};

describe('avcCodecString', () => {
  it('SPS(NAL 7)의 profile·constraint·level 로 avc1.PPCCLL', () => {
    expect(avcCodecString(key.kind === 'h264' ? key.data : new Uint8Array())).toBe('avc1.42c01f');
    expect(avcCodecString(new Uint8Array([0, 0, 1, 0x41, 1]))).toBeUndefined();
  });
});

describe('startLivePlayer', () => {
  it('H.264: 설정 → 키프레임부터 디코드(앞의 델타는 버림), 그린 프레임마다 draw, 설정 크기를 알린다', async () => {
    const dec = fakeDecoders();
    const drawn: unknown[] = [];
    const configs: unknown[] = [];
    const p = startLivePlayer({ url: 'http://x/live', fetch: async () => new Response(body([cfg(), delta, key, delta, delta])), createDecoder: dec.create, decodeJpeg: async () => ({}), draw: (f) => drawn.push(f), onConfig: (c) => configs.push(c), onError: () => {} });
    await p.done;
    expect(configs).toEqual([cfg().kind === 'config' ? (cfg() as Extract<StreamFrame, { kind: 'config' }>).config : null]);
    expect(dec.made[0]!.codec).toBe('avc1.42c01f');
    expect(dec.made[0]!.chunks.map((c) => c.type)).toEqual(['key', 'delta', 'delta']);
    expect(drawn).toHaveLength(3);
  });
  it('설정이 바뀌면(회전) 디코더를 닫고 새로', async () => {
    const dec = fakeDecoders();
    const p = startLivePlayer({ url: 'u', fetch: async () => new Response(body([cfg(), key, cfg(16, 8), key])), createDecoder: dec.create, decodeJpeg: async () => ({}), draw: () => {}, onConfig: () => {}, onError: () => {} });
    await p.done;
    expect(dec.made).toHaveLength(2);
    expect(dec.made[0]!.closed).toBe(true);
  });
  it('JPEG: 그림으로 바꿔 draw', async () => {
    const drawn: unknown[] = [];
    const jcfg: StreamFrame = { kind: 'config', config: { codec: 'jpeg', width: 1280, height: 800, deviceWidth: 1280, deviceHeight: 800 } };
    const p = startLivePlayer({ url: 'u', fetch: async () => new Response(body([jcfg, { kind: 'jpeg', data: new Uint8Array([0xff, 0xd8]) }])), createDecoder: fakeDecoders().create, decodeJpeg: async (b) => ({ bytes: b.length }), draw: (f) => drawn.push(f), onConfig: () => {}, onError: () => {} });
    await p.done;
    expect(drawn).toEqual([{ bytes: 2 }]);
  });
  it('열지 못하면(503)·형식이 깨지면 onError, stop 은 읽기를 멈춘다', async () => {
    const errors: string[] = [];
    await startLivePlayer({ url: 'u', fetch: async () => new Response('실시간 화면이 없음', { status: 503 }), createDecoder: fakeDecoders().create, decodeJpeg: async () => ({}), draw: () => {}, onConfig: () => {}, onError: (e) => errors.push(e) }).done;
    await startLivePlayer({ url: 'u', fetch: async () => new Response(new Uint8Array([9, 0, 0, 0, 0, 0])), createDecoder: fakeDecoders().create, decodeJpeg: async () => ({}), draw: () => {}, onConfig: () => {}, onError: (e) => errors.push(e) }).done;
    expect(errors).toEqual([expect.stringMatching(/503.*없음/), expect.stringMatching(/종류/)]);
    let pulls = 0;
    const endless = new ReadableStream<Uint8Array>({ async pull(c) { pulls++; await new Promise((r) => setTimeout(r, 5)); c.enqueue(encodeStreamFrame(delta)); } });
    const p = startLivePlayer({ url: 'u', fetch: async () => new Response(endless), createDecoder: fakeDecoders().create, decodeJpeg: async () => ({}), draw: () => {}, onConfig: () => {}, onError: (e) => errors.push(e) });
    await new Promise((r) => setTimeout(r, 30));
    p.stop();
    await p.done;
    const at = pulls;
    await new Promise((r) => setTimeout(r, 30));
    expect(pulls - at).toBeLessThanOrEqual(1);
    expect(errors).toHaveLength(2); // stop 은 오류가 아니다
    // 멈추지 않았는데 스트림이 끝나면(기기 쪽이 끊김) 오류 — 패널이 사유를 보이고 스냅샷으로
    const ended: string[] = [];
    await startLivePlayer({ url: 'u', fetch: async () => new Response(body([cfg(), key])), createDecoder: fakeDecoders().create, decodeJpeg: async () => ({}), draw: () => {}, onConfig: () => {}, onError: (e) => ended.push(e) }).done;
    expect(ended).toEqual([expect.stringMatching(/끝남/)]);
  });
});
