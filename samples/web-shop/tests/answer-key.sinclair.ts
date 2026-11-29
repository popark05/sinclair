// 정답 테스트(spec 0004 티켓 05): 심은 결함마다 기대 동작을 결정적으로 확인한다. 결함판(/defects/)에서는 W1~W5 가 실패하고 대조 2개는 통과,
// 수정판(/fixed/)에서는 7개 모두 통과해야 한다. 버그 배시를 돌리는 에이전트에게는 이 파일과 answer-key.md 를 보여 주지 않는다.
// 시작 URL 은 노드의 --app(판의 주소). app.restart() 는 새 탭으로 그 URL 을 연다(쿠키·저장소 유지 — 모바일 '앱 다시 띄우기' 와 같은 뜻)
import { test, type Fixtures } from '@sinclair/runner';

/** 처음 화면에서 장바구니를 비운 뒤 상품 목록으로 돌아온다 */
async function fresh({ app, screen }: Pick<Fixtures, 'app' | 'screen'>): Promise<void> {
  await app.restart();
  await screen.getByTestId('open_cart').tap();
  await screen.getByTestId('clear_cart').tap();
  await screen.getByTestId('keep_shopping').tap();
}
const add = (screen: Fixtures['screen'], product: string) => screen.getByRole('button', { name: `${product} 담기` }).tap();
const openCart = (screen: Fixtures['screen']) => screen.getByTestId('open_cart').tap();

test.describe('샘플 웹 상점 정답', () => {
  test('W1 결제 버튼 문구는 "결제하기" 다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await openCart(screen);
    await expect(screen.getByTestId('checkout')).toHaveText('결제하기');
  });

  test('W2 합계는 단가에 수량을 곱한다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await add(screen, '사과');
    await openCart(screen);
    await expect(screen.getByTestId('qty')).toHaveText('2');
    await expect(screen.getByTestId('total')).toHaveText('합계 2,400원');
  });

  test('W3 장바구니는 창을 다시 열어도 남는다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '우유');
    await app.restart();
    await openCart(screen);
    await expect(screen.getByTestId('line_name')).toHaveText('우유');
  });

  test('W4 쓸 수 없는 쿠폰이면 오류 문구가 보인다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await openCart(screen);
    await screen.getByPlaceholder('쿠폰 코드').type('NOPE');
    await screen.getByTestId('apply_coupon').tap();
    await expect(screen.getByTestId('coupon_message')).toHaveText('사용할 수 없는 쿠폰입니다');
  });

  test('W5 수량은 1 아래로 내려가지 않는다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '식빵');
    await openCart(screen);
    await screen.getByTestId('minus').tap();
    await screen.getByTestId('minus').tap();
    await expect(screen.getByTestId('qty')).toHaveText('1');
  });

  test('대조: WELCOME10 은 10% 할인한다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '우유');
    await openCart(screen);
    await screen.getByPlaceholder('쿠폰 코드').type('WELCOME10');
    await screen.getByTestId('apply_coupon').tap();
    await expect(screen.getByTestId('discount')).toHaveText('할인 250원');
    await expect(screen.getByTestId('total')).toHaveText('합계 2,250원');
  });

  test('대조: 담고 결제하면 주문 완료에 결제 금액이 보인다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '식빵');
    await openCart(screen);
    await expect(screen.getByRole('button', { name: '장바구니 (1)' })).toBeHidden();
    await screen.getByTestId('checkout').tap();
    await expect(screen.getByTestId('paid')).toHaveText('결제 금액 3,000원');
    await screen.getByTestId('home').tap();
    await expect(screen.getByTestId('open_cart')).toHaveText('장바구니 (0)');
  });
});
