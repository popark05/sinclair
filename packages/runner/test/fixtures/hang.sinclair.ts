// 끝나지 않는 테스트 뒤에 정상 테스트: 기한 뒤 옛 코드가 화면을 건드리지 않아야 한다
import { test } from '../../src/index.ts';

test('끝나지 않는 테스트', async ({ screen }) => {
  await new Promise((r) => setTimeout(r, 400));
  await screen.getByRole('button', { name: '로그인' }).tap();
});
test('다음 테스트', async ({ screen, expect }) => {
  await new Promise((r) => setTimeout(r, 150));
  await expect(screen.getByRole('button', { name: '로그인' })).toBeVisible();
});
