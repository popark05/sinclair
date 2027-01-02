// @vitest-environment node
// xcodebuild 실행기(ios-backend 05): 인자·TEST_RUNNER_ 환경변수, 끝나면 onExit 으로 사람이 읽을 사유(잠김·신뢰 안 됨·그 밖의 마지막 오류 줄).
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { xcodebuildLauncher, xcodebuildArgs, exitReason, killLiveRunners } from '../../src/ios/xcodebuild-launcher.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function fakeXcodebuild(body: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'fake-xcodebuild-'));
  dirs.push(d);
  const f = path.join(d, 'xcodebuild');
  writeFileSync(f, `#!/bin/sh\n${body}\n`);
  chmodSync(f, 0o755);
  return f;
}

describe('xcodebuildLauncher', () => {
  it('인자와 토큰·포트 환경변수, 끝나면 onExit(종료 코드·사유)', async () => {
    expect(xcodebuildArgs('/x.xctestrun', 'U1')).toEqual(['test-without-building', '-xctestrun', '/x.xctestrun', '-destination', 'id=U1']);
    const bin = fakeXcodebuild('echo "args: $*"; echo "token=$TEST_RUNNER_SINCLAIR_TOKEN port=$TEST_RUNNER_SINCLAIR_PORT"; echo "Testing failed:"; echo "	The application could not be launched because the Developer App Certificate is not trusted."; exit 65');
    const lines: string[] = [];
    const exited = new Promise<string>((resolve) => {
      void xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin, log: (l) => lines.push(l) }).start('U1', 'tok', { onExit: resolve });
    });
    expect(await exited).toMatch(/코드 65.*개발자 앱 인증서를 신뢰/);
    expect(lines.join('\n')).not.toContain('tok'); // 토큰은 로그에 싣지 않는다
  });

  it('잠김을 기다리는 xcodebuild(끝나지 않는다)는 그 줄에서 바로 onLocked 로 한 번 알린다', async () => {
    const bin = fakeXcodebuild('echo "Testing started"; echo "Error Domain=com.apple.dt.deviceprep Code=-3 \\"Unlock 누군가의 iPhone to Continue\\""; echo "Unlock 누군가의 iPhone to Continue"; exec sleep 60');
    const seen: string[] = [];
    const runner = await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin }).start('U1', 'tok', { onExit: () => {}, onLocked: () => seen.push('locked') });
    for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 100));
    await runner.stop();
    expect(seen).toEqual(['locked']);
  });

  it('사유: 잠김·신뢰·기기 없음은 안내 문장, 그 밖에는 마지막 오류 줄', () => {
    expect(exitReason(['Error Domain=com.apple.dt.deviceprep Code=-3 "Unlock 누군가의 iPhone to Continue"'])).toMatch(/잠금을 풀/);
    expect(exitReason(['Developer App Certificate is not trusted'])).toMatch(/VPN 및 기기 관리/);
    expect(exitReason(['xcodebuild: error: Unable to find a destination matching the provided destination specifier'])).toMatch(/기기를 찾지 못함/);
    // 실기(iOS 27.2): 신뢰하지 않은 인증서의 오류에는 'invalid code signature' 도 함께 나온다. 다시 빌드해도 풀리지 않는다
    expect(exitReason(['The application could not be launched because the Developer App Certificate is not trusted.', 'Unable to launch x because it has an invalid code signature, inadequate entitlements or its profile has not been explicitly trusted by the user.'])).toMatch(/VPN 및 기기 관리/);
    expect(exitReason(['Failed to install embedded profile for x : 0xe8008012 (This provisioning profile cannot be installed on this device.)'])).toMatch(/등록되지 않은 기기.*build\.sh/);
    expect(exitReason(['foo', 'error: something odd', 'bar'])).toBe('error: something odd');
  });

  // 실기(2027-01-02, iOS 27.2.1 + Xcode 26.3): 약 65초 뒤 코드 70 으로 끝나며 내는 줄. 기기 번호와 사람 이름이 든 줄을 그대로 사유로 올렸다
  it('사유: Xcode 가 기기에 연결하지 못함(Device is busy)은 할 일로 바꿔 말하고, 기기 번호·기기 이름은 싣지 않는다', () => {
    const why = exitReason([
      'xcodebuild: error: Timed out waiting for all destinations matching the provided destination specifier to become available',
      'Ineligible destinations for the "SinclairRunner" scheme:',
      '{ platform:iOS, arch:arm64e, id:00008020-000000000000002E, name:누군가의 아이폰(흰색), error:Device is busy (Connecting to 누군가의 아이폰(흰색)) }',
    ]);
    expect(why).toMatch(/Device is busy: Connecting/);
    expect(why).toMatch(/다시 켜/);
    expect(why).not.toMatch(/누군가|00008020|기기를 찾지 못함/);
    expect(exitReason(['error:Device is busy (Waiting to reconnect to 누군가의 아이폰)'])).toMatch(/Device is busy: Waiting to reconnect\)/);
    expect(exitReason(['error: Device is busy'])).toMatch(/\(Device is busy\)/);
  });

  it('사유가 없으면 undefined', () => {
    expect(exitReason([])).toBeUndefined();
  });
});

describe('resolveXctestrun', () => {
  it('환경변수가 먼저, 없으면 산출물 폴더의 가장 최근 실기기용(시뮬레이터용은 아님), 없으면 undefined', async () => {
    const { resolveXctestrun } = await import('../../src/ios/xctestrun.ts');
    const d = mkdtempSync(path.join(os.tmpdir(), 'xctestrun-'));
    dirs.push(d);
    expect(resolveXctestrun({}, d)).toBeUndefined();
    writeFileSync(path.join(d, 'SinclairRunner_iphonesimulator26.2-arm64.xctestrun'), '');
    writeFileSync(path.join(d, 'SinclairRunner_iphoneos26.2-arm64.xctestrun'), '');
    expect(resolveXctestrun({}, d)).toBe(path.join(d, 'SinclairRunner_iphoneos26.2-arm64.xctestrun'));
    expect(resolveXctestrun({ SINCLAIR_IOS_XCTESTRUN: '/a.xctestrun' }, d)).toBe('/a.xctestrun');
    expect(resolveXctestrun({}, path.join(d, 'none'))).toBeUndefined();
  });
});

describe('러너 서명 만료(무료 팀 7일)', () => {
  const profile = (exp: string) => `<?xml version="1.0"?><plist><dict><key>CreationDate</key><date>2026-11-15T00:47:24Z</date><key>ExpirationDate</key><date>${exp}</date></dict></plist>`;
  const layout = (exp: Record<string, string>) => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'xctestrun-exp-'));
    dirs.push(d);
    writeFileSync(path.join(d, 'SinclairRunner_iphoneos26.2-arm64.xctestrun'), '');
    for (const [app, e] of Object.entries(exp)) { mkdirSync(path.join(d, 'Debug-iphoneos', app), { recursive: true }); writeFileSync(path.join(d, 'Debug-iphoneos', app, 'embedded.mobileprovision'), e); }
    return path.join(d, 'SinclairRunner_iphoneos26.2-arm64.xctestrun');
  };

  it('빌드 산출물 앱들의 프로비저닝 프로필 중 가장 이른 만료일; 프로필이 없으면 undefined', async () => {
    const { runnerProfileExpiry } = await import('../../src/ios/xctestrun.ts');
    const x = layout({ 'SinclairRunner.app': '2026-11-23T00:00:00Z', 'SinclairRunnerUITests-Runner.app': '2026-11-22T00:47:24Z' });
    expect(runnerProfileExpiry(x, (f) => profile(readFileSync(f, 'utf8')))?.toISOString()).toBe('2026-11-22T00:47:24.000Z');
    expect(runnerProfileExpiry(layout({}), () => '')).toBeUndefined();
  });

  it('만료됐으면 실행기가 xcodebuild 를 띄우지 않고 다시 빌드 안내로 실패, 남았으면 만료일을 돌려준다', async () => {
    const { iosLauncherFromEnv } = await import('../../src/ios/xctestrun.ts');
    const x = layout({ 'SinclairRunnerUITests-Runner.app': '2026-11-22T00:47:24Z' });
    const decode = (f: string) => profile(readFileSync(f, 'utf8'));
    const expired = iosLauncherFromEnv({ SINCLAIR_IOS_XCTESTRUN: x }, { decodeProfile: decode, now: new Date('2026-11-23T00:00:00Z') });
    await expect(expired.launcher.start('U1', 't')).rejects.toThrow(/서명.*만료.*2026-11-22.*build\.sh/);
    const ok = iosLauncherFromEnv({ SINCLAIR_IOS_XCTESTRUN: x }, { decodeProfile: decode, now: new Date('2026-11-20T00:00:00Z') });
    expect(ok.expiresAt?.toISOString()).toBe('2026-11-22T00:47:24.000Z');
  });

  it('xcodebuild 출력의 만료·서명 오류도 다시 빌드 안내로', () => {
    expect(exitReason(['The provisioning profile has expired.'])).toMatch(/서명.*만료.*build\.sh/);
    expect(exitReason(["Unable to launch dev.sinclair.runner because it has an invalid code signature, inadequate entitlements or its profile has not been explicitly trusted by the user."])).toMatch(/서명.*build\.sh|신뢰/);
  });
});

// 러너(xcodebuild)가 데몬보다 오래 살아 아이폰을 붙잡던 결함(실기기, 2026-11-28): 데몬이 신호·예외로 정리 없이 끝나면 xcodebuild 가 고아로 남았다
describe('xcodebuildLauncher · 러너 정리', { timeout: 30_000 }, () => {
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // 프로세스 기동·종료를 기다리는 상한: 한가하면 수십 ms 지만 전체 스위트(브라우저 테스트와 함께) 부하에서는 3초를 넘었다
  const waitDead = async (pid: number, ms = 10_000): Promise<boolean> => { const end = Date.now() + ms; while (Date.now() < end) { if (!alive(pid)) return true; await new Promise((r) => setTimeout(r, 50)); } return !alive(pid); };
  /** 자기 pid 를 파일에 쓰고 오래 사는 가짜 xcodebuild */
  const sleeper = (): { bin: string; pidFile: string } => {
    const bin = fakeXcodebuild('echo $$ > "$(dirname "$0")/pid"; exec sleep 60');
    return { bin, pidFile: path.join(path.dirname(bin), 'pid') };
  };
  const readPid = async (pidFile: string): Promise<number> => { for (let i = 0; i < 330; i++) { try { const t = readFileSync(pidFile, 'utf8').trim(); if (t) return Number(t); } catch { /* 아직 */ } await new Promise((r) => setTimeout(r, 30)); } throw new Error('가짜 xcodebuild 가 pid 를 쓰지 않음'); };

  it('killLiveRunners: 살아 있는 러너를 모두 SIGTERM 으로 닫는다', async () => {
    const { bin, pidFile } = sleeper();
    await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin }).start('U1', 'tok', { onExit: () => {} });
    const pid = await readPid(pidFile);
    expect(alive(pid)).toBe(true);
    expect(killLiveRunners()).toBe(1);
    expect(await waitDead(pid)).toBe(true);
  });

  it('이미 끝난(stop 한) 러너는 세지도 건드리지도 않는다', async () => {
    const { bin, pidFile } = sleeper();
    const runner = await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin }).start('U1', 'tok', { onExit: () => {} });
    const pid = await readPid(pidFile);
    await runner.stop();
    expect(await waitDead(pid)).toBe(true);
    expect(killLiveRunners()).toBe(0);
  });

  // stop 이 신호만 보내고 끝나, 옛 xcodebuild 가 아직 기기를 쥔 채 새것이 떴다
  it('stop 은 xcodebuild 가 실제로 끝난 뒤에 끝난다. 거듭 불러도 같다', async () => {
    const bin = fakeXcodebuild('echo $$ > "$(dirname "$0")/pid"; trap "sleep 0.6; exit 0" TERM; while :; do sleep 0.05; done');
    const exits: string[] = [];
    const runner = await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin }).start('U1', 'tok', { onExit: (d) => exits.push(d) });
    const pid = await readPid(path.join(path.dirname(bin), 'pid'));
    const first = runner.stop();
    await runner.stop();
    expect(alive(pid)).toBe(false);
    await first;
    expect(exits).toEqual([]); // 일부러 끝낸 것은 알리지 않는다
  });

  it('SIGTERM 에 끝나지 않으면 정한 시간 뒤 강제로 끝낸다 — 이 실행기가 띄운 것만', async () => {
    const stubborn = 'echo $$ > "$(dirname "$0")/pid"; trap "" TERM; while :; do sleep 0.05; done';
    const mine = fakeXcodebuild(stubborn), other = fakeXcodebuild(stubborn);
    const outside = spawn(other, ['test-without-building'], { stdio: 'ignore' }); // 사람이 Xcode 로 돌리는 다른 테스트
    try {
      const runner = await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: mine, stopWaitMs: 300 }).start('U1', 'tok', { onExit: () => {} });
      const pid = await readPid(path.join(path.dirname(mine), 'pid'));
      const outsidePid = await readPid(path.join(path.dirname(other), 'pid'));
      const t0 = Date.now();
      await runner.stop();
      expect(Date.now() - t0).toBeGreaterThanOrEqual(290);
      expect(alive(pid)).toBe(false);
      expect(alive(outsidePid)).toBe(true);
    } finally { outside.kill('SIGKILL'); }
  });

  it.each(['exit', 'uncaught'])('부모가 stop 없이 끝나도(%s) 러너가 고아로 남지 않는다', async (mode) => {
    const { bin, pidFile } = sleeper();
    const script = path.resolve(import.meta.dirname, 'fixtures', 'exit-with-runner.ts');
    await new Promise<void>((resolve) => { execFile(process.execPath, ['--experimental-transform-types', '--no-warnings=ExperimentalWarning', script, bin, pidFile, mode], () => resolve()); });
    const pid = await readPid(pidFile);
    expect(await waitDead(pid)).toBe(true);
  });
});
