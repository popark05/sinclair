// 실기기 증명(recording-cache 12): 화면에서 읽은 값을 입력 = 이번 실행의 값(gap). 목표에는 값이 없고 검색 기록 화면에만 보인다.
import { test } from '@sinclair/runner';

test('YouTube 검색창에 검색 기록 맨 위 항목을 옮겨 적는다', async ({ agent, app }) => {
  await app.restart('com.google.android.youtube');
  await agent.act('YouTube 앱에서 검색을 열고, 검색 기록 맨 위 항목의 글자를 읽어 그대로 검색창에 입력한다');
  await agent.assert('검색창에 글자가 입력되어 있다');
});
