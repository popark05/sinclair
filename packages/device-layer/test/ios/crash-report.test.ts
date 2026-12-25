// @vitest-environment node
// iOS 크래시 기록(mobai-adoption 04): .ips 를 읽어 요약·스택으로, 그 앱·그 구간의 것만. 기록 모양은 실기 iPhone XS Max iOS 18.7 의 것.
import { describe, it, expect } from 'vitest';
import { existsSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseIosCrash } from '../../src/ios/crash-report.ts';
import { devicectlCrashes } from '../../src/ios/devicectl.ts';

const ips = (o: { bundleID?: string; captureTime?: string; body?: object } = {}) => `${JSON.stringify({ app_name: 'Shop', bundleID: o.bundleID ?? 'com.shop', bug_type: '309' })}\n${JSON.stringify({
  captureTime: o.captureTime ?? '2026-12-25 13:34:42.3467 +0900', osVersion: { train: 'iPhone OS 18.7.13' }, crashReporterKey: 'DEVICE-KEY',
  bundleInfo: { CFBundleIdentifier: 'com.shop', CFBundleShortVersionString: '2.1', CFBundleVersion: '7' },
  exception: { type: 'EXC_CRASH', signal: 'SIGABRT' }, termination: { namespace: 'SIGNAL', indicator: 'Abort trap: 6' }, faultingThread: 0,
  threads: [{ frames: [{ imageOffset: 3300, symbol: 'mach_msg2_trap', symbolLocation: 8, imageIndex: 1 }, { imageOffset: 4096, imageIndex: 0 }] }],
  usedImages: [{ name: 'Shop', uuid: 'AAAA', path: '/private/var/containers/Bundle/Application/X/Shop.app/Shop' }, { name: 'libsystem_kernel.dylib', uuid: 'BBBB', path: '/usr/lib/x' }],
  ...o.body,
}, null, 1)}`;

describe('parseIosCrash', () => {
  it('신호·종료 사유, 죽은 스레드(기호 없으면 오프셋), 앱 이미지 UUID. 기기 식별자는 옮기지 않는다', () => {
    const c = parseIosCrash(ips())!;
    expect(c).toMatchObject({ bundleId: 'com.shop', time: Date.parse('2026-12-25T04:34:42.346Z'), crash: { kind: 'crash', summary: 'EXC_CRASH (SIGABRT) — Abort trap: 6 — 자리 Shop + 0x1000' } });
    expect(c.crash.detail).toMatch(/ 0 libsystem_kernel\.dylib mach_msg2_trap \+ 8\n 1 Shop \+ 0x1000/);
    expect(c.crash.detail).toContain('Shop AAAA');
    expect(c.crash.detail).not.toMatch(/DEVICE-KEY|BBBB/);
  });

  it('앱이 남긴 말(Swift Fatal error, 예외 메시지)이 있으면 그것이 먼저', () => {
    const asi = { 'libsystem_c.dylib': ['abort() called'], 'libswiftCore.dylib': ['Shop/Cart.swift:12: Fatal error: 장바구니가 비어 있음'] };
    expect(parseIosCrash(ips({ body: { asi } }))!.crash.summary).toMatch(/^Shop\/Cart\.swift:12: Fatal error: 장바구니가 비어 있음 — EXC_CRASH/);
    expect(parseIosCrash(ips({ body: { exceptionReason: { composed_message: '*** index 3 beyond bounds' } } }))!.crash.summary).toMatch(/^\*\*\* index 3 beyond bounds/);
  });

  it('깨진 기록·다른 종류는 undefined', () => {
    expect(parseIosCrash('')).toBeUndefined();
    expect(parseIosCrash('{"bug_type":"309"}\n{')).toBeUndefined();
    expect(parseIosCrash('{"bug_type":"298"}\n{}')).toBeUndefined();
  });
});

describe('devicectlCrashes', () => {
  const since = Date.parse('2026-12-25T04:34:40Z');
  const file = (relativePath: string, lastModDate: string, bug_type = '309') => ({ relativePath, metadata: { lastModDate, extendedAttributes: { bug_type } } });
  function device(files: ReturnType<typeof file>[], contents: Record<string, string>) {
    const copied: string[] = [], dirs: string[] = [];
    const run = async (args: string[]) => {
      if (args[2] === 'info') return writeFileSync(args[args.indexOf('--json-output') + 1]!, JSON.stringify({ result: { files } }));
      const source = args[args.indexOf('--source') + 1]!, dest = args[args.indexOf('--destination') + 1]!;
      copied.push(source); dirs.push(path.dirname(dest));
      if (!(source in contents)) throw new Error('복사 실패');
      writeFileSync(dest, contents[source]!);
    };
    return { run, copied, dirs };
  }

  it('구간 뒤의 앱 크래시 기록만 받아 그 앱 것을 고르고, 받은 파일은 지운다. 하나를 못 읽어도 나머지는 준다', async () => {
    const d = device([
      file('Shop-new.ips', '2026-12-25T04:34:46Z'), file('Shop-old.ips', '2026-12-25T04:00:00Z'), file('Jetsam.ips', '2026-12-25T04:34:46Z', '298'),
      file('Mail.ips', '2026-12-25T04:34:47Z'), file('Gone.ips', '2026-12-25T04:34:45Z'), file('Shop-late.ips', '2026-12-25T04:34:41Z'),
    ], { 'Shop-new.ips': ips(), 'Mail.ips': ips({ bundleID: 'com.mail' }), 'Shop-late.ips': ips({ captureTime: '2026-12-25 13:34:37.0000 +0900' }) });
    const got = await devicectlCrashes({ run: d.run })('U', 'com.shop', since);
    expect(d.copied).toEqual(['Shop-late.ips', 'Gone.ips', 'Shop-new.ips', 'Mail.ips']);
    expect(got).toHaveLength(1); // 앞 시도에서 죽고 늦게 쓰인 기록(late)은 이 시도의 것이 아니다
    expect(d.dirs.some((x) => existsSync(x))).toBe(false);
  });

  it('목록을 못 읽으면 모름(undefined)', async () => {
    expect(await devicectlCrashes({ run: async () => { throw new Error('xcrun 없음'); } })('U', 'com.shop', since)).toBeUndefined();
  });
});
