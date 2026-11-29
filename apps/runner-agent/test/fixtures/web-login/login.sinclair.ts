// 웹 슬롯(spec 0004)과 가짜 Android 가 같이 도는 혼합 Cycle 용: 시작 화면(웹은 --app/--web-app 의 시작 URL)에서 로그인 → 환영.
import { test } from '@sinclair/runner';

test('로그인하면 환영 화면', async ({ app, screen, expect }) => {
  await app.restart();
  await screen.getByRole('button', { name: '로그인' }).tap();
  await expect(screen.getByText('환영합니다')).toBeVisible();
});
