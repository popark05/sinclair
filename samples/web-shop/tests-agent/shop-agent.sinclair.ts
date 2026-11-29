// 자연어 테스트(spec 0004 티켓 05): 처음 실행은 실제 모델이 브라우저를 조작하고(녹화), 같은 Cycle·노드의 다음 실행부터는 녹화를 모델 없이 재생한다.
// 수정판(/fixed/)에 돌린다 — 결함판이면 판정이 결함을 잡아 실패한다.
import { test } from '@sinclair/runner';

test('자연어: 사과 두 개를 담으면 합계가 2,400원', async ({ app, agent, screen, expect }) => {
  await app.restart();
  await agent.act('장바구니를 열어 전체 삭제로 비운 뒤 계속 쇼핑으로 돌아가, 사과를 두 번 담고 장바구니를 연다');
  await expect(screen.getByTestId('total')).toHaveText('합계 2,400원');
  await agent.assert('장바구니에 사과가 수량 2 로 한 줄 있다');
});
