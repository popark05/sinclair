// 실기기 증명(recording-cache 12, iPhone): 설정 > 일반 > 정보 화면 열기 — 녹화 → 재생. 탐색만이라 입력값이 없다(gap 없음).
import { test } from '@sinclair/runner';

test('iPhone 설정에서 일반 > 정보 화면을 연다', async ({ agent, app }) => {
  await app.restart('com.apple.Preferences');
  await agent.act('설정 앱에서 일반 > 정보 화면을 연다');
  await agent.assert('정보 화면이 열려 있다');
});
