// iOS 러너 실행기(ios-backend 03·05): build-for-testing 으로 만든 .xctestrun 을 `xcodebuild test-without-building` 으로 그 기기에서 돌린다(Xcode 필요).
// 토큰·포트는 TEST_RUNNER_ 접두 환경변수로 테스트 러너 프로세스에 전해진다(xcodebuild 가 접두를 떼고 넘긴다).
// xcodebuild 가 끝나면(러너가 죽었거나 설치·실행 실패) onExit 으로 사람이 읽을 사유를 알린다 — 백엔드는 그 기기를 unreachable 로 두고 다음 호출에서 다시 띄운다.
import { spawn, type ChildProcess } from 'node:child_process';
import type { IosRunnerLauncher } from './ios-backend.ts';
import { IOS_RUNNER_PORT } from './runner-client.ts';

export interface XcodebuildLauncherOptions {
  xctestrun: string;
  xcodebuild?: string;
  log?: (line: string) => void;
  /** stop 이 SIGTERM 뒤 끝나기를 기다리는 상한. 넘으면 SIGKILL(기본 10초) */
  stopWaitMs?: number;
}
const STOP_WAIT_MS = 10_000;
/** SIGKILL 뒤 끝났다는 알림을 기다리는 상한. 커널에 붙잡힌 프로세스는 SIGKILL 에도 바로 끝나지 않는다 */
const KILL_WAIT_MS = 2_000;

export function xcodebuildArgs(xctestrun: string, udid: string): string[] {
  return ['test-without-building', '-xctestrun', xctestrun, '-destination', `id=${udid}`];
}

/** 잠긴 기기: xcodebuild 는 끝나지 않고 풀릴 때까지 기다린다 */
const LOCKED = /Unlock .* to Continue|device is locked/i;
/** Xcode 가 기기를 아직 못 씀: "Device is busy (Connecting to <기기 이름>)". 이름은 사람 이름일 수 있어 상태 말만 뽑는다 */
const BUSY = /Device is busy(?: \((Connecting|Waiting to reconnect|Preparing)\b)?/i;

/** xcodebuild 출력의 마지막 줄들에서 종료 사유. 흔한 경우는 해야 할 일로 바꿔 말한다 */
export function exitReason(lines: readonly string[]): string | undefined {
  const all = lines.join('\n');
  if (LOCKED.test(all)) return '기기 잠금을 풀어야 함(러너 설치·실행은 잠금 해제 상태에서만)';
  // 신뢰하지 않은 인증서의 오류에도 'invalid code signature' 가 함께 나와 서명보다 먼저 본다
  if (/Developer App Certificate is not trusted|not trusted/i.test(all)) return 'iPhone 이 개발자 앱 인증서를 신뢰하지 않음 — 설정 → 일반 → VPN 및 기기 관리에서 신뢰';
  if (/profile cannot be installed on this device/i.test(all)) return '러너 서명에 등록되지 않은 기기 — packages/device-layer/ios-runner/build.sh --team <TEAM_ID> --device <UDID> 로 다시 빌드(Apple 계정에 기기가 등록된다)';
  if (/profile has expired|provisioning profile.*expired|certificate has expired|invalid code signature/i.test(all)) return 'iOS 러너 서명(프로비저닝 프로필)이 만료됐거나 맞지 않음 — packages/device-layer/ios-runner/build.sh --team <TEAM_ID> --device <UDID> 로 다시 빌드(무료 팀 서명은 7일)';
  const busy = BUSY.exec(all);
  if (busy) return `Xcode 가 iPhone 에 연결하지 못함(Device is busy${busy[1] ? `: ${busy[1]}` : ''}) — iPhone 을 다루는 다른 자동화(WebDriverAgent·Xcode)를 끄고 케이블을 다시 꽂기. 그래도 같으면 iPhone 을 다시 켜기`;
  if (/Unable to find a destination/i.test(all)) return 'xcodebuild 가 기기를 찾지 못함(개발자 모드·이 Mac 신뢰·케이블 확인)';
  if (/Developer Mode/i.test(all) && /disabled|not enabled|off/i.test(all)) return 'iPhone 의 개발자 모드가 꺼져 있음';
  return [...lines].reverse().find((l) => /error|failed/i.test(l))?.trim();
}

/** 노이즈가 많은 xcodebuild 출력 중 진행·오류 줄만(사유 판정용으로 최근 40줄을 보관) */
const INTERESTING = /error|failed|Testing|Test Suite|started|Unlock|trusted|listening|destination/i;

/**
 * 살아 있는 러너(xcodebuild) 목록. 데몬이 stop() 없이 끝나면(신호·잡히지 않은 예외·process.exit) xcodebuild 가 고아로 남아 아이폰의 러너 포트를 붙잡는다(실기기, 2026-11-28).
 * 'exit' 훅이 마지막 안전망이고, 신호로 즉사하는 경로(둘째 SIGTERM)는 호출자가 killLiveRunners() 를 부른다.
 */
const liveRunners = new Set<ChildProcess>();
let exitHookInstalled = false;

/** 살아 있는 러너를 모두 SIGTERM 으로 닫는다(동기 — 'exit' 훅에서도 쓴다). 닫으려 한 러너 수를 돌려준다 */
export function killLiveRunners(): number {
  let n = 0;
  for (const child of liveRunners) {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); n++; }
  }
  return n;
}

export function xcodebuildLauncher(opts: XcodebuildLauncherOptions): IosRunnerLauncher {
  return {
    async start(udid, token, hooks, port = IOS_RUNNER_PORT) {
      const child = spawn(opts.xcodebuild ?? 'xcodebuild', xcodebuildArgs(opts.xctestrun, udid), {
        env: { ...process.env, TEST_RUNNER_SINCLAIR_TOKEN: token, TEST_RUNNER_SINCLAIR_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      liveRunners.add(child);
      child.once('exit', () => { liveRunners.delete(child); });
      if (!exitHookInstalled) { exitHookInstalled = true; process.once('exit', () => { killLiveRunners(); }); }
      const recent: string[] = [];
      let partial = '';
      let lockedSeen = false;
      const onData = (d: Buffer): void => {
        const parts = (partial + d.toString()).split('\n');
        partial = parts.pop() ?? '';
        for (const raw of parts) {
          const l = raw.split(token).join('<token>').trim();
          if (!l || !INTERESTING.test(l) || /IDERunDestination/.test(l)) continue;
          recent.push(l);
          if (recent.length > 40) recent.shift();
          opts.log?.(`xcodebuild: ${l.slice(0, 200)}`);
          if (!lockedSeen && LOCKED.test(l)) { lockedSeen = true; hooks?.onLocked?.(); }
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      let stopping = false;
      child.once('exit', (code, signal) => {
        if (stopping) return;
        const why = exitReason(recent);
        hooks?.onExit(`xcodebuild 종료(${code !== null ? `코드 ${code}` : `신호 ${signal}`})${why ? `: ${why}` : ''}`);
      });
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve());
        child.once('error', (e) => reject(new Error(`xcodebuild 를 실행하지 못함(Xcode 가 설치돼 있나?): ${e.message}`)));
      });
      // 실제로 끝날 때까지 기다린다: 신호만 보내고 돌아오면 옛 xcodebuild 가 기기를 쥔 채 새것이 떠 둘이 다툰다. 강제 종료도 이 자식에게만 보낸다
      const ended = (): boolean => child.exitCode !== null || child.signalCode !== null;
      const waitEnd = (ms: number): Promise<void> => new Promise((resolve) => {
        if (ended()) return resolve();
        const done = (): void => { clearTimeout(timer); child.off('exit', done); resolve(); };
        const timer = setTimeout(done, ms);
        child.once('exit', done);
      });
      let stopped: Promise<void> | undefined;
      const stop = async (): Promise<void> => {
        stopping = true;
        if (ended()) return;
        child.kill('SIGTERM');
        await waitEnd(opts.stopWaitMs ?? STOP_WAIT_MS);
        if (ended()) return;
        opts.log?.('xcodebuild 가 SIGTERM 에 끝나지 않아 강제로 끝냄');
        child.kill('SIGKILL');
        await waitEnd(KILL_WAIT_MS);
      };
      return { stop: () => (stopped ??= stop()), reason: () => exitReason(recent) };
    },
  };
}
