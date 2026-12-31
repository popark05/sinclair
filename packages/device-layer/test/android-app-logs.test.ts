// 앱 로그·크래시(mobai-adoption 04): 그 앱의 것만, 기기 시계 기준 구간으로, 상한 안에서.
import { describe, it, expect } from 'vitest';
import { parseAndroidCrashes, parseAndroidErrors, readAndroidLogs } from '../src/android/app-logs.ts';

const APP = 'com.shop';
const T = '12-25 13:34:46.123';
const java = (pkg: string, pid: number, tid = pid) => [
  `${T}  ${pid}  ${tid} E AndroidRuntime: FATAL EXCEPTION: main`,
  `${T}  ${pid}  ${tid} E AndroidRuntime: Process: ${pkg}, PID: ${pid}`,
  `${T}  ${pid}  ${tid} E AndroidRuntime: java.lang.RuntimeException: Unable to start activity`,
  `${T}  ${pid}  ${tid} E AndroidRuntime: \tat android.app.ActivityThread.main(ActivityThread.java:1)`,
  `${T}  ${pid}  ${tid} E AndroidRuntime: Caused by: java.lang.NullPointerException: price is null`,
];
const native = [
  `${T}  900  900 F DEBUG   : *** *** *** *** *** *** *** *** *** *** *** *** *** *** *** ***`,
  `${T}  900  900 F DEBUG   : pid: 555, tid: 560, name: Render  >>> ${APP} <<<`,
  `${T}  900  900 F DEBUG   : signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x0`,
  `${T}  900  900 F DEBUG   : backtrace:`,
];

describe('parseAndroidCrashes', () => {
  it('자바 예외: 던져진 예외와 마지막 원인이 사유, 스택 전체가 기록. 두 앱의 줄이 섞여도 그 앱 것만', () => {
    const [mine, other] = [java(APP, 100), java('com.shopping', 200)];
    const mixed = mine.flatMap((l, i) => [l, other[i]!]).join('\n');
    const got = parseAndroidCrashes(mixed, '', APP);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'crash', at: T, summary: 'java.lang.RuntimeException: Unable to start activity — Caused by: java.lang.NullPointerException: price is null' });
    expect(got[0]!.detail).toContain('ActivityThread.java:1');
    expect(got[0]!.detail).not.toContain('com.shopping');
  });

  it('네이티브 크래시는 신호가 사유, 앱의 다른 프로세스(:remote)도 그 앱', () => {
    expect(parseAndroidCrashes(native.join('\n'), '', APP)).toMatchObject([{ summary: 'signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x0' }]);
    expect(parseAndroidCrashes(java(`${APP}:remote`, 7).join('\n'), '', APP)).toHaveLength(1);
  });

  it('응답 없음(am_anr)도 기록. am_crash 는 스택이 없을 때만 쓴다(같은 크래시를 두 번 세지 않는다)', () => {
    const events = [`${T}  1  2 I am_anr  : [0,100,${APP},55,Input dispatching timed out, waited 5000ms]`, `${T}  1  2 I am_crash: [0,100,${APP},55,java.lang.RuntimeException,x,A.java,1]`, `${T}  1  2 I am_crash: [0,9,com.other,5,X,y,B.java,2]`].join('\n');
    expect(parseAndroidCrashes(java(APP, 100).join('\n'), events, APP).map((c) => c.kind)).toEqual(['crash', 'anr']);
    // Android 17(SM-F956N)은 태그 정의(User, PID)와 달리 PID 를 먼저 쓴다
    const swapped = `${T}  3237  6195 I am_crash: [100,0,${APP},547896902,java.lang.RuntimeException,x,A.java,2872,0]`;
    expect(parseAndroidCrashes(java(APP, 100).join('\n'), swapped, APP)).toHaveLength(1);
    const only = parseAndroidCrashes('', events, APP);
    expect(only.map((c) => c.summary)).toEqual(['Input dispatching timed out, waited 5000ms', 'java.lang.RuntimeException,x,A.java,1']);
  });
});

describe('readAndroidLogs', () => {
  const phone = (o: { uidFilter?: boolean; pid?: string; log?: string } = {}) => {
    const sent: string[] = [];
    const sh = async (c: string): Promise<string> => {
      sent.push(c);
      if (c.startsWith('date')) return '1000000\n';
      if (c.startsWith('cmd package')) return `package:${APP}.beta uid:10999\npackage:${APP} uid:10234\n`;
      if (c.startsWith('logcat --help')) return o.uidFilter === false ? '0\n' : '2\n';
      if (c.startsWith('pidof')) return o.pid ?? '';
      if (c.includes('-b ')) return '';
      return o.log ?? `--------- beginning of main\n${T}  1  1 I Shop: 담기\n`;
    };
    return { sent, sh };
  };

  it('구간은 기기 시계에서 거꾸로 세고, 이름이 정확히 같은 패키지의 uid 로 거른다', async () => {
    const { sent, sh } = phone();
    const r = await readAndroidLogs(sh, APP, 2500);
    expect(r).toEqual({ appId: APP, crashes: [], text: `${T}  1  1 I Shop: 담기`, truncated: false });
    const main = sent.at(-1)!;
    expect(main).toContain('-T 999997.500');
    expect(main).toContain('--uid=10234');
  });

  it('--uid 가 없는 logcat 은 pid 로, 프로세스도 없으면 거르지 않은 로그를 가져오지 않고 이유를 준다', async () => {
    const old = phone({ uidFilter: false, pid: '77 78\n' });
    await readAndroidLogs(old.sh, APP, 1000);
    expect(old.sent.at(-1)).toContain('--pid=77');
    const dead = phone({ uidFilter: false });
    const r = await readAndroidLogs(dead.sh, APP, 1000);
    expect(r).toMatchObject({ text: '', detail: expect.stringContaining('프로세스가 없어') });
    expect(dead.sent.filter((c) => c.startsWith('logcat -d -v'))).toEqual([]);
  });

  it('상한에 닿으면 잘린 첫 줄을 버리고 truncated 로 알린다. 앱 이름은 셸에 그대로 끼우지 않는다', async () => {
    const line = `${T}  1  1 I Shop: x\n`;
    const r = await readAndroidLogs(phone({ log: `잘린 줄\n${line.repeat(10_000)}` }).sh, APP, 1000);
    expect(r.truncated).toBe(true);
    expect(r.text.startsWith(T)).toBe(true);
    const evil = phone();
    await readAndroidLogs(evil.sh, "a'; reboot; '", 1000);
    expect(evil.sent.find((c) => c.startsWith('cmd package'))).toBe(`cmd package list packages -U 'a'\\''; reboot; '\\'''`);
  });
});

describe('로그에만 남은 오류', () => {
  const at = (ms: number, level: string, tag: string, text: string, tid = 9): string => `12-31 09:00:00.${String(ms).padStart(3, '0')}  100  ${tid} ${level} ${tag}: ${text}`;
  it('스택이 붙은 예외, 서버 오류와 끊긴 요청, React Native·Flutter 의 오류만 고른다', () => {
    const got = parseAndroidErrors([
      at(1, 'I', 'okhttp.OkHttpClient', '--> GET https://api.example.com/orders?user=kim'),
      at(2, 'I', 'okhttp.OkHttpClient', '<-- 500 Internal Server Error https://api.example.com/orders?user=kim (120ms)'),
      at(3, 'E', 'OrderRepo', '주문을 가져오지 못함'), at(3, 'E', 'OrderRepo', 'java.lang.IllegalStateException: 빈 주문'), at(3, 'E', 'OrderRepo', '\tat com.shop.Orders.load(Orders.kt:42)'),
      at(4, 'E', 'OrderRepo', '\tat com.shop.Main.open(Main.kt:7)'), at(4, 'E', 'OrderRepo', 'Caused by: java.io.IOException: 끊김'), at(4, 'E', 'OrderRepo', '\t... 3 more'),
      at(5, 'I', 'okhttp.OkHttpClient', '<-- HTTP FAILED: java.net.UnknownHostException: api.example.com'),
      at(6, 'E', 'ReactNativeJS', "TypeError: Cannot read property 'id' of undefined"),
      at(7, 'I', 'flutter', '══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞══'), at(7, 'I', 'flutter', 'The following StateError was thrown building Cart(dirty):'),
    ].join('\n'));
    expect(got).toEqual([
      { at: '12-31 09:00:00.002', summary: 'HTTP 500 https://api.example.com/orders' }, { at: '12-31 09:00:00.003', summary: 'java.lang.IllegalStateException: 빈 주문' }, { at: '12-31 09:00:00.005', summary: '요청 실패: java.net.UnknownHostException: api.example.com' },
      { at: '12-31 09:00:00.006', summary: "TypeError: Cannot read property 'id' of undefined" }, { at: '12-31 09:00:00.007', summary: 'The following StateError was thrown building Cart(dirty):' },
    ]);
  });
  it('경고, 라이브러리가 E 로 적은 한 줄, 취소, 4xx, 크래시 기록에 있는 것은 고르지 않는다', () => {
    expect(parseAndroidErrors([
      at(1, 'W', 'System.err', 'java.io.IOException: 다시 시도함'), at(1, 'W', 'System.err', '\tat com.shop.Net.get(Net.kt:1)'),
      at(2, 'E', 'OpenGLRenderer', 'Unable to match the desired swap behavior.'), at(3, 'E', 'GmsClient', 'Service not available'),
      at(4, 'E', 'Job', 'kotlinx.coroutines.JobCancellationException: Job was cancelled'), at(4, 'E', 'Job', '\tat com.shop.Work.run(Work.kt:3)'),
      at(5, 'I', 'okhttp.OkHttpClient', '<-- 404 https://api.example.com/x (3ms)'),
      at(6, 'E', 'AndroidRuntime', 'java.lang.RuntimeException: x'), at(6, 'E', 'AndroidRuntime', '\tat com.shop.Main.a(Main.kt:1)'),
    ].join('\n'))).toEqual([]);
  });
  it('통계·크래시 수집 도구가 자기 서버에 닿지 못한 것은 앱의 오류가 아니다', () => {
    expect(parseAndroidErrors([
      at(1, 'E', 'FirebaseCrashlytics', 'Settings request failed.'),
      at(1, 'E', 'FirebaseCrashlytics', 'java.io.FileNotFoundException: https://firebase-settings.crashlytics.com/spi/v2/settings?instance=1'), at(1, 'E', 'FirebaseCrashlytics', '\tat com.google.firebase.crashlytics.internal.network.HttpGetRequest.execute(HttpGetRequest.java:84)'),
      at(2, 'E', 'FirebaseAuth', 'java.io.IOException: 로그인하지 못함'), at(2, 'E', 'FirebaseAuth', '\tat com.shop.Login.go(Login.kt:3)'),
    ].join('\n'))).toEqual([{ at: '12-31 09:00:00.002', summary: 'java.io.IOException: 로그인하지 못함' }]);
  });
  it('기기 시각을 로그와 같은 형식으로 함께 준다', async () => {
    const sh = async (c: string): Promise<string> => (c.startsWith('date') ? '1000000 12-31 09:00:01.250123456\n' : c.startsWith('cmd') ? `package:${APP} uid:1\n` : c.startsWith('logcat --help') ? '1\n' : c.includes('-b ') ? '' : at(2, 'E', 'ReactNativeJS', '실패'));
    expect(await readAndroidLogs(sh, APP, 1000)).toMatchObject({ now: '12-31 09:00:01.250', errors: [{ at: '12-31 09:00:00.002', summary: '실패' }] });
  });
});
