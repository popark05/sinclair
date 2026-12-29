// 안전망의 픽셀 비교: 의존성 없는 최소 PNG 디코더(node:zlib) + 대상 영역의 평균 픽셀 차.
// 8비트 그레이·RGB·RGBA(·그레이+알파), 비인터레이스만. 그 밖(팔레트·16비트·인터레이스)·손상된 파일은 undefined — 비교를 건너뛴다(막지 않는다).
import { inflateSync } from 'node:zlib';

/** 영역 평균 차(0~1)가 이보다 크면 덮였다고 본다: 같은 화면의 압축·안티앨리어싱 흔들림(수 %)보다 크고, 팝업·다이얼로그가 덮을 때(대개 30% 이상)보다 작게 */
export const COVER_DIFF_THRESHOLD = 0.15;

export interface Bitmap { width: number; height: number; channels: number; data: Uint8Array }

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export function decodePng(buf: Uint8Array): Bitmap | undefined {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a) return undefined;
  let off = 8, width = 0, height = 0, channels = 0;
  const idat: Buffer[] = [];
  try {
    while (off + 8 <= b.length) {
      const len = b.readUInt32BE(off);
      const type = b.toString('latin1', off + 4, off + 8);
      const body = b.subarray(off + 8, off + 8 + len);
      if (type === 'IHDR') {
        width = body.readUInt32BE(0); height = body.readUInt32BE(4);
        const depth = body[8], color = body[9]!, interlace = body[12];
        if (depth !== 8 || interlace !== 0 || !CHANNELS[color]) return undefined;
        channels = CHANNELS[color]!;
      } else if (type === 'IDAT') idat.push(body);
      else if (type === 'IEND') break;
      off += 12 + len;
    }
    // 픽셀 수 상한: 큰 폰 화면(약 1440×3200 ≈ 4.6M)의 몇 배. 넘으면 비교를 건너뛴다(관찰마다 두 번 푸므로 메모리를 묶지 않게)
    if (!width || !height || !channels || width * height > 16_000_000) return undefined;
    const stride = width * channels;
    // 압축 폭탄 방지: 풀린 크기를 미리 알 수 있으니 그만큼만 푼다
    const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height });
    if (raw.length < (stride + 1) * height) return undefined;
    const out = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)]!;
      const src = y * (stride + 1) + 1, dst = y * stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= channels ? out[dst + x - channels]! : 0;
        const up = y > 0 ? out[dst - stride + x]! : 0;
        const c = y > 0 && x >= channels ? out[dst - stride + x - channels]! : 0;
        const v = raw[src + x]!;
        let pred = 0;
        if (filter === 1) pred = a;
        else if (filter === 2) pred = up;
        else if (filter === 3) pred = (a + up) >> 1;
        else if (filter === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        else if (filter !== 0) return undefined;
        out[dst + x] = (v + pred) & 0xff;
      }
    }
    return { width, height, channels, data: out };
  } catch {
    return undefined;
  }
}

type Box = { x: number; y: number; width: number; height: number };
/** 옛 그림의 rectA 영역과 새 그림의 rectB 영역의 평균 채널 차(0~1). 대상이 옮겨 갔으면 각자의 자리를 비교한다(밀려난 것을 덮개로 보지 않게).
 *  두 영역의 크기가 다르거나(대상 크기가 바뀜) 해상도가 다르거나 읽을 수 없으면 undefined — 비교하지 않는다 */
export function regionDiff(before: Uint8Array, after: Uint8Array, rectA: Box, rectB: Box = rectA): number | undefined {
  const a = decodePng(before), b = decodePng(after);
  if (!a || !b || a.width !== b.width || a.height !== b.height || a.channels !== b.channels) return undefined;
  if (![rectA, rectB].every((r) => [r.x, r.y, r.width, r.height].every(Number.isFinite))) return undefined;
  const w = Math.round(rectA.width), h = Math.round(rectA.height);
  if (w !== Math.round(rectB.width) || h !== Math.round(rectB.height) || w <= 0 || h <= 0) return undefined;
  const ax = Math.round(rectA.x), ay = Math.round(rectA.y), bx = Math.round(rectB.x), by = Math.round(rectB.y);
  let sum = 0, n = 0;
  for (let dy = 0; dy < h; dy++) {
    const ya = ay + dy, yb = by + dy;
    if (ya < 0 || yb < 0 || ya >= a.height || yb >= b.height) continue;
    for (let dx = 0; dx < w; dx++) {
      const xa = ax + dx, xb = bx + dx;
      if (xa < 0 || xb < 0 || xa >= a.width || xb >= b.width) continue;
      const ia = (ya * a.width + xa) * a.channels, ib = (yb * b.width + xb) * b.channels;
      for (let c = 0; c < a.channels; c++) { sum += Math.abs(a.data[ia + c]! - b.data[ib + c]!); n++; }
    }
  }
  return n ? sum / (n * 255) : undefined;
}

/** 두 그림의 같은 크기 정사각 영역(한 변 2r, 가운데 a·b)을 칸으로 나눠 **가장 많이 바뀐 칸**의 평균 채널 차(0~1). 영역 평균은 흰 바탕의 가는 아이콘이
 *  통째로 사라져도 0.02 가 안 된다. 그림 밖의 칸은 건너뛴다. 읽을 수 없거나 크기가 다르거나 볼 것이 없으면 undefined */
export function peakDiff(before: Uint8Array, after: Uint8Array, a: { x: number; y: number }, b: { x: number; y: number }, r: number, cells = 6): number | undefined {
  const p = decodePng(before), q = decodePng(after);
  if (!p || !q || p.width !== q.width || p.height !== q.height || p.channels !== q.channels) return undefined;
  if (![a.x, a.y, b.x, b.y, r].every(Number.isFinite)) return undefined;
  const size = Math.max(1, Math.round((2 * r) / cells)), ch = p.channels;
  const ax = Math.round(a.x - r), ay = Math.round(a.y - r), bx = Math.round(b.x - r), by = Math.round(b.y - r);
  let peak: number | undefined;
  for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
    let sum = 0, n = 0;
    for (let dy = cy * size; dy < (cy + 1) * size; dy++) for (let dx = cx * size; dx < (cx + 1) * size; dx++) {
      const xa = ax + dx, ya = ay + dy, xb = bx + dx, yb = by + dy;
      if (xa < 0 || ya < 0 || xb < 0 || yb < 0 || xa >= p.width || xb >= p.width || ya >= p.height || yb >= p.height) continue;
      const ia = (ya * p.width + xa) * ch, ib = (yb * p.width + xb) * ch;
      for (let c = 0; c < ch; c++) { sum += Math.abs(p.data[ia + c]! - q.data[ib + c]!); n++; }
    }
    if (n) peak = Math.max(peak ?? 0, sum / (n * 255));
  }
  return peak;
}
