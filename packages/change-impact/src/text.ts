// 글자 견주기의 공통 규칙.

/** 유니코드 글자(식별자에 한글도 쓴다). 정규식의 \w 대신 — u 플래그와 함께 쓴다 */
export const WORD = '[\\p{L}\\p{N}_]';
/** 낱말의 시작 */
export const START = '(?<![\\p{L}\\p{N}_])';

/** 대소문자를 무시하고 견줄 모양(casefold). 글자마다 접어 ß 와 SS, ς 와 σ 를 같게 본다 */
export function fold(s: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(s)) return s.toLowerCase();
  let out = '';
  for (const c of s.toLowerCase()) out += c === 'ı' ? c : c.toUpperCase().toLowerCase();
  return out.replaceAll('ς', 'σ');
}

/** 코드 포인트 순서. 기본 정렬은 UTF-16 이라 그림 문자의 자리가 달라진다 */
export function byCodePoint(a: string, b: string): number {
  if (a === b) return 0;
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
  return x.length - y.length;
}

/** s2 가 s10 앞에 오는 순서 */
export function byNumber(a: string, b: string): number {
  const x = a.split(/(\d+)/), y = b.split(/(\d+)/);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = i % 2 ? Number(x[i]) - Number(y[i]) : byCodePoint(x[i]!, y[i]!);
    if (d) return d;
  }
  return x.length - y.length;
}

export const all = <T>(...sets: Array<Iterable<T>>): Set<T> => new Set(sets.flatMap((s) => [...s]));
