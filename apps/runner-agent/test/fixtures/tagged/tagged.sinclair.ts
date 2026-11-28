// 태그 제외 검증용(spec 0003 티켓 06): @bugbash 재현 테스트는 결함이 고쳐지기 전엔 실패한다 — 기본 Cycle 에서 빠져야 한다
import { test } from '@sinclair/runner';

test('로그인 버튼을 누르면 환영 문구가 보인다', async ({ screen, expect }) => {
  await screen.getByRole('button', { name: '로그인' }).tap();
  await expect(screen.getByText('환영합니다')).toBeVisible();
});
test('장바구니 합계가 수량을 따른다 @bugbash', async ({ screen, expect }) => {
  await expect(screen.getByText('없는 문구')).toBeVisible();
});
