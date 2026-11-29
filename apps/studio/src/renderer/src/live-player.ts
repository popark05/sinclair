// 실시간 화면 재생기(live-stream 04): 작업 프로세스 로컬 스트림(fetch)을 읽어 그린다 — H.264 는 WebCodecs VideoDecoder(Annex B, 설명 없이),
// JPEG(웹 기기)는 그림으로. 디코더·JPEG 해석·fetch 는 주입(jsdom 에는 WebCodecs 가 없다 — 테스트는 가짜로, 실제는 liveDeps()).
// 첫 키프레임 전의 델타는 버리고(디코더가 거부한다), 설정이 바뀌면(회전) 디코더를 다시 만든다. 실패는 onError — 패널은 스냅샷으로 돌아간다.
import { createStreamFrameParser, type StreamConfig } from '@sinclair/protocol';

export interface LiveDecoder {
  configure(c: { codec: string; optimizeForLatency?: boolean }): void;
  decode(chunk: { type: 'key' | 'delta'; timestamp: number; data: Uint8Array }): void;
  close(): void;
}
export interface LivePlayerOptions {
  url: string;
  fetch: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
  /** output 에 디코드된 프레임(VideoFrame)을 준다 */
  createDecoder: (output: (frame: unknown) => void, error: (e: unknown) => void) => LiveDecoder;
  decodeJpeg: (bytes: Uint8Array) => Promise<unknown>;
  /** 그릴 것(VideoFrame 또는 ImageBitmap). 그린 뒤 닫는 것은 draw 의 몫 */
  draw: (frame: unknown) => void;
  onConfig: (c: StreamConfig) => void;
  onError: (message: string) => void;
}

/** SPS(NAL 7)의 profile_idc·constraint·level_idc → WebCodecs 코덱 문자열 avc1.PPCCLL. SPS 가 없으면 undefined */
export function avcCodecString(annexB: Uint8Array): string | undefined {
  for (let i = 0; i + 4 < annexB.length; i++) {
    const three = annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 1;
    if (!three) continue;
    const nal = annexB[i + 3]!;
    if ((nal & 0x1f) === 7 && i + 6 < annexB.length) return `avc1.${[annexB[i + 4]!, annexB[i + 5]!, annexB[i + 6]!].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return undefined;
}

const FRAME_US = 16_667;

export function startLivePlayer(o: LivePlayerOptions): { stop(): void; done: Promise<void> } {
  const ac = new AbortController();
  let decoder: LiveDecoder | undefined;
  let codec: StreamConfig['codec'] | undefined;
  let waitingKey = true;
  let n = 0;
  const closeDecoder = (): void => { try { decoder?.close(); } catch { /* 이미 닫힘 */ } decoder = undefined; };
  const done = (async () => {
    try {
      const res = await o.fetch(o.url, { signal: ac.signal });
      if (!res.ok || !res.body) throw new Error(`실시간 화면을 열지 못함(${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
      const reader = res.body.getReader();
      // 멈추면 기다리는 읽기도 끝낸다(본문이 신호와 묶여 있지 않아도)
      ac.signal.addEventListener('abort', () => { void reader.cancel().catch(() => {}); }, { once: true });
      const parser = createStreamFrameParser();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) { if (!ac.signal.aborted) o.onError('실시간 화면 스트림이 끝남(기기 쪽이 끊김)'); return; }
        for (const f of parser.push(value)) {
          if (f.kind === 'config') {
            closeDecoder();
            codec = f.config.codec;
            waitingKey = true;
            o.onConfig(f.config);
          } else if (f.kind === 'jpeg') {
            o.draw(await o.decodeJpeg(f.data));
          } else if (codec === 'h264') {
            if (waitingKey && !f.key) continue; // 첫 키프레임 전의 델타는 디코드할 수 없다
            if (!decoder) {
              const c = avcCodecString(f.data);
              if (!c) continue;
              decoder = o.createDecoder((frame) => o.draw(frame), (e) => o.onError(`디코더 오류: ${e instanceof Error ? e.message : String(e)}`));
              decoder.configure({ codec: c, optimizeForLatency: true });
            }
            waitingKey = false;
            decoder.decode({ type: f.key ? 'key' : 'delta', timestamp: (n++) * FRAME_US, data: f.data });
          }
        }
      }
    } catch (err) {
      if (!ac.signal.aborted) o.onError(err instanceof Error ? err.message : String(err));
    } finally {
      closeDecoder();
    }
  })();
  return { stop: () => ac.abort(), done };
}

/** 실제 브라우저(Electron 렌더러)의 의존: WebCodecs VideoDecoder·createImageBitmap·fetch */
export function liveDeps(): Pick<LivePlayerOptions, 'fetch' | 'createDecoder' | 'decodeJpeg'> {
  return {
    fetch: (url, init) => fetch(url, init),
    createDecoder: (output, error) => {
      const d = new VideoDecoder({ output: (frame) => output(frame), error: (e) => error(e) });
      return {
        configure: (c) => d.configure(c),
        decode: (chunk) => d.decode(new EncodedVideoChunk({ type: chunk.type, timestamp: chunk.timestamp, data: chunk.data })),
        close: () => { if (d.state !== 'closed') d.close(); },
      };
    },
    decodeJpeg: (bytes) => createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' })),
  };
}
