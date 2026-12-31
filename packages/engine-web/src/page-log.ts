// 페이지의 로그(spec 0008 "오류"): 콘솔에 적힌 것, 잡히지 않은 예외, 실패한 응답을 모아 두었다가 diagnostics 가 물으면 준다. 모바일의 앱 로그와 같은 모양이다.
import type { ConsoleMessage, Page, Request, Response } from 'playwright-core';
import type { AppLogError, DeviceLogsResult } from '@sinclair/protocol';

/** 모아 두는 줄 수와, 한 줄의 길이 */
const MAX_LINES = 5_000, MAX_LINE = 2_000;
/** 화면을 만드는 요청: 이것이 없다고(4xx) 하면 오류다. 그림·글꼴 하나가 없는 것은 로그에만 남긴다 */
const DATA: ReadonlySet<string> = new Set(['document', 'xhr', 'fetch']);

const two = (n: number, w = 2): string => String(n).padStart(w, '0');
/** 기기 로그와 같은 형식의 시각 */
export const stamp = (ms: number): string => { const d = new Date(ms); return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
/** 주소의 질의와 앵커에는 값이 담긴다 */
const bare = (url: string): string => { try { const u = new URL(url); return u.protocol === 'data:' ? 'data:' : `${u.origin === 'null' ? u.protocol : u.origin}${u.pathname}`; } catch { return url.split(/[?#]/)[0]!; } };
/** 같은 곳이 하는 일인가: 주소의 끝 두 마디가 같으면(shop.example.com, api.example.com). 광고·분석처럼 남의 서버가 실패한 것은 이 앱의 오류가 아니다 */
export function sameSite(a: string, b: string): boolean {
  const host = (u: string): string => { try { return new URL(u).hostname; } catch { return ''; } };
  const tail = (h: string): string => (/^[\d.]+$|:/.test(h) ? h : h.split('.').slice(-2).join('.'));
  const x = host(a), y = host(b);
  return x === y || (tail(x) === tail(y) && !/^(co|com|or|go|ne|ac|re|github|vercel|netlify|web|pages)\.[a-z]+$/.test(tail(x)));
}

interface Entry { at: number; text: string; error?: string }
export class PageLog {
  private entries: Entry[] = [];
  private add(text: string, error?: string): void {
    this.entries.push({ at: Date.now(), text: text.slice(0, MAX_LINE), ...(error ? { error: error.split('\n')[0]!.slice(0, MAX_LINE) } : {}) });
    if (this.entries.length > MAX_LINES) this.entries.splice(0, this.entries.length - MAX_LINES);
  }
  /** 새 탭마다 한 번 */
  watch(page: Page): void {
    page.on('console', (m: ConsoleMessage) => {
      const text = m.text(), kind = m.type();
      // 실패한 응답은 크롬이 콘솔에도 적는다: 아래에서 주소와 함께 적었다
      this.add(`${kind === 'error' ? 'E' : kind === 'warning' ? 'W' : 'I'} 콘솔: ${text}`, kind === 'error' && !text.startsWith('Failed to load resource') ? `콘솔 오류: ${text}` : undefined);
    });
    page.on('pageerror', (err: Error) => { this.add(`E 잡히지 않은 예외: ${err.stack ?? err.message}`, `${err.name}: ${err.message}`); });
    const failed = (r: Request, what: string, error: boolean): void => {
      const line = `${what} ${r.method()} ${bare(r.url())}`;
      this.add(`E ${line}`, error && sameSite(r.url(), page.url()) ? line : undefined);
    };
    page.on('response', (r: Response) => { const s = r.status(); if (s >= 400) failed(r.request(), `HTTP ${s}`, s >= 500 || (DATA.has(r.request().resourceType()) && s !== 401)); });
    page.on('requestfailed', (r: Request) => {
      const why = r.failure()?.errorText ?? '';
      if (why !== 'net::ERR_ABORTED') failed(r, `요청 실패(${why})`, DATA.has(r.resourceType())); // 다른 곳으로 넘어가며 그만둔 요청은 실패가 아니다
    });
  }
  read(sinceMs: number, appId: string): DeviceLogsResult {
    const now = Date.now(), seen = this.entries.filter((e) => e.at >= now - sinceMs);
    const errors = seen.flatMap((e): AppLogError[] => (e.error ? [{ at: stamp(e.at), summary: e.error }] : []));
    return { appId, crashes: [], text: seen.map((e) => `${stamp(e.at)} ${e.text}`).join('\n'), truncated: this.entries.length === MAX_LINES && seen.length === MAX_LINES, ...(errors.length ? { errors } : {}), now: stamp(now) };
  }
}
