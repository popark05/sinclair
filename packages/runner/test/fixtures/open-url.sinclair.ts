import { test } from '../../src/index.ts';

test('딥링크로 연다', async ({ app, screen, expect }) => {
  await app.openUrl('shop://settings');
  await expect(screen.getByText('설정')).toBeVisible();
});
