// parseRunArgs: 플래그 > 환경변수 > 기본값, 필수값 누락과 잘못된 값은 AgentConfigError.
import { describe, it, expect } from 'vitest';
import { MAX_RETRIES as RUNNER_MAX_RETRIES, CANCELLED_CODE as RUNNER_CANCELLED } from '@sinclair/runner';
import { MAX_SUITE_RETRIES, CANCELLED_CODE as CP_CANCELLED } from '@sinclair/control-plane';
import { parseRunArgs, parseResumeArgs, parseDaemonArgs, parseExploreArgs, AgentConfigError, MAX_RETRIES } from '../src/index.ts';
import { parseWebView, type RunArgs } from '../src/args.ts';

const required = ['--control-plane', 'http://127.0.0.1:4780', '--cycle', 'c1', '--target', 'android', '--tests', './tests'];

describe('--trace(console-trace 02)', () => {
  const base = ['--control-plane', 'http://x', '--tests', 't'];
  it('run·daemon: off|on-failure|on, 기본 on-failure, 그 밖은 설정 오류', () => {
    expect(parseRunArgs([...base, '--cycle', 'c', '--target', 'a'], {})).toMatchObject({ trace: 'on-failure' });
    expect(parseRunArgs([...base, '--cycle', 'c', '--target', 'a', '--trace', 'off'], {})).toMatchObject({ trace: 'off' });
    expect(parseDaemonArgs([...base, '--trace', 'on'], {})).toMatchObject({ trace: 'on' });
    expect(parseDaemonArgs(base, { SINCLAIR_AGENT_TRACE: 'off' })).toMatchObject({ trace: 'off' });
    expect(() => parseRunArgs([...base, '--cycle', 'c', '--target', 'a', '--trace', 'always'], {})).toThrow(AgentConfigError);
  });
});

describe('--test-timeout·--app-notes(mobai-adoption)', () => {
  const base = ['--control-plane', 'http://x', '--tests', 't'];
  const run = [...base, '--cycle', 'c', '--target', 'a'];
  it('run·daemon: 테스트 기한은 0(끔) 이상의 정수, 없으면 싣지 않는다(러너 기본)', () => {
    expect(parseRunArgs(run, {})).not.toHaveProperty('testTimeoutMs');
    expect(parseRunArgs([...run, '--test-timeout', '0'], {})).toMatchObject({ testTimeoutMs: 0 });
    expect(parseDaemonArgs([...base, '--test-timeout', '90000'], {})).toMatchObject({ testTimeoutMs: 90000 });
    expect(parseDaemonArgs(base, { SINCLAIR_AGENT_TEST_TIMEOUT: '5000' })).toMatchObject({ testTimeoutMs: 5000 });
    for (const bad of ['-1', '십분', '1.5', '3000000000']) {
      expect(() => parseRunArgs([...run, '--test-timeout', bad], {})).toThrow(AgentConfigError);
      expect(() => parseDaemonArgs([...base, '--test-timeout', bad], {})).toThrow(AgentConfigError);
    }
  });
  it('run·daemon·explore: 앱 노트 폴더', () => {
    expect(parseRunArgs([...run, '--app-notes', 'n'], {})).toMatchObject({ appNotes: 'n' });
    expect(parseDaemonArgs(base, { SINCLAIR_AGENT_APP_NOTES: 'n' })).toMatchObject({ appNotes: 'n' });
    expect(parseExploreArgs(['--control-plane', 'http://x', '--cycle', 'c', '--target', 'a', '--goal', 'g', '--app-notes', 'n'], {})).toMatchObject({ appNotes: 'n' });
  });
});

describe('--ios-simulators(ios-backend 08)', () => {
  it('run·daemon·explore: on|off, 없으면 싣지 않는다(시뮬레이터를 쓰지 않음)', () => {
    const base = ['--control-plane', 'http://x', '--tests', 't'];
    const explore = ['--control-plane', 'http://x', '--cycle', 'c', '--target', 'a', '--goal', 'g'];
    expect(parseRunArgs(required, {})).not.toHaveProperty('iosSimulators');
    expect(parseRunArgs([...required, '--ios-simulators', 'on'], {})).toMatchObject({ iosSimulators: 'on' });
    expect(parseDaemonArgs(base, { SINCLAIR_AGENT_IOS_SIMULATORS: 'on' })).toMatchObject({ iosSimulators: 'on' });
    expect(parseExploreArgs([...explore, '--ios-simulators', 'off'], {})).toMatchObject({ iosSimulators: 'off' });
    expect(() => parseRunArgs([...required, '--ios-simulators', 'yes'], {})).toThrow(AgentConfigError);
    expect(() => parseDaemonArgs([...base, '--ios-simulators', '1'], {})).toThrow(/on\|off/);
    expect(() => parseExploreArgs([...explore, '--ios-simulators', '1'], {})).toThrow(/on\|off/);
  });
});

describe('parseRunArgs', () => {
  it('재시도 상한은 러너·control-plane·runner-agent 가 같은 숫자다(apps 가 러너를 import 하지 않아 상수를 따로 둔다)', () => {
    expect([MAX_RETRIES, MAX_SUITE_RETRIES]).toEqual([RUNNER_MAX_RETRIES, RUNNER_MAX_RETRIES]);
    expect(CP_CANCELLED).toBe(RUNNER_CANCELLED); // 취소 skipped 의 errorCode: 러너가 쓰고 Verdict 가 읽는다
  });

  it('필수값과 기본값', () => {
    expect(parseRunArgs(required, { HOME: '/home/qa' }, 'linux')).toEqual({ controlPlane: 'http://127.0.0.1:4780', cycle: 'c1', target: 'android', tests: './tests', engine: 'mobile', cache: 'read-write', trace: 'on-failure', screenshots: 'missing', spool: '/home/qa/.local/share/sinclair/spool', helperCache: '/home/qa/.local/share/sinclair/cache/helper' });
  });

  it('환경변수가 기본값을 덮고 플래그가 환경변수를 덮는다', () => {
    const env = { SINCLAIR_AGENT_CONTROL_PLANE: 'http://cp:1', SINCLAIR_AGENT_ENGINE: 'fake', SINCLAIR_AGENT_DEVICE: 'SER', SINCLAIR_AGENT_APP: 'com.x' };
    expect(parseRunArgs(['--cycle', 'c1', '--target', 't', '--tests', 'd', '--spool', '/s', '--helper-apk', '/h.apk', '--helper-cache', '/hc'], env)).toEqual({ controlPlane: 'http://cp:1', cycle: 'c1', target: 't', tests: 'd', engine: 'fake', cache: 'read-write', trace: 'on-failure', screenshots: 'missing', device: 'SER', app: 'com.x', spool: '/s', helperApk: '/h.apk', helperCache: '/hc' });
    expect(parseRunArgs([...required, '--engine', 'mobile', '--run', 'r9', '--artifacts', '/tmp/a', '--timeout', '500', '--retries', '2', '--agent', 'node-1'], env)).toMatchObject({ engine: 'mobile', run: 'r9', artifacts: '/tmp/a', timeoutMs: 500, retries: 2, agent: 'node-1', controlPlane: 'http://127.0.0.1:4780' });
    expect(parseRunArgs([...required], { ...env, SINCLAIR_AGENT_RETRIES: '1' })).toMatchObject({ retries: 1 });
    expect(() => parseRunArgs([...required, '--retries', '6'], env)).toThrow(/retries/);
    expect(() => parseRunArgs([...required, '--retries', '-1'], env)).toThrow(AgentConfigError);
  });

  it.each([
    [['--cycle', 'c1', '--target', 't', '--tests', 'd'], /control-plane/],
    [[...required, '--control-plane', 'not a url'], /control-plane.*URL/],
    [[...required, '--engine', 'firefox'], /engine/],
    [[...required, '--bogus'], /모르는 옵션/],
    [[...required, '--timeout', 'fast'], /timeout/],
    [['--control-plane', 'http://x', '--target', 't', '--tests', 'd'], /cycle/],
  ])('잘못된 인자 %j', (argv, pattern) => {
    expect(() => parseRunArgs([...argv], {})).toThrow(AgentConfigError);
    expect(() => parseRunArgs([...argv], {})).toThrow(pattern);
  });

  it('--update-screenshots: 사람이 돌리면 없는 기준만 만들고, CI 와 데몬은 쓰지 않는다(spec 0006)', () => {
    expect(parseRunArgs([...required], { CI: 'true' })).toMatchObject({ screenshots: 'none' });
    expect(parseRunArgs([...required], { CI: 'false' })).toMatchObject({ screenshots: 'missing' });
    expect(parseRunArgs([...required, '--update-screenshots', 'all'], { CI: 'true' })).toMatchObject({ screenshots: 'all' });
    expect(() => parseRunArgs([...required, '--update-screenshots', 'yes'], {})).toThrow(/update-screenshots/);
    const daemon = ['--control-plane', 'http://x', '--tests', 'd'];
    expect(() => parseDaemonArgs([...daemon, '--update-screenshots', 'all'], {})).toThrow(/모르는 옵션/);
    expect(parseDaemonArgs(daemon, { SINCLAIR_AGENT_UPDATE_SCREENSHOTS: 'all' })).not.toHaveProperty('screenshots');
  });

  it('--help', () => {
    expect(parseRunArgs(['--help'], {})).toEqual({ help: true });
  });
});

describe('parseResumeArgs', () => {
  it('기본 스풀 디렉터리, 플래그·환경변수, 잘못된 URL', () => {
    expect(parseResumeArgs([], { HOME: '/h' }, 'darwin')).toEqual({ spool: '/h/Library/Application Support/sinclair/spool' });
    expect(parseResumeArgs(['--spool', '/s', '--control-plane', 'http://cp:1'], {})).toEqual({ spool: '/s', controlPlane: 'http://cp:1' });
    expect(parseResumeArgs([], { SINCLAIR_AGENT_SPOOL: '/e', SINCLAIR_AGENT_CONTROL_PLANE: 'http://e:2' })).toEqual({ spool: '/e', controlPlane: 'http://e:2' });
    expect(() => parseResumeArgs(['--control-plane', 'nope'], {})).toThrow(AgentConfigError);
    expect(parseResumeArgs(['--help'], {})).toEqual({ help: true });
  });
});

describe('플랫폼별 앱(ios-backend 05)', () => {
  it('--ios-app·SINCLAIR_AGENT_IOS_APP 는 iOS 기기의 세션 앱, --app 은 Android 기기의 것 — iOS 기기에 Android 앱 id 를 쓰지 않는다', async () => {
    const { withPlatformApp } = await import('../src/engines.ts');
    const a = parseRunArgs(['--control-plane', 'http://x', '--cycle', 'c', '--target', 't', '--tests', 'd', '--app', 'com.google.android.youtube', '--ios-app', 'com.apple.Preferences'], {}, 'linux') as RunArgs;
    expect(a.iosApp).toBe('com.apple.Preferences');
    expect((parseRunArgs(['--control-plane', 'http://x', '--cycle', 'c', '--target', 't', '--tests', 'd'], { SINCLAIR_AGENT_IOS_APP: 'com.x.ios' }, 'linux') as RunArgs).iosApp).toBe('com.x.ios');
    expect(withPlatformApp(a, 'android').app).toBe('com.google.android.youtube');
    expect(withPlatformApp(a, 'ios').app).toBe('com.apple.Preferences');
    const { iosApp: _i, ...withoutIos } = a;
    const noIos = withPlatformApp(withoutIos, 'ios');
    expect('app' in noIos).toBe(false);
  });
});

describe('run --exclude-tags(spec 0003 티켓 06)', () => {
  const base = ['--control-plane', 'http://x', '--cycle', 'c', '--target', 't', '--tests', 'd'];
  it('쉼표로 여럿, 앞 @ 와 공백은 정리한다', () => {
    expect(parseRunArgs([...base, '--exclude-tags', 'bugbash, @flaky'], {})).toMatchObject({ excludeTags: ['bugbash', 'flaky'] });
    expect(parseRunArgs(base, {})).not.toHaveProperty('excludeTags');
  });
});

describe('--web-view(spec 0004)', () => {
  it('이름·크기·둘 다. 없으면 엔진 기본', () => {
    expect(parseWebView(undefined)).toEqual({});
    expect(parseWebView('desktop')).toEqual({});
    expect(parseWebView('mobile')).toEqual({ mobile: true });
    expect(parseWebView('1440x900')).toEqual({ viewport: { width: 1440, height: 900 } });
    expect(parseWebView('mobile:360x800')).toEqual({ mobile: true, viewport: { width: 360, height: 800 } });
    for (const bad of ['', 'phone', 'mobile:', 'mobile360x800', '360', '1x1']) expect(() => parseWebView(bad), bad).toThrow(AgentConfigError);
  });
  it('run·explore·daemon 이 받고, 잘못된 값은 시작 전에 알린다', () => {
    const cp = ['--control-plane', 'http://x'], one = [...cp, '--cycle', 'c', '--target', 't'];
    for (const parse of [(v: string) => parseRunArgs([...one, '--tests', 'd', '--web-view', v], {}), (v: string) => parseExploreArgs([...one, '--goal', 'g', '--web-view', v], {}), (v: string) => parseDaemonArgs([...cp, '--tests', 'd', '--web-view', v], {})]) {
      expect(parse('mobile')).toMatchObject({ webView: 'mobile' });
      expect(() => parse('phone')).toThrow(AgentConfigError);
    }
  });
});
