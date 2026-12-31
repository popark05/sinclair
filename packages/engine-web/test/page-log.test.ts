// 웹 페이지의 로그(spec 0008 "오류"): 무엇을 모으고, 그 가운데 무엇을 오류로 보는가.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { PageLog, sameSite, stamp } from '../src/page-log.ts';

class FakePage extends EventEmitter {
  url = (): string => 'https://shop.example.com/cart?user=kim';
  console(type: string, text: string): void { this.emit('console', { type: () => type, text: () => text }); }
  private request(url: string, resourceType: string, why?: string) { return { url: () => url, method: () => 'GET', resourceType: () => resourceType, failure: () => (why ? { errorText: why } : null) }; }
  answer(status: number, url: string, kind = 'fetch'): void { this.emit('response', { status: () => status, request: () => this.request(url, kind) }); }
  fail(why: string, url: string, kind = 'fetch'): void { this.emit('requestfailed', this.request(url, kind, why)); }
}
const read = (act: (p: FakePage) => void) => { const page = new FakePage(), log = new PageLog(); log.watch(page as unknown as Page); act(page); return log.read(60_000, page.url()); };

describe('PageLog', () => {
  it('콘솔 오류, 잡히지 않은 예외, 서버 오류, 없는 자료, 끊긴 요청을 오류로 보고 주소의 질의는 뺀다', () => {
    const got = read((p) => {
      p.console('log', '담기'); p.console('error', '장바구니 저장 실패'); p.emit('pageerror', Object.assign(new TypeError('x is undefined'), { stack: 'TypeError: x is undefined\n  at cart.js:3' }));
      p.answer(500, 'https://api.example.com/orders?token=abc'); p.answer(404, 'https://shop.example.com/api/item/9'); p.fail('net::ERR_CONNECTION_REFUSED', 'https://shop.example.com/pay');
    });
    expect(got.errors!.map((e) => e.summary)).toEqual(['콘솔 오류: 장바구니 저장 실패', 'TypeError: x is undefined', 'HTTP 500 GET https://api.example.com/orders', 'HTTP 404 GET https://shop.example.com/api/item/9', '요청 실패(net::ERR_CONNECTION_REFUSED) GET https://shop.example.com/pay']);
    expect(got.text).toMatch(/^\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} I 콘솔: 담기\n/);
    expect(got.text).toContain('at cart.js:3');
    expect(got.text).not.toContain('token');
    expect(got.now).toMatch(/^\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/);
  });
  it('경고, 크롬이 되풀이해 적는 말, 없는 그림, 로그인 안 됨, 넘어가며 그만둔 요청, 남의 서버는 오류가 아니다. 로그에는 남는다', () => {
    const got = read((p) => {
      p.console('warning', '곧 없어질 기능'); p.console('error', 'Failed to load resource: the server responded with a status of 500 ()');
      p.answer(404, 'https://shop.example.com/a.png', 'image'); p.answer(401, 'https://shop.example.com/me'); p.answer(503, 'https://ads.other.net/pixel'); p.fail('net::ERR_ABORTED', 'https://shop.example.com/slow'); p.answer(200, 'https://shop.example.com/ok');
    });
    expect(got.errors).toBeUndefined();
    expect(got.text.split('\n')).toHaveLength(5);
  });
  it('물은 구간의 것만 준다', () => {
    const log = new PageLog(), page = new FakePage();
    log.watch(page as unknown as Page);
    page.console('error', '옛것');
    expect(log.read(-1, 'x').text).toBe('');
    expect(stamp(new Date(2026, 11, 31, 9, 5, 7, 45).getTime())).toBe('12-31 09:05:07.045');
  });
  it.each([['https://a.example.com', 'https://b.example.com', true], ['http://127.0.0.1:1', 'http://127.0.0.1:2', true], ['https://a.co.kr', 'https://b.co.kr', false], ['https://a.github.io', 'https://b.github.io', false], ['https://example.com', 'https://example.net', false], ['', '', true]])('같은 곳: %s %s → %s', (a, b, want) => { expect(sameSite(a, b)).toBe(want); });
});
