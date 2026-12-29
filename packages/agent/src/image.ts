// 모델에 보낼 그림(screen-vision 05): 기기가 준 PNG 를 줄인 사본. 원본은 안전망의 픽셀 비교가 쓰므로 건드리지 않는다.
// 좌표계는 보낸 그림의 절대 픽셀 하나 — 기기 좌표와의 변환은 여기서만 한다.
import { crc32, deflateSync } from 'node:zlib';
import type { SemanticNode } from '@sinclair/protocol';
import { decodePng, type Bitmap } from './pixels.ts';

/** 보내는 그림의 긴 변 상한. 폰 화면의 작은 글이 읽히고, API 가 스스로 줄이는 크기보다 작다(spec 0005 실측) */
export const IMAGE_LONG_SIDE = 1440;
/** 채널 값의 최대 폭이 이 안이면 빈 그림(캡처가 막힌 검은 화면, 아직 그려지지 않은 화면) */
const BLANK_SPREAD = 4;

export interface Point { x: number; y: number }
export interface SentImage {
  /** RGB PNG */
  png: Uint8Array; width: number; height: number;
  /** 보낸 그림의 픽셀 → 기기(트리 rect) 좌표 */
  toDevice(p: Point): Point;
  /** 기기 좌표 → 보낸 그림의 픽셀 */
  toImage(p: Point): Point;
}

const chunk = (type: string, body: Uint8Array): Buffer => {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
};

/** RGB 8비트 PNG. 행마다 Up 필터: 화면은 위아래로 같은 색이 이어져 잘 줄고 계산이 싸다 */
export function encodePng(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const to = y * (stride + 1), from = y * stride;
    raw[to] = 2;
    for (let i = 0; i < stride; i++) raw[to + 1 + i] = (rgb[from + i]! - (y ? rgb[from - stride + i]! : 0)) & 0xff;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 4 })), chunk('IEND', new Uint8Array(0))]);
}

/** 넓이 평균으로 줄인 RGB(늘리지 않는다). 그레이는 세 채널로, 알파는 버린다 */
function shrink(src: Bitmap, width: number, height: number): Uint8Array {
  const ch = src.channels, line = src.width * ch, colors = ch < 3 ? 1 : 3;
  const sum = new Float32Array(line), out = new Uint8Array(width * height * 3);
  const sx = src.width / width, sy = src.height / height, area = sx * sy;
  for (let y = 0; y < height; y++) {
    // 세로로 먼저 더하고(원본 폭 한 줄), 가로는 출력 한 줄에 한 번만
    sum.fill(0);
    const top = y * sy, bottom = Math.min(src.height, (y + 1) * sy);
    for (let j = Math.floor(top); j < bottom; j++) {
      const w = Math.min(j + 1, bottom) - Math.max(j, top), from = j * line;
      for (let i = 0; i < line; i++) sum[i]! += src.data[from + i]! * w;
    }
    for (let x = 0; x < width; x++) {
      const left = x * sx, right = Math.min(src.width, (x + 1) * sx), to = (y * width + x) * 3;
      for (let c = 0; c < colors; c++) {
        let v = 0;
        for (let i = Math.floor(left); i < right; i++) v += sum[i * ch + c]! * (Math.min(i + 1, right) - Math.max(i, left));
        out[to + c] = Math.min(255, Math.round(v / area));
      }
      if (colors === 1) out[to + 1] = out[to + 2] = out[to]!;
    }
  }
  return out;
}

function isBlank(rgb: Uint8Array): boolean {
  for (let c = 0; c < 3; c++) {
    let lo = 255, hi = 0;
    for (let i = c; i < rgb.length; i += 3) { const v = rgb[i]!; if (v < lo) lo = v; if (v > hi) hi = v; if (hi - lo > BLANK_SPREAD) return false; }
  }
  return true;
}

/** 보낼 크기와 좌표 변환. screen 은 트리 루트의 rect(없으면 원본 픽셀이 곧 기기 좌표) */
export function fitImage(src: { width: number; height: number }, screen?: SemanticNode['rect']): Omit<SentImage, 'png'> {
  const k = Math.min(1, IMAGE_LONG_SIDE / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * k)), height = Math.max(1, Math.round(src.height * k));
  const area = screen && screen.width > 0 && screen.height > 0 ? screen : { x: 0, y: 0, width: src.width, height: src.height };
  return {
    width, height,
    toDevice: (p) => ({ x: Math.round(area.x + (p.x * area.width) / width), y: Math.round(area.y + (p.y * area.height) / height) }),
    toImage: (p) => ({ x: ((p.x - area.x) * width) / area.width, y: ((p.y - area.y) * height) / area.height }),
  };
}

/** 원본 PNG → 보낼 그림. 풀 수 없거나(JPEG·16비트·손상) 비어 있으면 undefined */
export function prepareImage(original: Uint8Array, screen?: SemanticNode['rect']): SentImage | undefined {
  const src = decodePng(original);
  if (!src) return undefined;
  const fit = fitImage(src, screen);
  const rgb = shrink(src, fit.width, fit.height);
  return isBlank(rgb) ? undefined : { ...fit, png: encodePng(rgb, fit.width, fit.height) };
}
