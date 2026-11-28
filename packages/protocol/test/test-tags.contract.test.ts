// 테스트 태그(spec 0003 티켓 06): 테스트 이름(describe 경로 포함)의 `@태그`. control-plane 의 필수 태그·러너의 태그 제외가 같은 규칙을 쓴다
import { describe, it, expect } from 'vitest';
import { testTags, hasAnyTag } from '../src/index.ts';

describe('testTags', () => {
  it('공백 뒤나 맨 앞의 @토큰들, 순서대로', () => {
    expect(testTags('결제 @bugbash > 쿠폰이 적용된다 @smoke')).toEqual(['bugbash', 'smoke']);
    expect(testTags('@smoke 로그인')).toEqual(['smoke']);
    expect(testTags('메일 qa@example.com 입력')).toEqual([]); // 단어 안의 @ 는 태그가 아니다
    expect(testTags('태그 없음')).toEqual([]);
  });

  it('hasAnyTag: 앞의 @ 는 있어도 없어도 같다', () => {
    expect(hasAnyTag('합계 @bugbash', ['bugbash'])).toBe(true);
    expect(hasAnyTag('합계 @bugbash', ['@bugbash'])).toBe(true);
    expect(hasAnyTag('합계 @bugbashx', ['bugbash'])).toBe(false);
    expect(hasAnyTag('합계', [])).toBe(false);
  });
});
