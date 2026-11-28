// 태그 제외 검증용(spec 0003 티켓 06): 제목의 @태그. @bugbash 재현 테스트는 결함이 고쳐지기 전엔 실패한다
import { test } from '../../src/index.ts';

test('로그인 버튼이 보인다 @smoke', async ({ screen, expect }) => { await expect(screen.getByRole('button', { name: '로그인' })).toBeVisible(); });
test('장바구니 합계가 수량을 따른다 @bugbash', async ({ screen, expect }) => { await expect(screen.getByText('없는 문구')).toBeVisible(); });
test.describe('결제 @bugbash', () => {
  test('쿠폰이 적용된다', async ({ screen, expect }) => { await expect(screen.getByText('없는 문구')).toBeVisible(); });
});
test('태그 없는 테스트', async ({ screen, expect }) => { await expect(screen.getByRole('button', { name: '로그인' })).toBeVisible(); });
