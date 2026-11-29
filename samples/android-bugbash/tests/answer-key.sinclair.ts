// 정답 테스트(spec 0003 티켓 08): 심은 결함마다 기대 동작을 결정적으로 확인한다. 결함판(shop-defects.apk)에서는 결함 테스트 6개가 실패하고
// 대조 테스트 2개는 통과, 수정판(shop-fixed.apk)에서는 8개 모두 통과해야 한다 — 샘플 앱 자체의 검증이자 버그 배시 성공 기준의 채점표.
// 버그 배시를 돌리는 에이전트에게는 이 파일과 answer-key.md 를 보여 주지 않는다(답을 알면 측정이 아니다).
import { test, type Fixtures } from '@sinclair/runner';

const APP = 'io.sinclair.sample.shop';

/** 앱을 처음 화면으로 띄우고 장바구니를 비운 뒤 상품 목록으로 돌아온다(앞 테스트가 남긴 장바구니 위에서 돌지 않게) */
async function fresh({ app, screen }: Pick<Fixtures, 'app' | 'screen'>): Promise<void> {
  await app.restart(APP);
  await screen.getByTestId('open_cart').tap();
  await screen.getByTestId('clear_cart').tap();
  await screen.getByTestId('keep_shopping').tap();
}
const add = (screen: Fixtures['screen'], product: string) => screen.getByRole('button', { name: `${product} 담기` }).tap();
const openCart = (screen: Fixtures['screen']) => screen.getByTestId('open_cart').tap();

test.describe('샘플 상점 정답', () => {
  test('D1 결제 버튼 문구는 "결제하기" 다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await openCart(screen);
    await expect(screen.getByTestId('checkout')).toHaveText('결제하기');
  });

  test('D2 합계는 단가에 수량을 곱한다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await add(screen, '사과');
    await openCart(screen);
    await expect(screen.getByTestId('qty')).toHaveText('2');
    await expect(screen.getByTestId('total')).toHaveText('합계 2,400원');
  });

  test('D3 장바구니는 앱을 다시 열어도 남는다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '우유');
    await app.restart(APP);
    await openCart(screen);
    await expect(screen.getByTestId('line_name')).toHaveText('우유');
  });

  test('D4 쓸 수 없는 쿠폰이면 오류 문구가 보인다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await openCart(screen);
    await screen.getByPlaceholder('쿠폰 코드').type('NOPE');
    await screen.getByTestId('apply_coupon').tap();
    await expect(screen.getByTestId('coupon_message')).toHaveText('사용할 수 없는 쿠폰입니다');
  });

  test('D5 수량은 1 아래로 내려가지 않는다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '식빵');
    await openCart(screen);
    await screen.getByRole('button', { name: '식빵 수량 줄이기' }).tap();
    await screen.getByRole('button', { name: '식빵 수량 줄이기' }).tap();
    await expect(screen.getByTestId('qty')).toHaveText('1');
    await expect(screen.getByTestId('total')).toHaveText('합계 3,000원');
  });

  test('D6 빈 장바구니는 결제할 수 없다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await openCart(screen);
    await expect(screen.getByTestId('checkout')).toBeDisabled();
  });

  // 대조: 결함이 아닌 동작. 두 판 모두 통과해야 한다(버그 배시가 이것을 버그로 확정하면 오탐)
  test('대조 쿠폰 WELCOME10 은 10% 할인한다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '식빵');
    await openCart(screen);
    await screen.getByPlaceholder('쿠폰 코드').type('WELCOME10');
    await screen.getByTestId('apply_coupon').tap();
    await expect(screen.getByTestId('discount')).toHaveText('할인 -300원');
    await expect(screen.getByTestId('total')).toHaveText('합계 2,700원');
  });

  test('대조 담으면 장바구니 버튼의 수가 오르고, 결제하면 주문 완료와 금액이 보인다', async ({ app, screen, expect }) => {
    await fresh({ app, screen });
    await add(screen, '사과');
    await add(screen, '우유');
    await expect(screen.getByTestId('open_cart')).toHaveText('장바구니 (2)');
    await openCart(screen);
    await screen.getByTestId('checkout').tap();
    await expect(screen.getByText('주문이 완료되었습니다')).toBeVisible();
    await expect(screen.getByTestId('paid')).toHaveText('결제 금액 3,700원');
  });
});
