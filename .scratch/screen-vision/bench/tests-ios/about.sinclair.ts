// 턴 시간 측정(screen-vision 01, iPhone): 같은 act 를 다섯 번. 성공은 모델의 done 이 아니라 결정적 expect 로 본다.
import { test } from '@sinclair/runner';

for (let i = 1; i <= 5; i++) {
  test(`설정 > 일반 > 정보 열기 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.apple.Preferences');
    await agent.act('설정 앱에서 일반 > 정보 화면을 연다');
    await expect(screen.getByText(/^(iOS 버전|iOS Version)$/).first()).toBeVisible();
  });
}
