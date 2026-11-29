// 트레이스 캡처와 app.* 순서 검증용(코드 리뷰 c1): 탭 바로 뒤 app.back — 탭의 '스텝 뒤 화면' 은 back 전에 잡혀야 한다.
import { test } from '../../src/index.ts';

test('탭하고 바로 뒤로', async ({ app, screen }) => {
  await screen.getByRole('button', { name: '로그인' }).tap();
  await app.back();
});
