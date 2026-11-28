// 실기기 증명(recording-cache 12, iPhone): 설정 검색창에 목표에 적힌 글자 입력 — 녹화 → 재생. 입력값은 목표에 적힌 값이라 gap 이 아니다.
import { test } from '@sinclair/runner';

test('iPhone 설정 검색창에 배터리를 입력한다', async ({ agent, app }) => {
  await app.restart('com.apple.Preferences');
  await agent.act('설정 앱 첫 화면의 검색창에 "배터리" 를 입력한다');
  await agent.assert('검색창에 "배터리" 가 입력되어 있다');
});
