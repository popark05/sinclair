// 실기기 증명(recording-cache 12): 검색 기록 맨 위 항목을 다른 검색어로 바꾼다(다음 테스트의 gap 이 옛 값을 다시 치지 않는지 보려고). 이름이 앞서야 먼저 돈다.
import { test } from '@sinclair/runner';

test('YouTube 에서 다른 검색어를 검색한다', async ({ agent, app }) => {
  await app.restart('com.google.android.youtube');
  await agent.act('YouTube 앱에서 "다큐멘터리" 를 검색해 검색 결과 목록을 연다');
  await agent.assert('검색 결과 목록이 보인다');
});
