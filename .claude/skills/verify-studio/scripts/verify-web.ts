// verify-studio 웹 모드(studio-web 04): 빌드된 Studio(Electron)를 Playwright _electron 으로 띄워 **웹 기기**(작업 프로세스의 헤드리스 Chromium)로
// 사용자 경로를 끝까지 구동한다: 웹 기기 고르기 → 주소 칸으로 로그인 페이지 → 스냅샷(1280×800) → 화면 클릭 = 클릭 + Inspector(locator 후보 testId)
// → 트리 검색 → 현재 앱 = 지금 URL → 에이전트 세션(처음부터 = 그 URL 새 탭) → 판정·요소 판정 → 내보내기(app.restart(URL))·녹화 저장
// → Cycle 로 실행(웹 타깃, 기기 조건 없음) → 테스트 탭 실행·실패에서 멈춤·트레이스 → 내보낸 테스트를 웹 엔진으로 돌려 통과(자연어는 녹화 재생, act 모델 0회).
// 가짜 Claude API(기본) 또는 --real(~/.config/sinclair/env 의 실제 키). 기기 USB 는 건드리지 않는다(빈 디바이스 서버를 발견 파일로).
// 사용: node --experimental-transform-types --no-warnings .claude/skills/verify-studio/scripts/verify-web.ts [--no-build] [--real]
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createDeviceServer, serveHttp } from '../../../../packages/device-layer/src/index.ts';
import { createWebEngine } from '../../../../packages/engine-web/src/index.ts';
import { agentFromEnv, createClaudeExecutor } from '../../../../packages/agent/src/index.ts';
import { runTests, createHttpCacheStore } from '../../../../packages/runner/src/index.ts';
import type { RunEvent } from '../../../../packages/protocol/src/index.ts';
import { fakeClaudeApi, loadEnvFile, startVerifyControlPlane, type FakeApi } from './lib.ts';

const repo = path.resolve(import.meta.dirname, '../../../..');
const studioDir = path.join(repo, 'apps/studio');
const studioRequire = createRequire(path.join(studioDir, 'package.json'));
const { _electron: electron, chromium } = studioRequire('playwright-core') as typeof import('playwright-core');
const electronBin = studioRequire('electron') as unknown as string;
const argv = process.argv.slice(2);
const REAL = argv.includes('--real');
const evidenceFile = path.join(repo, '.scratch/studio-web/evidence', REAL ? 'verify-studio-web-real-latest.json' : 'verify-studio-web-latest.json');
const shotDir = path.join(repo, '.e2e/verify-studio-web');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-studio-web-'));
const cleanups: Array<() => Promise<void> | void> = [];
const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string): void => { checks.push({ name, ok, ...(detail ? { detail } : {}) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 실패 때 화면을 남기려고 */
let failShot: (() => Promise<void>) | undefined;
const LOGIN_HTML = fs.readFileSync(path.join(repo, 'packages/engine-web/test/fixtures/login.html'));

async function main(): Promise<void> {
  if (!argv.includes('--no-build')) {
    console.log('Studio 빌드…');
    const b = spawnSync('pnpm', ['--filter', '@sinclair/studio', 'build'], { cwd: repo, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('Studio 빌드 실패');
  }
  fs.mkdirSync(shotDir, { recursive: true });

  // 웹 앱: 로그인 페이지(로그인을 누르면 0.3초 뒤 환영 화면)를 http 로(주소 칸은 http(s) 만)
  const site = http.createServer((_q, s) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(LOGIN_HTML); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  cleanups.push(() => new Promise<void>((r) => { site.closeAllConnections(); site.close(() => r()); }));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/login`;

  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env.ELECTRON_RUN_AS_NODE;
  // 기기 없음: 빈 디바이스 서버를 발견 파일로 — 작업 프로세스가 USB(꽂힌 실기기)를 직접 열지 않게
  const devices = await serveHttp(createDeviceServer([]));
  cleanups.push(() => devices.close());
  const discovery = path.join(tmp, 'device-rpc.json');
  fs.writeFileSync(discovery, JSON.stringify({ port: devices.port, token: devices.token, pid: process.pid, agentId: 'verify-studio-web', startedAt: new Date().toISOString() }), { mode: 0o600 });
  env.SINCLAIR_DEVICE_RPC_FILE = discovery;
  let fakeApi: FakeApi | undefined;
  if (REAL) {
    const keys = loadEnvFile(path.join(os.homedir(), '.config/sinclair/env'));
    // Studio(작업 프로세스)에는 env 로, 이 스크립트가 내보낸 테스트를 도는 실행기에는 process.env 로 — 자격 증명은 SDK 가 process.env 에서 읽는다
    Object.assign(env, keys); Object.assign(process.env, keys);
    if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) throw new Error('--real: ~/.config/sinclair/env 에 Claude 자격 증명이 없음');
  } else {
    fakeApi = await fakeClaudeApi({ userField: /id=username\b/ });
    cleanups.push(() => fakeApi!.close());
    Object.assign(env, { ANTHROPIC_BASE_URL: fakeApi.baseURL, ANTHROPIC_API_KEY: 'verify-fake-key', SINCLAIR_AGENT_MODEL_RETRIES: '0' });
    delete env.ANTHROPIC_AUTH_TOKEN; delete env.ANTHROPIC_PROFILE;
  }
  const controlPlane = await startVerifyControlPlane(repo, cleanups);
  const goal = '아이디 칸에 qa 를 입력하고 로그인 버튼을 눌러 환영 화면을 연다';
  const statement = '환영 화면이 보인다';

  // 아이디 칸의 위치: 같은 Chrome·같은 뷰포트(1280×800)로 그 페이지를 열어 잰다(화면 클릭 좌표 검사용)
  const probe = await chromium.launch({ channel: 'chrome', headless: true });
  const probePage = await (await probe.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await probePage.goto(url);
  const userBox = (await probePage.locator('#u').boundingBox())!;
  await probe.close();

  // ───────────── Studio 띄우기 ─────────────
  const t0 = Date.now();
  const userData = path.join(tmp, 'userdata');
  const studioTests = path.join(tmp, 'studio-tests');
  env.SINCLAIR_STUDIO_USER_DATA = userData;
  const studio = await electron.launch({ executablePath: electronBin, args: [studioDir], cwd: studioDir, env });
  cleanups.unshift(() => studio.close().catch(() => {}));
  const win = await studio.firstWindow();
  const shot = async (name: string) => { await win.screenshot({ path: path.join(shotDir, `${name}.png`) }); };
  failShot = () => shot('failed').catch(() => {});
  studio.process().stdout?.on('data', (d: Buffer) => { if (process.env.VERIFY_DEBUG) process.stdout.write(`[studio] ${d}`); });
  studio.process().stderr?.on('data', (d: Buffer) => { if (process.env.VERIFY_DEBUG) process.stdout.write(`[studio] ${d}`); });
  const nav = win.getByRole('navigation', { name: 'Studio 툴바' });
  // 브라우저 버전은 처음 띄운 뒤에야 안다(목록을 읽을 때 띄우지 않는다): 그 전에는 'Chromium'
  await nav.getByText(/^Chromium/).first().waitFor({ timeout: 30_000 });
  check('기기 목록에 웹 기기(Chromium, 기기 없어도)', true, (await nav.getByText(/^Chromium/).first().innerText()).trim());

  // 주소 칸 → 로그인 페이지
  const address = win.getByRole('textbox', { name: '주소', exact: true });
  await address.fill(url);
  await address.press('Enter');
  // 실시간 화면(live-stream 05): 웹 기기는 CDP screencast → 작업 프로세스 로컬 스트림 → 렌더러 canvas. 트리는 따로(Inspector)
  const screen = win.getByRole('img', { name: /^실시간 화면 Chromium/ });
  await screen.waitFor({ timeout: 30_000 });
  const tab = async (name: string): Promise<void> => { await win.getByText(name, { exact: true }).first().click(); };
  // 세션은 지도 탭의 옆 칸에 있다
  const openSession = async (): Promise<void> => { await tab('화면 흐름'); const open = win.getByRole('button', { name: '새 세션', exact: true }); if (!(await win.getByLabel('목표').isVisible())) await open.click(); };
  await tab('테스트'); // Inspector 는 테스트 탭에서만 보인다(고른 노드는 화면이 그대로면 탭을 옮겨도 남는다)
  await win.waitForFunction(() => document.querySelector('section[aria-label="Inspector"]')?.textContent?.includes('로그인'), undefined, { timeout: 30_000 });
  /** canvas 가 실제로 그렸는지: 크기와 칠해진 픽셀 수, 내용 지문 */
  const paint = () => screen.evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
    let inked = 0, sum = 0;
    for (let i = 0; i < d.length; i += 4 * 97) { if (d[i]! < 250 || d[i + 1]! < 250 || d[i + 2]! < 250) inked++; sum = (sum * 31 + d[i]! + d[i + 1]! * 7 + d[i + 2]! * 13) >>> 0; }
    return { w: el.width, h: el.height, inked, sum };
  });
  await win.waitForFunction(() => { const c = document.querySelector('canvas[aria-label^="실시간 화면"]') as HTMLCanvasElement | null; return !!c && c.width > 0; }, undefined, { timeout: 15_000 });
  const painted = await paint();
  const natural = { w: painted.w, h: painted.h };
  check('주소 칸으로 이동 → 실시간 화면(canvas, 뷰포트 1280×800, 칠해짐)·트리', natural.w === 1280 && natural.h === 800 && painted.inked > 20, `${natural.w}×${natural.h}, 칠한 표본 ${painted.inked}, 기동 ${Date.now() - t0}ms`);
  check('주소 칸이 지금 URL 을 보인다', (await address.inputValue()) === url, await address.inputValue());

  await win.getByRole('button', { name: '현재 앱' }).click();
  const toolbarStatus = win.getByRole('status', { name: '툴바 상태' });
  await toolbarStatus.getByText(/현재 페이지:|빈 탭/).waitFor({ timeout: 15_000 });
  const fgText = await toolbarStatus.innerText();
  check('현재 앱 = 지금 페이지 URL(툴바 시작 URL 칸)', fgText.includes(`현재 페이지: ${url}`) && (await nav.getByPlaceholder('https://…').inputValue()) === url, fgText);

  await win.getByRole('button', { name: '설정', exact: true }).click();
  await win.getByLabel('테스트 서버 주소').fill(controlPlane);
  await win.getByLabel('테스트 폴더').fill(studioTests);
  await win.getByRole('button', { name: '설정 저장' }).click();
  await toolbarStatus.getByText('설정을 저장했어요').waitFor({ timeout: 10_000 });

  // 화면 클릭 = 그 자리 클릭 + 노드 선택: 아이디 칸
  const box = (await screen.boundingBox())!;
  const k = Math.min(box.width / natural.w, box.height / natural.h);
  const ox = box.x + (box.width - natural.w * k) / 2, oy = box.y + (box.height - natural.h * k) / 2;
  await win.mouse.click(ox + (userBox.x + userBox.width / 2) * k, oy + (userBox.y + userBox.height / 2) * k);
  await win.getByLabel('선택한 노드 영역').waitFor({ timeout: 10_000 });
  // 실시간 화면이 클릭 뒤 바뀐다(아이디 칸에 포커스 테두리) — 스냅샷 폴링(2초)을 기다리지 않고
  const beforeClick = painted.sum;
  const changed = await win.waitForFunction(async (prev) => {
    const c = document.querySelector('canvas[aria-label^="실시간 화면"]') as HTMLCanvasElement | null;
    if (!c) return false;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let sum = 0; for (let i = 0; i < d.length; i += 4 * 97) sum = (sum * 31 + d[i]! + d[i + 1]! * 7 + d[i + 2]! * 13) >>> 0;
    return sum !== prev;
  }, beforeClick, { timeout: 2_000 }).then(() => true, () => false);
  check('실시간 화면이 클릭을 곧바로 보인다(2초 안 — 트리 폴링보다 빨리)', changed);
  const candidates = win.getByRole('list', { name: '요소 찾는 코드' });
  await win.getByText('속성', { exact: true }).first().click();
  await candidates.waitFor({ timeout: 10_000 });
  const candText = await candidates.innerText();
  check('화면 클릭 → 아이디 칸 하이라이트·locator 후보(data-testid)', candText.includes("getByTestId('username')"), candText.split('\n')[0]);
  await shot('01-inspector');
  await win.getByText('화면 트리', { exact: true }).first().click();
  await win.getByPlaceholder('역할·이름·testId').fill('로그인');
  await win.locator('section[aria-label="Inspector"]').getByText(/button "로그인"/).first().click();
  await win.getByText('속성', { exact: true }).first().click();
  const t = await candidates.innerText();
  check('트리 검색 → 노드 선택 → 역할+이름 locator', /getByRole\('button', \{ name: '로그인'/.test(t), t.split('\n')[0]);

  await openSession();

  // ───────────── 에이전트 세션: 처음부터 = 그 URL 을 새 탭으로 ─────────────
  const ready = win.getByText(/^AI 연결됨/);
  await ready.waitFor({ timeout: 30_000 });
  await win.getByRole('button', { name: /^옵션/ }).click();
  const fresh = win.getByRole('checkbox', { name: '앱 처음부터 시작' });
  check('"앱 처음부터 시작" 이 기본으로 켜짐(시작 URL)', await fresh.isChecked());
  await win.getByLabel('목표').fill(goal);
  await win.getByRole('button', { name: '실행' }).click();
  const out = win.locator('output[aria-label="세션 결과"]').or(win.getByRole('status', { name: '세션 결과' })).first();
  await out.waitFor({ timeout: REAL ? 180_000 : 60_000 });
  const resultText = await out.innerText();
  const turns = await win.getByRole('list', { name: '한 일' }).getByRole('listitem').allInnerTexts();
  check('세션 성공(턴 타임라인 + 결과)', resultText.startsWith('성공'), `${resultText.replace(/\s+/g, ' ').slice(0, 100)} | 턴: ${turns.map((s) => s.split('\n')[0]).join(' / ')}`);
  await shot('02-session');

  await win.getByRole('button', { name: '지금 화면 확인하기' }).click();
  await win.getByPlaceholder(/지금 화면이 어때야 하나요/).fill(statement);
  await win.getByRole('button', { name: '화면 확인', exact: true }).click();
  const judged = win.getByRole('list', { name: '확인한 것' }).getByRole('listitem').first();
  await judged.waitFor({ timeout: REAL ? 60_000 : 20_000 });
  check('지금 화면 판정 = 참', (await judged.innerText()).startsWith('맞아요'), (await judged.innerText()).split('\n')[0]);
  await tab('테스트');
  await win.getByText('화면 트리', { exact: true }).first().click();
  await win.getByPlaceholder('역할·이름·testId').fill('환영');
  await win.locator('section[aria-label="Inspector"]').getByText(/heading "환영합니다"/).first().click();
  await openSession();
  await win.getByRole('button', { name: '요소 확인' }).click();
  const elementItem = win.getByRole('list', { name: '확인한 것' }).getByRole('listitem').nth(1);
  await elementItem.waitFor({ timeout: 15_000 });
  const elementText = (await elementItem.innerText()).split('\n')[0]!;
  check('요소 판정 = 통과(제목 노드 · 보인다, 모델 없음)', /^맞아요 · expect\(screen\.getBy\w+\(.*\)\)\.toBeVisible\(\)$/.test(elementText), elementText);

  // ───────────── 내보내기 ─────────────
  const more = async (name: string): Promise<void> => { await win.getByRole('button', { name: '다른 방법' }).click(); await win.getByRole('menuitem', { name }).click(); };
  await more('코드 보기');
  const exportPanel = win.locator('section[aria-label="코드로 내보내기"]').or(win.getByRole('region', { name: '코드로 내보내기' })).first();
  await exportPanel.waitFor({ timeout: 10_000 });
  const testName = `Studio 웹 검증 ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
  await exportPanel.getByPlaceholder('테스트 이름').fill(testName);
  const copy = async (): Promise<string> => {
    await more('코드 복사');
    await exportPanel.getByText('코드를 복사했어요').waitFor({ timeout: 5_000 });
    return studio.evaluate(({ clipboard }) => clipboard.readText()) as Promise<string>;
  };
  const naturalCode = await copy();
  check('자연어 내보내기(app.restart(URL) + act + assert)', naturalCode.includes(`await app.restart('${url}')`) && naturalCode.includes('await agent.act(') && naturalCode.includes('await agent.assert('), `${naturalCode.split('\n').length}줄`);
  await more('녹화로 저장');
  const saved = exportPanel.getByText(/녹화로 저장했어요|녹화로 저장하지 못했어요/);
  await saved.waitFor({ timeout: 15_000 });
  check('녹화 캐시에 저장(웹 키: 엔진 web·origin)', (await saved.innerText()).startsWith('녹화로 저장했어요'), await saved.innerText());
  await exportPanel.getByText('고정 코드', { exact: true }).click();
  await exportPanel.getByPlaceholder('테스트 이름').fill(`${testName} · 결정적`);
  await sleep(300);
  const detCode = await copy();
  check('결정적 내보내기(app.restart(URL) + getByTestId·getByRole + 요소 판정 expect)', detCode.includes(`await app.restart('${url}')`) && detCode.includes("getByTestId('username')") && detCode.includes(`await ${elementText.replace(/^맞아요 · /, '')};`), detCode.split('\n').filter((l) => l.includes('screen.get')).map((l) => l.trim()).join(' | ').slice(0, 200));
  await shot('03-export');

  await exportPanel.getByText('AI 문장', { exact: true }).click();
  await exportPanel.getByPlaceholder('테스트 이름').fill(`${testName} · Cycle`);
  await more('서버에서 실행');
  const registered = exportPanel.getByText(/서버에 올렸어요: studio-\S+|서버에서 실행하지 못했어요/);
  await registered.waitFor({ timeout: 20_000 });
  const cycleId = /서버에 올렸어요: (studio-\S+)/.exec(await registered.innerText())?.[1];
  const cv = cycleId ? await (await fetch(`${controlPlane}/cycles/${cycleId}`)).json() as { targetSelectors?: Record<string, { platform?: string; deviceId?: string }> } : {};
  const sel = Object.values(cv.targetSelectors ?? {})[0];
  check('Cycle 로 실행: 웹 타깃(platform web, 기기 조건 없음 — 아무 브라우저 슬롯)', sel?.platform === 'web' && sel.deviceId === undefined, JSON.stringify(sel));

  // ───────────── 녹화 탭(recording-edit 05): 방금 저장한 녹화를 찾아 고치고(이력)·이 기기에서 재생·앞 모습으로 되돌리기 ─────────────
  await win.getByText('녹화', { exact: true }).first().click();
  const recList = win.getByRole('list', { name: '녹화 목록' });
  await recList.waitFor({ timeout: 15_000 });
  const recRow = recList.getByRole('button').filter({ hasText: testName }).first();
  await recRow.waitFor({ timeout: 10_000 });
  check('녹화 탭: 세션이 저장한 녹화가 목록에(툴바 시작 URL 의 origin 으로 거름)', true, (await recRow.innerText()).replace(/\s+/g, ' ').slice(0, 120));
  await recRow.click();
  const recSteps = win.getByRole('table', { name: '녹화 단계' });
  await recSteps.waitFor({ timeout: 10_000 });
  const rowsBefore = await recSteps.getByRole('row').count() - 1;
  await recSteps.getByRole('button', { name: '단계 지우기' }).first().click(); // 아이디 입력 — 이 페이지는 아이디 없이도 로그인된다
  await win.getByRole('textbox', { name: '고친 사람' }).fill('verify-studio');
  await win.getByRole('textbox', { name: '고친 사유' }).fill('아이디 입력 없이도 로그인됨');
  await win.getByRole('button', { name: '저장', exact: true }).click();
  const recStatus = win.getByRole('status', { name: '녹화 상태' });
  await recStatus.getByText(/저장했어요/).waitFor({ timeout: 10_000 });
  const savedKey = ((await (await fetch(`${controlPlane}/cache?q=${encodeURIComponent(testName)}`)).json()) as Array<{ key: string }>)[0]?.key;
  const savedEntry = savedKey ? await (await fetch(`${controlPlane}/cache/${savedKey}`)).json() as { actions: unknown[]; edits?: Array<{ by: string; reason: string }> } : undefined;
  check('스텝 지우고 이름·사유로 저장 → control-plane 녹화에 반영·편집 이력', rowsBefore === 2 && savedEntry?.actions.length === 1 && savedEntry.edits?.at(-1)?.by === 'verify-studio', `${rowsBefore} → ${savedEntry?.actions.length} 스텝, 이력 ${JSON.stringify(savedEntry?.edits?.at(-1) ?? null)}`);
  await win.getByRole('button', { name: '이 기기에서 재생' }).click();
  await recStatus.getByText(/끝까지 재생했어요|멈췄어요/).waitFor({ timeout: 30_000 });
  const replayText = await recStatus.innerText();
  check('이 기기에서 재생: 고친 녹화가 웹 기기에서 끝까지(모델 없음)', /1단계를 녹화대로 끝까지 재생했어요/.test(replayText), replayText);
  await win.getByRole('button', { name: '앞 모습으로 되돌리기' }).click();
  await recStatus.getByText(/앞 모습으로 되돌렸어요|앞 모습이 없어요/).waitFor({ timeout: 10_000 });
  const restored = savedKey ? await (await fetch(`${controlPlane}/cache/${savedKey}`)).json() as { actions: unknown[] } : undefined;
  check('앞 모습으로 되돌리기 → 고치기 전 녹화(스텝 2)', restored?.actions.length === 2 && (await recSteps.getByRole('row').count()) - 1 === 2, `스텝 ${restored?.actions.length}`);
  await shot('05-recordings');

  // ───────────── 테스트 탭: 실행·실패에서 멈춤·트레이스 ─────────────
  const tabFile = 'studio-web-tab.sinclair.ts';
  fs.mkdirSync(studioTests, { recursive: true });
  fs.writeFileSync(path.join(studioTests, tabFile), `import { test } from '@sinclair/runner';\n\ntest('Studio 웹 실행 · 통과', async ({ app, screen, expect }) => {\n  await app.restart('${url}');\n  await screen.getByRole('button', { name: '로그인', exact: true }).tap();\n  await expect(screen.getByText('환영합니다')).toBeVisible();\n});\n\ntest('Studio 웹 실행 · 실패', async ({ app, screen, expect }) => {\n  await app.restart('${url}');\n  await expect(screen.getByText('없는 문구 0xBADC0DE')).toBeVisible();\n});\n`);
  await win.getByText('테스트', { exact: true }).first().click();
  await win.getByRole('button', { name: tabFile }).click();
  await win.locator('.monaco-editor').waitFor({ timeout: 30_000 });
  await win.getByRole('button', { name: '모두 실행' }).click();
  const paused = win.getByRole('status', { name: '멈춤' });
  await paused.waitFor({ timeout: 60_000 });
  const pausedText = await paused.innerText();
  check('웹 기기로 실행 → 실패에서 멈춤(어디서·사유)', /실패한 자리에서 멈췄어요[\s\S]*Studio 웹 실행 · 실패/.test(pausedText) && /0xBADC0DE/.test(pausedText), pausedText.replace(/\s+/g, ' ').slice(0, 120));
  await win.getByRole('button', { name: '계속', exact: true }).click();
  const runStatus = win.getByRole('status', { name: '실행 상태' }).filter({ hasText: '끝났어요' });
  await runStatus.waitFor({ timeout: 60_000 });
  check('계속 → 끝: 통과 1 · 실패 1', /끝났어요: 통과 1 · 실패 1/.test(await runStatus.innerText()), await runStatus.innerText());
  await win.getByRole('button', { name: '트레이스 보기' }).click();
  const timeline = win.getByRole('list', { name: '타임라인' });
  await timeline.waitFor({ timeout: 15_000 });
  await timeline.getByRole('button').first().click();
  const traceImg = win.getByRole('img', { name: /트레이스 화면/ });
  await traceImg.waitFor({ timeout: 15_000 });
  const traceSize = await traceImg.evaluate((el: HTMLImageElement) => `${el.naturalWidth}×${el.naturalHeight}`);
  check('트레이스: 스텝 뒤 화면(웹 스크린샷)', traceSize === '1280×800', traceSize);
  await shot('04-trace');
  await studio.close();
  cleanups.shift();

  // ───────────── 내보낸 테스트를 웹 엔진으로(새 브라우저) ─────────────
  const suite = path.join(tmp, 'suite');
  fs.mkdirSync(suite, { recursive: true });
  const fix = (code: string) => code.replace("from '@sinclair/runner'", `from ${JSON.stringify(path.join(repo, 'packages/runner/src/index.ts'))}`);
  fs.writeFileSync(path.join(suite, '01-natural.sinclair.ts'), fix(naturalCode));
  fs.writeFileSync(path.join(suite, '02-deterministic.sinclair.ts'), fix(detCode));
  const events: RunEvent[] = [];
  const actBefore = fakeApi?.actCalls ?? 0;
  const engine = await createWebEngine({});
  cleanups.push(() => engine.dispose());
  const executor = REAL ? agentFromEnv(env).executor : createClaudeExecutor({ baseURL: fakeApi!.baseURL, apiKey: 'verify-fake-key', maxRetries: 0 });
  const report = await runTests([path.join(suite, '01-natural.sinclair.ts'), path.join(suite, '02-deterministic.sinclair.ts')], {
    engine, timeoutMs: 10_000, agent: { executor }, cache: { store: createHttpCacheStore(controlPlane), mode: 'read-write' },
    reporter: { onEvent: (e: RunEvent) => { events.push(e); } },
  });
  check('내보낸 두 테스트가 웹 엔진에서 통과', report.tests.length === 2 && report.tests.every((x) => x.result === 'passed'), report.tests.map((x) => `${x.name}=${x.result}${x.result === 'passed' ? '' : `(${(x.error ?? '').slice(0, 160)})`}`).join(', '));
  const act = events.find((e): e is Extract<RunEvent, { type: 'step.recorded' }> => e.type === 'step.recorded' && e.kind === 'act');
  check('자연어 act 는 Studio 가 저장한 녹화로 재생(act 모델 0회)', act?.cache === 'replayed' && act.modelCalls === 0 && (fakeApi?.actCalls ?? 0) === actBefore, `cache=${act?.cache} calls=${act?.modelCalls}`);
}

let failed = false;
try { await main(); } catch (err) { failed = true; await failShot?.(); console.error('중단:', err instanceof Error ? err.stack : err); checks.push({ name: '중단', ok: false, detail: err instanceof Error ? err.message : String(err) }); }
for (const c of cleanups) { try { await c(); } catch { /* 정리 실패는 무시 */ } }
fs.rmSync(tmp, { recursive: true, force: true });
const ok = !failed && checks.every((c) => c.ok);
fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
fs.writeFileSync(evidenceFile, JSON.stringify({ skill: 'verify-studio', mode: REAL ? 'web-real' : 'web', at: new Date().toISOString(), ok, checks }, null, 2) + '\n');
console.log(`${ok ? 'OK' : 'FAILED'} ${checks.filter((c) => c.ok).length}/${checks.length} — 증거 ${path.relative(repo, evidenceFile)}`);
process.exit(ok ? 0 : 1);
