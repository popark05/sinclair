// 프로세스 정리 검증용(모델 없음): iPhone 러너(xcodebuild)를 실제로 띄우기 위한 최소 테스트.
import { test } from '@sinclair/runner';

test('iPhone 설정 앱이 열린다', async ({ app, screen, expect }) => {
  await app.restart('com.apple.Preferences');
  await expect(screen.getByText('설정', { exact: true })).toBeVisible();
});
