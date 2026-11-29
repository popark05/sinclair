// Studio 실행 관리자 시험용(studio-2 04): 통과 하나, 실패 하나.
import { test } from '@sinclair/runner';

test('로그인하면 환영 문구', async ({ screen, expect }) => {
  await screen.getByRole('button', { name: '로그인' }).tap();
  await expect(screen.getByText('환영합니다')).toBeVisible();
});

test('없는 문구', async ({ screen }) => {
  await screen.getByText('없는 문구').tap();
});
