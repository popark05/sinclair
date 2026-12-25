// 앱 로그·크래시(mobai-adoption 04): 그 앱의 것만, 기기 시계 기준 구간으로, 상한 안에서.
import { describe, it, expect } from 'vitest';
import { parseAndroidCrashes, readAndroidLogs } from '../src/android/app-logs.ts';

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
