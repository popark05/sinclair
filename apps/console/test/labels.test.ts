// 기기 표기: 시리얼은 끝 4자리만, 브라우저 슬롯(spec 0004, `<agent>:web-chromium-<n>`)은 감출 것이 없어 '브라우저 N'
import { describe, it, expect } from 'vitest';
import { maskDevice } from '../src/labels.ts';

describe('maskDevice', () => {
  it('시리얼은 끝 4자리, 없으면 —', () => {
    expect(maskDevice('R3CN30ABCDXLZW')).toBe('…XLZW');
    expect(maskDevice(undefined)).toBe('—');
  });
  it('브라우저 슬롯은 브라우저 N(노드 이름 앞붙이 있든 없든)', () => {
    expect(maskDevice('node-a:web-chromium-2')).toBe('브라우저 2');
    expect(maskDevice('web-chromium-1')).toBe('브라우저 1');
  });
});
