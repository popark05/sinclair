// 녹화 캐시(recording-cache 01): act 를 스테이징했다가 그 뒤 검증 스텝이 통과했으면 Attempt 끝에 저장소에 커밋한다.
import { describe, it, expect as vexpect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CACHE_KEY, parseCacheEntry, type RunEvent, type SemanticNode } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN, cacheStoreContractSuite, createMemoryCacheStore, SAMPLE_CACHE_ENTRY as SAMPLE_ENTRY } from '@sinclair/protocol/testing';
import { scriptedExecutor, DEFAULT_SETTLE_CAP_MS } from '@sinclair/agent';
import { runTests, cacheKey, createFileCacheStore, CACHE_POLICY } from '../src/index.ts';

const fixture = (name: string) => path.resolve(import.meta.dirname, 'fixtures', name);
const engine = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const loginScript = () => scriptedExecutor([
  { name: 'type', input: { ref: '@e2', text: 'qa' } },
  { name: 'tap', input: { ref: '@e4' } },
  { name: 'done', input: { summary: '"환영합니다" 가 보인다' } },
]);
const acts = (events: RunEvent[]) => events.filter((e): e is Extract<RunEvent, { type: 'step.recorded' }> => e.type === 'step.recorded' && e.kind === 'act');

describe('cacheKey', () => {
  it('64자 16진수, instruction 정규화(CRLF·NFC·앞뒤 공백)에 같고, 테스트·앱·반복 번호·엔진이 다르면 다르다', () => {
    const base = { testId: 't', engine: 'mobile', app: 'com.a', instruction: '로그인', callIndex: 0 };
    const k = cacheKey(base);
    vexpect(CACHE_KEY.test(k)).toBe(true);
    vexpect(CACHE_POLICY).toBe('exact/8'); // exact/3: 입력창은 이름만 라벨(담긴 글자는 정체가 아니다, 2026-11-14 실기기). exact/4: 이번 실행의 값을 입력한 옛 녹화는 모두 버린다(gap, recording-cache 08)
    vexpect(cacheKey({ ...base, instruction: ' 로그인\r\n' })).toBe(k);
    vexpect(cacheKey({ ...base, instruction: '로그인'.normalize('NFD') })).toBe(k);
    for (const diff of [{ testId: 'u' }, { app: 'com.b' }, { callIndex: 1 }, { engine: 'fake' }, { instruction: '로그인 해' }]) vexpect(cacheKey({ ...base, ...diff })).not.toBe(k);
  });
});

describe('runTests · 녹화 캐시 기록', () => {
  it('act 뒤 검증(expect)이 통과하면 그 act 의 녹화가 저장소에 남는다: 키는 cacheKey, 항목은 계약을 통과, 스텝 cache 는 live', async () => {
    const store = createMemoryCacheStore();
    const report = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(report.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(report.events)).toEqual([vexpect.objectContaining({ cache: 'live' })]);
    const key = cacheKey({ testId: '에이전트가 로그인한다', engine: 'fake', app: 'com.app', instruction: '아이디 qa 로 로그인해줘', callIndex: 0 });
    const entry = await store.read(key);
    vexpect(parseCacheEntry(entry).ok).toBe(true);
    vexpect(entry!.actions.map((a) => [a.tool, a.target?.label ?? a.target?.placeholder])).toEqual([['type', '아이디'], ['tap', '로그인']]);
    vexpect(report.tests[0]!.cache).toEqual({ saved: 1, unconfirmed: 0, evicted: 0 });
    // 찾기 정보(recording-edit 01): 키를 만든 값 그대로 — 그 값으로 다시 만든 키가 저장 키와 같다
    const about = { testId: '에이전트가 로그인한다', engine: 'fake', app: 'com.app', instruction: '아이디 qa 로 로그인해줘', callIndex: 0 };
    vexpect(entry!.about).toEqual(about);
    vexpect(cacheKey(entry!.about!)).toBe(key);
  });

  // 웹(spec 0004): 화면 트리에 앱 패키지가 없다 — 앱은 지금 위치의 origin. 같은 사이트에서만 재생되고, 경로·질의가 달라도 같은 녹화
  it('웹: 녹화 키의 앱은 location 의 origin(경로·질의는 빼고)', async () => {
    const store = createMemoryCacheStore();
    const web = engine();
    const observe = web.observe.bind(web);
    web.observe = async (o) => ({ ...(await observe(o)), location: 'https://shop.example.com/login?next=%2F' }); // 웹 엔진처럼 늘 지금 URL
    const report = await runTests([fixture('agent-login.sinclair.ts')], { engine: web, timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(report.tests[0]).toMatchObject({ result: 'passed', cache: { saved: 1 } });
    vexpect(await store.read(cacheKey({ testId: '에이전트가 로그인한다', engine: 'fake', app: 'https://shop.example.com', instruction: '아이디 qa 로 로그인해줘', callIndex: 0 }))).toBeDefined();
  });

  it('뒤에 검증이 없으면(또는 검증 전에 실패하면) 저장하지 않는다', async () => {
    const store = createMemoryCacheStore();
    const report = await runTests([fixture('agent-login-unverified.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(report.tests[0]).toMatchObject({ result: 'passed', cache: { saved: 0, unconfirmed: 1 } });
    vexpect(store.size()).toBe(0);
  });

  it('같은 목표의 반복은 callIndex 로 따로 키를 갖고, 검증된 첫째만 저장된다', async () => {
    const store = createMemoryCacheStore();
    const exec = scriptedExecutor([
      { name: 'type', input: { ref: '@e2', text: 'qa' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: 'ok' } },
      { name: 'type', input: { ref: '@e2', text: 'qa' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: 'ok' } },
    ]);
    const report = await runTests([fixture('agent-login-twice.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(report.tests[0]).toMatchObject({ result: 'passed', cache: { saved: 1, unconfirmed: 1 } });
    const k = (i: number) => cacheKey({ testId: '로그인 두 번', engine: 'fake', app: 'com.app', instruction: '아이디 qa 로 로그인해줘', callIndex: i });
    vexpect(await store.read(k(0))).toBeDefined();
    vexpect(await store.read(k(1))).toBeUndefined();
  });

  it('cache 옵션이 없거나 mode off 면 스텝에 cache 가 없고 아무것도 쓰지 않는다', async () => {
    const store = createMemoryCacheStore();
    const off = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store, mode: 'off' } });
    vexpect(acts(off.events)[0]!.cache).toBeUndefined();
    vexpect(store.size()).toBe(0);
    const none = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() } });
    vexpect(acts(none.events)[0]!.cache).toBeUndefined();
    vexpect(none.tests[0]!.cache).toBeUndefined();
  });

  it('저장소 쓰기가 실패해도 테스트 결과는 그대로이고 경고만 남는다', async () => {
    const store = createMemoryCacheStore();
    store.write = async () => { throw new Error('디스크 가득'); };
    const report = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(report.tests[0]).toMatchObject({ result: 'passed', warnings: [vexpect.stringMatching(/녹화 캐시 저장 실패.*디스크 가득/)] });
  });
});

describe('runTests · 녹화 재생', () => {
  const noModel = { next: () => Promise.reject(new Error('모델을 부르면 안 된다')) };

  it('같은 테스트를 다시 돌리면 녹화를 재생한다: 실행기를 부르지 않고 act 스텝은 cache replayed·modelCalls 0·"재생 2/2", 테스트 통과', async () => {
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    const again = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: noModel }, cache: { store } });
    vexpect(again.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(again.events)).toEqual([vexpect.objectContaining({ cache: 'replayed', modelCalls: 0, instruction: vexpect.stringMatching(/^act "아이디 qa 로 로그인해줘" → 재생 2\/2$/) })]);
  });

  it('재생 끝 대기 상한(cache.settleCapMs): 계속 바뀌는 화면(자동재생 영상)에서 그 상한에 끝난다 — 기본은 DEFAULT_SETTLE_CAP_MS(4초)', async () => {
    vexpect(DEFAULT_SETTLE_CAP_MS).toBe(4_000); // 실기 YouTube 검색 결과는 Enter 뒤 1.2~2.3초에 마지막 변화(2026-11-14)
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    // 로그인 뒤 홈 화면에 자막처럼 계속 바뀌는 노드
    let tick = 0;
    const live = engine();
    const observe = live.observe.bind(live);
    live.observe = async (o) => { const r = await observe(o); if (JSON.stringify(r.root).includes('환영합니다')) r.root.children = [...(r.root.children ?? []), { ref: '@sub', role: 'view', name: `자막 ${tick++}` }]; return r; };
    const started = Date.now();
    const again = await runTests([fixture('agent-login.sinclair.ts')], { engine: live, timeoutMs: 500, agent: { executor: noModel }, cache: { store, settleCapMs: 300 } });
    vexpect(again.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(again.events)[0]).toMatchObject({ cache: 'replayed' });
    vexpect(Date.now() - started).toBeLessThan(2_500); // 기본 상한(4초)이 아니라 준 상한에서 끝났다
  });

  it('녹화가 없으면 live 로 돈다(실행기 호출)', async () => {
    const store = createMemoryCacheStore();
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'live', modelCalls: 3 });
  });

  it('첫 액션 전에 어긋나면(대상이 없음) live 로 돌고, 저장소 읽기 오류는 미스로 본다(경고)', async () => {
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    // 아이디 칸의 placeholder 가 바뀐 화면: 첫 액션부터 녹화와 맞지 않는다
    const changed: SemanticNode = structuredClone(LOGIN_SCREEN); changed.children![1] = { ...changed.children![1]!, placeholder: '아이디(이메일)' };
    const moved = new FakeEngine({ root: changed, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: moved, timeoutMs: 500, agent: { executor: loginScript() }, cache: { store, findTimeoutMs: 100 } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'live', modelCalls: 3 });
    const broken = createMemoryCacheStore();
    broken.read = async () => { throw new Error('네트워크'); };
    const r2 = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store: broken } });
    vexpect(r2.tests[0]).toMatchObject({ result: 'passed', warnings: [vexpect.stringMatching(/녹화 캐시 읽기 실패.*네트워크/)] });
  });
});

describe('runTests · 이어받기와 지우기', () => {
  it('재생이 중간에 어긋나면 그 화면부터 에이전트가 이어받는다: 접두부 안내, cache handed-off, 성공·검증 뒤 녹화는 재생분 + 이어받은 분으로 갱신', async () => {
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    // 로그인 버튼 이름이 바뀐 앱: 아이디 입력(1/2)까지 재생되고 버튼에서 어긋난다
    const renamed: SemanticNode = structuredClone(LOGIN_SCREEN); renamed.children![3] = { ...renamed.children![3]!, name: '로그인하기' };
    const exec = scriptedExecutor([{ name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '환영합니다' } }]);
    const app2 = new FakeEngine({ root: renamed, onTap: (n) => (n.name === '로그인하기' ? HOME_SCREEN : undefined) });
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: app2, timeoutMs: 500, agent: { executor: exec }, cache: { store, findTimeoutMs: 100 } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed', cache: { saved: 1, unconfirmed: 0 } });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'handed-off', modelCalls: 2, instruction: vexpect.stringMatching(/재생 1\/2 뒤 이어받음\(.*로그인.*\) → tap @e4/) });
    vexpect(exec.requests[0]!.handOff).toMatch(/type textbox \[아이디\]/);
    const key = cacheKey({ testId: '에이전트가 로그인한다', engine: 'fake', app: 'com.app', instruction: '아이디 qa 로 로그인해줘', callIndex: 0 });
    vexpect((await store.read(key))!.actions.map((a) => a.summary)).toEqual(['type textbox [아이디]', 'tap button "로그인하기"']);
  });

  it('재생에 쓴 녹화가 검증 실패와 함께였으면 지운다(다음엔 라이브로 다시 녹화)', async () => {
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    const key = cacheKey({ testId: '에이전트가 로그인한다', engine: 'fake', app: 'com.app', instruction: '아이디 qa 로 로그인해줘', callIndex: 0 });
    vexpect(await store.read(key)).toBeDefined();
    const r = await runTests([fixture('agent-login-broken.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: { next: () => Promise.reject(new Error('x')) } }, cache: { store } });
    vexpect(r.tests[0]).toMatchObject({ result: 'failed' });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'replayed' });
    vexpect(await store.read(key)).toBeUndefined();
    vexpect(r.tests[0]!.cache).toMatchObject({ evicted: 1 });
  });
});

describe('runTests · 캐시 모드(recording-cache 04)', () => {
  const noModel = { next: () => Promise.reject(new Error('모델을 부르면 안 된다')) };
  const recorded = async () => {
    const store = createMemoryCacheStore();
    await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    return store;
  };
  const renamedApp = () => {
    const renamed: SemanticNode = structuredClone(LOGIN_SCREEN); renamed.children![3] = { ...renamed.children![3]!, name: '로그인하기' };
    return new FakeEngine({ root: renamed, onTap: (n) => (n.name === '로그인하기' ? HOME_SCREEN : undefined) });
  };

  it('read-only: 재생은 하지만 라이브로 돈 act 를 기록하지 않고, 실패해도 지우지 않는다', async () => {
    const empty = createMemoryCacheStore();
    const live = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store: empty, mode: 'read-only' } });
    vexpect(acts(live.events)[0]).toMatchObject({ cache: 'live' });
    vexpect(empty.size()).toBe(0);
    const store = await recorded();
    const broken = await runTests([fixture('agent-login-broken.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: noModel }, cache: { store, mode: 'read-only' } });
    vexpect(acts(broken.events)[0]).toMatchObject({ cache: 'replayed' });
    vexpect(store.size()).toBe(1);
  });

  it('strict: 녹화가 없으면 모델을 부르지 않고 실패(cache-miss)', async () => {
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, retries: 2, agent: { executor: noModel }, cache: { store: createMemoryCacheStore(), mode: 'strict' } });
    vexpect(r.tests[0]).toMatchObject({ result: 'failed', errorCode: 'cache-miss', attempts: 1, error: vexpect.stringMatching(/녹화가 없음/) }); // 결정적 판정이라 재시도하지 않는다
  });

  it('strict: 재생이 어긋나면 이어받지 않고 실패(cache-stale), 녹화는 그대로', async () => {
    const store = await recorded();
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: renamedApp(), timeoutMs: 500, agent: { executor: noModel }, cache: { store, mode: 'strict', findTimeoutMs: 100 } });
    vexpect(r.tests[0]).toMatchObject({ result: 'failed', errorCode: 'cache-stale', error: vexpect.stringMatching(/재생 1\/2.*로그인/) });
    vexpect(store.size()).toBe(1);
  });

  it('strict: 녹화대로 재생되면 통과하고 재시도에서도 재생한다', async () => {
    const store = await recorded();
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: noModel }, cache: { store, mode: 'strict' } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'replayed' });
  });

  it('read-write(기본): 재시도 Attempt 는 재생하지 않고 라이브로 돈다', async () => {
    const store = await recorded();
    const r = await runTests([fixture('agent-login-broken.sinclair.ts')], { engine: engine(), timeoutMs: 500, retries: 1, agent: { executor: loginScript() }, cache: { store } });
    vexpect(acts(r.events).map((e) => e.cache)).toEqual(['replayed', 'live']);
  });
});

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-cache-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
cacheStoreContractSuite('file', () => createFileCacheStore(dir), SAMPLE_ENTRY);

describe('createFileCacheStore', () => {
  it('<dir>/<key>.json 에 쓰고, 계약을 통과하지 못하는 파일은 미스로 본다', async () => {
    const store = createFileCacheStore(dir);
    const key = 'b'.repeat(64);
    await store.write(key, SAMPLE_ENTRY);
    vexpect(fs.existsSync(path.join(dir, `${key}.json`))).toBe(true);
    fs.writeFileSync(path.join(dir, `${key}.json`), '{"schema":"rc-0"}');
    vexpect(await store.read(key)).toBeUndefined();
  });
});

describe('runTests · 이번 실행의 값(gap, recording-cache 08)', () => {
  /** 인증 화면: 화면에 코드가 떠 있고, 메모 칸·코드 칸·확인 버튼 */
  const codeScreen = (code: string): SemanticNode => ({ ref: '@e0', role: 'root', children: [
    { ref: '@e1', role: 'text', text: `인증 코드 ${code}` },
    { ref: '@e2', role: 'textbox', testId: 'memo', placeholder: '메모' },
    { ref: '@e3', role: 'textbox', testId: 'otp', placeholder: '코드' },
    { ref: '@e4', role: 'button', name: '확인' },
  ] });
  const verified: SemanticNode = { ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '인증되었습니다' }] };
  const codeApp = (code: string) => new FakeEngine({ root: codeScreen(code), onTap: (n) => (n.name === '확인' ? verified : undefined) });
  const codeScript = (code: string) => scriptedExecutor([
    { name: 'type', input: { ref: '@e2', text: '점검' } },
    { name: 'type', input: { ref: '@e3', text: code } },
    { name: 'tap', input: { ref: '@e4' } },
    { name: 'done', input: { summary: '인증되었습니다' } },
  ]);
  const KEY = cacheKey({ testId: '에이전트가 인증한다', engine: 'fake', app: '', instruction: '화면의 인증 코드를 입력하고 확인', callIndex: 0 });
  const recordedCode = async () => {
    const store = createMemoryCacheStore();
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: codeApp('482913'), timeoutMs: 500, agent: { executor: codeScript('482913') }, cache: { store } });
    return { store, r };
  };

  it('화면에서 읽은 코드를 입력한 act 는 그 앞까지만 gap 항목으로 저장한다 — 옛 코드가 저장소에 남지 않는다', async () => {
    const { store, r } = await recordedCode();
    vexpect(r.tests[0]).toMatchObject({ result: 'passed', cache: { saved: 1 } });
    const entry = (await store.read(KEY))!;
    vexpect(entry.actions.map((a) => a.summary)).toEqual(['type textbox [메모]']);
    vexpect(entry.gap).toEqual({ reason: 'minted-token' });
    vexpect(entry.end.anchors).toEqual([]);
    vexpect(JSON.stringify(entry)).not.toContain('482913');
  });

  it('첫 액션부터 gap 이면 재생할 앞부분이 없어 저장하지 않는다', async () => {
    const store = createMemoryCacheStore();
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e3', text: '482913' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '인증되었습니다' } }]);
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: codeApp('482913'), timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(store.size()).toBe(0);
  });

  it('다시 돌리면 앞 액션만 재생하고 이어받는다: 이번 화면의 새 코드를 에이전트가 읽어 입력하고, 항목은 그대로 유지된다(옛 코드를 치지 않는다)', async () => {
    const { store } = await recordedCode();
    const app2 = codeApp('771204');
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e3', text: '771204' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '인증되었습니다' } }]);
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: app2, timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'handed-off', instruction: vexpect.stringMatching(/재생 1\/1 뒤 이어받음\(이번 실행의 값이 필요함\(minted-token\)/) });
    vexpect(app2.performed.filter((p) => p.action === 'type').map((p) => p.arg)).toEqual(['점검', '771204']); // 옛 코드 482913 은 입력되지 않았다
    vexpect(exec.requests[0]!.handOff).toMatch(/입력하기 직전에 멈췄다/); // gap 이어받기 안내가 에이전트에 간다
    const entry = (await store.read(KEY))!;
    vexpect(entry.actions.map((a) => a.summary)).toEqual(['type textbox [메모]']);
    vexpect(entry.gap).toEqual({ reason: 'minted-token' });
    vexpect(JSON.stringify(entry)).not.toContain('771204');
  });

  it('strict: gap 항목은 어긋남이 아니다 — 재생은 앞 액션까지, 값은 live 로 얻는다(cache-stale 로 실패하지 않는다)', async () => {
    const { store } = await recordedCode();
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: codeApp('771204'), timeoutMs: 500, agent: { executor: scriptedExecutor([{ name: 'type', input: { ref: '@e3', text: '771204' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '인증되었습니다' } }]) }, cache: { store, mode: 'strict' } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(acts(r.events)[0]).toMatchObject({ cache: 'handed-off' });
  });
});

describe('runTests · 녹화 안 한 이유(recording-cache 11)', () => {
  const twin = (): FakeEngine => new FakeEngine({
    root: { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', name: '확인' }, { ref: '@e2', role: 'button', name: '확인' }] },
    onTap: () => HOME_SCREEN,
  });

  it('대상이 화면에서 하나로 정해지지 않으면(같은 모양 둘) 저장하지 않고, 이유를 결과와 스텝 줄에 남긴다', async () => {
    const store = createMemoryCacheStore();
    const exec = scriptedExecutor([{ name: 'tap', input: { ref: '@e1' } }, { name: 'done', input: { summary: '환영합니다' } }]);
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: twin(), timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(r.tests[0]).toMatchObject({ result: 'passed' });
    vexpect(store.size()).toBe(0);
    vexpect(r.tests[0]!.cache).toMatchObject({ saved: 0, notRecorded: [{ stepIndex: 0, reason: 'ambiguous-target' }] });
    vexpect(acts(r.events)[0]!.instruction).toMatch(/\[녹화 안 함: 대상이 화면에서 하나로 정해지지 않음\]/);
  });

  it('첫 입력부터 이번 실행의 값이면 그 이유(first-gap)를 남긴다', async () => {
    const store = createMemoryCacheStore();
    const code: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '인증 코드 482913' }, { ref: '@e2', role: 'textbox', testId: 'otp', placeholder: '코드' }, { ref: '@e3', role: 'button', name: '확인' }] };
    const app = new FakeEngine({ root: code, onTap: (n) => (n.name === '확인' ? { ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '인증되었습니다' }] } : undefined) });
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e2', text: '482913' } }, { name: 'tap', input: { ref: '@e3' } }, { name: 'done', input: { summary: '인증되었습니다' } }]);
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: app, timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(r.tests[0]!.cache).toMatchObject({ notRecorded: [{ stepIndex: 0, reason: 'first-gap' }] });
    vexpect(acts(r.events)[0]!.instruction).toMatch(/\[녹화 안 함: 첫 입력부터 이번 실행의 값\]/);
  });

  it('gap 으로 앞부분만 저장했으면 gapped 로 센다(저장은 saved 에도 들어간다)', async () => {
    const store = createMemoryCacheStore();
    const code: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '인증 코드 482913' }, { ref: '@e2', role: 'textbox', testId: 'memo', placeholder: '메모' }, { ref: '@e3', role: 'textbox', testId: 'otp', placeholder: '코드' }, { ref: '@e4', role: 'button', name: '확인' }] };
    const app = new FakeEngine({ root: code, onTap: (n) => (n.name === '확인' ? { ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '인증되었습니다' }] } : undefined) });
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e2', text: '점검' } }, { name: 'type', input: { ref: '@e3', text: '482913' } }, { name: 'tap', input: { ref: '@e4' } }, { name: 'done', input: { summary: '인증되었습니다' } }]);
    const r = await runTests([fixture('agent-code.sinclair.ts')], { engine: app, timeoutMs: 500, agent: { executor: exec }, cache: { store } });
    vexpect(r.tests[0]!.cache).toMatchObject({ saved: 1, gapped: 1 });
    vexpect(r.tests[0]!.cache).not.toHaveProperty('notRecorded');
  });

  it('녹화가 잘 저장되면 새 키는 없다 — 기존 요약 모양 그대로', async () => {
    const store = createMemoryCacheStore();
    const r = await runTests([fixture('agent-login.sinclair.ts')], { engine: engine(), timeoutMs: 500, agent: { executor: loginScript() }, cache: { store } });
    vexpect(r.tests[0]!.cache).toEqual({ saved: 1, unconfirmed: 0, evicted: 0 });
    vexpect(acts(r.events)[0]!.instruction).not.toMatch(/녹화 안 함/);
  });
});
