// agent.act 샘플: 화면에 뜬 인증 코드를 읽어 입력한다 — 값이 실행마다 달라지는 act(녹화 gap).
import { test } from '../../src/index.ts';

test('에이전트가 인증한다', async ({ agent, screen, expect }) => {
  await agent.act('화면의 인증 코드를 입력하고 확인');
  await expect(screen.getByText('인증되었습니다')).toBeVisible();
});
