// 실패한 줄 확인용(failed-line.test.ts): 줄 번호가 뜻이 있다
import { test } from '../../src/index.ts';

test('기대가 다름', async ({ screen, expect }) => {
  await expect(screen.getByText('없음')).toBeVisible(); // 5
});

test('조작이 안 됨', async ({ screen }) => {
  await screen.getByRole('button', { name: '없음' }).tap(); // 9
});

const press = async (s: { getByText(t: string): { tap(): Promise<void> } }): Promise<void> => {
  await s.getByText('없음').tap(); // 13
};
test('도우미 안', async ({ screen }) => {
  await press(screen);
});

test('통과', async () => {});
