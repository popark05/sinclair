// 테스트 태그(spec 0003 티켓 06): 테스트 이름(describe 경로 포함)의 `@태그`(e2e·Playwright 관례). control-plane 의 필수 태그와 러너의 태그 제외가 같은 규칙을 쓴다
/** 공백 뒤나 맨 앞의 @토큰들. 단어 안의 @(qa@example.com)는 태그가 아니다 */
export function testTags(testId: string): string[] {
  return [...testId.matchAll(/(?:^|\s)@([^\s@]+)/g)].map((m) => m[1]!);
}

/** 이름의 태그 중 하나라도 목록에 있는가. 목록의 앞 @ 는 있어도 없어도 같다 */
export function hasAnyTag(testId: string, tags: readonly string[]): boolean {
  if (!tags.length) return false;
  const wanted = new Set(tags.map((t) => t.replace(/^@/, '')));
  return testTags(testId).some((t) => wanted.has(t));
}
