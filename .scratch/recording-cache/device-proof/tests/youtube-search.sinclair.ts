// 실기기 증명(recording-cache 12): YouTube 검색 — 녹화 → 재생. 정책 exact/6(gone·바뀌는 글자)에서도 모델 없이 재생되는지.
import { test } from '@sinclair/runner';

test('YouTube 에서 검색한다', async ({ agent, app }) => {
  await app.restart('com.google.android.youtube');
  await agent.act('YouTube 앱에서 "florence guerin 영화" 를 검색해 검색 결과 목록을 연다');
  await agent.assert('검색 결과 목록이 보인다');
});
