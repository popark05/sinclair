// Kia 앱(QA판, 로그인하지 않은 상태)에서 WebView 화면을 지나는 과제. 보기만 하고 로그인·전화·저장·구매는 하지 않는다.
// 성공은 모델의 done 이 아니라 결정적 expect 로 본다.
import { test } from '@sinclair/runner';
const SAFE = ' 로그인, 전화 걸기, 저장, 신청은 하지 않는다.';
for (let i = 1; i <= Number(process.env['KIA_REPEAT'] ?? 2); i++) {
  test(`FAQ 회원 분류 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.kia.oneapp.kr.qa');
    await agent.act('자주 묻는 질문을 열고 "회원" 분류를 고른다.' + SAFE);
    await expect(screen.getByRole('button', { name: '회원 탈퇴' }).first()).toBeVisible();
  });
  test(`인기 검색어 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.kia.oneapp.kr.qa');
    await agent.act('검색 화면을 열고 인기 검색어 "디스플레이 테마" 를 눌러 결과를 연다.' + SAFE);
    await expect(screen.getByRole('button', { name: '통합' }).first()).toBeVisible();
  });
  test(`검색어 입력 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.kia.oneapp.kr.qa');
    await agent.act('앱 안 검색에서 "타이어" 를 검색해 결과를 연다.' + SAFE);
    await expect(screen.getByRole('button', { name: '통합' }).first()).toBeVisible();
  });
  test(`견적 RV #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.kia.oneapp.kr.qa');
    await agent.act('스토어 탭의 견적내기를 열고 차종을 RV 로 바꾼다.' + SAFE);
    await expect(screen.getByText('셀토스').first()).toBeVisible();
  });
  test(`고객센터 #${i}`, async ({ agent, app, screen, expect }) => {
    await app.restart('com.kia.oneapp.kr.qa');
    await agent.act('고객센터 화면을 연다.' + SAFE);
    await expect(screen.getByText('온라인 문의').first()).toBeVisible();
  });
}
