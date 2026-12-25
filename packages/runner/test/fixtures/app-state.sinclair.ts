import { test, expect } from '../../src/index.ts';

test('처음 설치한 상태에서 권한을 정해 시작', async ({ app, screen }) => {
  await app.reset('com.android.settings', { permissions: { camera: 'allow' } });
  await expect(screen.getByRole('button', { name: '설정 검색' })).toBeVisible();
  await app.setPermissions({ location: 'deny' });
});
