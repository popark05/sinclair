// 실시간 화면 프레임 형식(live-stream 01): [종류 u8][플래그 u8][길이 u32 BE][본문]. 기기 쪽 서버(Java)·디바이스 RPC HTTP·Studio 중계·렌더러가 같은 형식.
// 파서는 조각난 입력(소켓·HTTP 청크)을 이어 붙여 온전한 프레임만 낸다.
import { describe, it, expect } from 'vitest';
import { encodeStreamFrame, createStreamFrameParser, STREAM_FRAME, MAX_STREAM_FRAME_BYTES, parseStreamConfig } from '../src/index.ts';

const config = { codec: 'h264' as const, width: 540, height: 1200, deviceWidth: 1080, deviceHeight: 2400 };
const cfgFrame = encodeStreamFrame({ kind: 'config', config });
const key = encodeStreamFrame({ kind: 'h264', key: true, data: new Uint8Array([0, 0, 0, 1, 0x67, 1, 2]) });
const delta = encodeStreamFrame({ kind: 'h264', key: false, data: new Uint8Array([0, 0, 0, 1, 0x41, 9]) });

describe('실시간 화면 프레임', () => {
  it('머리 6바이트: 종류·플래그·길이(BE)', () => {
    expect([...key.slice(0, 6)]).toEqual([STREAM_FRAME.h264, 1, 0, 0, 0, 7]);
    expect(cfgFrame[0]).toBe(STREAM_FRAME.config);
  });
  it('조각난 입력을 이어 붙여 순서대로 낸다(1바이트씩 넣어도)', () => {
    const all = new Uint8Array([...cfgFrame, ...key, ...delta]);
    const p = createStreamFrameParser();
    const out = [...all].flatMap((b) => p.push(new Uint8Array([b])));
    expect(out.map((f) => f.kind)).toEqual(['config', 'h264', 'h264']);
    expect(out[0]).toEqual({ kind: 'config', config });
    expect(out[1]).toMatchObject({ kind: 'h264', key: true });
    expect([...(out[2] as { data: Uint8Array }).data]).toEqual([0, 0, 0, 1, 0x41, 9]);
    const p2 = createStreamFrameParser();
    expect(p2.push(all).map((f) => f.kind)).toEqual(['config', 'h264', 'h264']);
  });
  it('JPEG 프레임(웹)', () => {
    const jpeg = encodeStreamFrame({ kind: 'jpeg', data: new Uint8Array([0xff, 0xd8, 0xff]) });
    expect(createStreamFrameParser().push(jpeg)).toEqual([{ kind: 'jpeg', data: new Uint8Array([0xff, 0xd8, 0xff]) }]);
  });
  it('모르는 종류·상한을 넘는 길이·깨진 설정은 던진다(스트림을 끊는다)', () => {
    expect(() => createStreamFrameParser().push(new Uint8Array([9, 0, 0, 0, 0, 0]))).toThrow(/종류/);
    const big = new Uint8Array(6); big[0] = STREAM_FRAME.h264; new DataView(big.buffer).setUint32(2, MAX_STREAM_FRAME_BYTES + 1);
    expect(() => createStreamFrameParser().push(big)).toThrow(/길이/);
    expect(parseStreamConfig({ ...config, width: -1 }).ok).toBe(false);
    expect(parseStreamConfig({ ...config, codec: 'vp9' }).ok).toBe(false);
  });
});
