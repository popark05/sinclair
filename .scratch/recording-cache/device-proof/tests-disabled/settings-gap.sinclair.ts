// 실기기 증명(recording-cache 12, iPhone): 정보 화면에서 읽은 값을 검색창에 입력 = 이번 실행의 값(gap) 후보.
import { test } from '@sinclair/runner';

test('iPhone 정보 화면의 모델 이름을 검색창에 옮겨 적는다', async ({ agent, app }) => {
  await app.restart('com.apple.Preferences');
  await agent.act('설정 앱의 일반 > 정보 화면에서 모델 이름 값을 읽고, 설정 첫 화면으로 돌아가 검색창에 그 값을 그대로 입력한다');
  await agent.assert('검색창에 글자가 입력되어 있다');
});
