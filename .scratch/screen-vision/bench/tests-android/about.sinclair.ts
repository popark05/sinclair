// 턴 시간 측정(screen-vision 01, Android): 같은 act 를 다섯 번. 성공은 모델의 done 이 아니라 결정적 expect 로 본다.
import { test } from '@sinclair/runner';

for (let i = 1; i <= 5; i++) {
  test(`설정 > 휴대전화 정보 > 소프트웨어 정보 열기 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.android.settings');
    await agent.act('설정 앱에서 휴대전화 정보 > 소프트웨어 정보 화면을 연다');
    await expect(screen.getByText(/^(안드로이드 버전|Android 버전|Android version)$/).first()).toBeVisible();
  });
}
