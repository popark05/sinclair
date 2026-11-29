// 실시간 화면 프레임 형식(live-stream 01): 기기 쪽 서버(헬퍼 APK StreamServer, Java)·디바이스 RPC HTTP /stream·Studio 중계·렌더러가 같은 바이너리.
// [종류 u8][플래그 u8][길이 u32 BE][본문]. 종류 1 = 설정(JSON), 2 = H.264 Annex B(플래그 1 = 키프레임), 3 = JPEG(웹 screencast).
// 화면 크기가 바뀌면(회전) 설정을 다시 보내고 키프레임부터 온다. Uint8Array 만 써서 Node·브라우저 둘 다에서 돈다.

export const STREAM_FRAME = { config: 1, h264: 2, jpeg: 3 } as const;
/** 프레임 하나의 상한(키프레임 수백 KB) — 넘으면 깨진 스트림으로 본다 */
export const MAX_STREAM_FRAME_BYTES = 8 * 1024 * 1024;
const HEADER = 6;

export interface StreamConfig {
  codec: 'h264' | 'jpeg';
  /** 영상(프레임)의 크기 */
  width: number; height: number;
  /** 기기 화면 크기(탭 좌표·트리 rect 의 단위). 영상이 줄어 있으면 다르다 */
  deviceWidth: number; deviceHeight: number;
}
export type StreamFrame =
  | { kind: 'config'; config: StreamConfig }
  | { kind: 'h264'; key: boolean; data: Uint8Array }
  | { kind: 'jpeg'; data: Uint8Array };

export function parseStreamConfig(v: unknown): { ok: true; value: StreamConfig } | { ok: false; error: string } {
  const r = v as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null) return { ok: false, error: '설정은 객체여야 함' };
  if (r.codec !== 'h264' && r.codec !== 'jpeg') return { ok: false, error: 'codec 은 h264|jpeg' };
  for (const k of ['width', 'height', 'deviceWidth', 'deviceHeight'] as const) if (!Number.isInteger(r[k]) || (r[k] as number) <= 0 || (r[k] as number) > 16384) return { ok: false, error: `${k} 는 1~16384 정수` };
  return { ok: true, value: { codec: r.codec, width: r.width as number, height: r.height as number, deviceWidth: r.deviceWidth as number, deviceHeight: r.deviceHeight as number } };
}

export function encodeStreamFrame(f: StreamFrame): Uint8Array {
  const body = f.kind === 'config' ? new TextEncoder().encode(JSON.stringify(f.config)) : f.data;
  const out = new Uint8Array(HEADER + body.length);
  out[0] = STREAM_FRAME[f.kind];
  out[1] = f.kind === 'h264' && f.key ? 1 : 0;
  new DataView(out.buffer).setUint32(2, body.length);
  out.set(body, HEADER);
  return out;
}

/** 조각난 입력(소켓·HTTP 청크)을 이어 붙여 온전한 프레임을 낸다. 형식이 깨지면 던진다(스트림을 끊는다) */
export function createStreamFrameParser(): { push(chunk: Uint8Array): StreamFrame[] } {
  let buf = new Uint8Array(0);
  return {
    push(chunk) {
      const joined = new Uint8Array(buf.length + chunk.length);
      joined.set(buf); joined.set(chunk, buf.length);
      const out: StreamFrame[] = [];
      let at = 0;
      while (joined.length - at >= HEADER) {
        const kind = joined[at]!, flags = joined[at + 1]!;
        const len = new DataView(joined.buffer, joined.byteOffset + at + 2, 4).getUint32(0);
        if (kind !== STREAM_FRAME.config && kind !== STREAM_FRAME.h264 && kind !== STREAM_FRAME.jpeg) throw new Error(`모르는 프레임 종류: ${kind}`);
        if (len > MAX_STREAM_FRAME_BYTES) throw new Error(`프레임 길이가 상한을 넘음: ${len}`);
        if (joined.length - at - HEADER < len) break;
        const body = joined.slice(at + HEADER, at + HEADER + len);
        at += HEADER + len;
        if (kind === STREAM_FRAME.config) {
          const c = parseStreamConfig(JSON.parse(new TextDecoder().decode(body)));
          if (!c.ok) throw new Error(`설정 프레임이 틀림: ${c.error}`);
          out.push({ kind: 'config', config: c.value });
        } else if (kind === STREAM_FRAME.h264) out.push({ kind: 'h264', key: (flags & 1) === 1, data: body });
        else out.push({ kind: 'jpeg', data: body });
      }
      buf = joined.slice(at);
      return out;
    },
  };
}
