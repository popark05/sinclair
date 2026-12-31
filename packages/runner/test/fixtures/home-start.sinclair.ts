// app.home(): 폰의 홈 화면에서 시작한다(Studio 가 홈 화면에서 시작한 세션을 내보낸 테스트의 첫 줄).
import { test } from '../../src/index.ts';

test('home() 은 홈 화면으로 간다', async ({ app, screen, expect }) => {
  await app.home();
  await expect(screen.getByRole('button', { name: '설정', exact: true })).toBeVisible();
});
