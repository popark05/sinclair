// iOS 시뮬레이터(ios-backend 08): 켜져 있는 시뮬레이터를 iPhone 과 같은 목록에 넣는다. 화면·입력은 같은 XCUITest 러너가 맡고(시뮬레이터용 빌드), 다른 것은 셋이다.
// - usbmux 를 거치지 않는다: 시뮬레이터 안의 러너는 이 Mac 의 포트를 그대로 연다. 여럿이면 포트가 겹치므로 시뮬레이터마다 빈 포트를 준다(ios-backend.ts).
// - 앱 데이터를 지울 수 있다: 설치된 앱을 떠 두고 지웠다가 다시 설치한다. 데이터·설정·권한이 모두 처음으로 돌아간다(키체인은 남는다).
// - 권한을 미리 허용·거부할 수 있다(`simctl privacy`).
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AppCrash, AppPermission, AppPermissionState } from '@sinclair/protocol';
import { RpcError, RPC_ERRORS } from '../rpc.ts';
import { parseIosCrash } from './crash-report.ts';
import type { IosRunnerLauncher } from './ios-backend.ts';

export interface Simulator { udid: string; name: string; osVersion: string }
export interface IosSimulators {
  /** 켜져 있는 iOS 시뮬레이터. 끄고 켜는 것은 사람이 한다 */
  list(): Promise<Simulator[]>;
  launcher: IosRunnerLauncher;
  appInstalled(udid: string, bundleId: string): Promise<boolean | undefined>;
  installedApps(udid: string): Promise<string[] | undefined>;
  crashes(udid: string, bundleId: string, since: number): Promise<AppCrash[] | undefined>;
  clearApp(udid: string, bundleId: string): Promise<void>;
  /** simctl 로 바꿀 수 있는 권한 */
  readonly permissions: ReadonlySet<AppPermission>;
  setPermission(udid: string, bundleId: string, permission: AppPermission, state: AppPermissionState): Promise<void>;
}

/** 명령 하나를 돌려 표준 출력을. 실패하면 던진다(테스트가 바꿔 끼운다) */
export type RunCommand = (file: string, args: string[], timeoutMs: number) => Promise<string>;
export interface SimctlOptions {
  launcher: IosRunnerLauncher;
  run?: RunCommand;
  /** 이 시뮬레이터만 */
  only?: string;
  /** 목록을 다시 묻지 않는 시간(기본 3초): 기기 호출마다 목록을 보는데 simctl 은 한 번에 0.1~0.3초다 */
  ttlMs?: number;
  /** 크래시 기록 폴더. 시뮬레이터 앱의 기록은 이 Mac 의 것에 섞여 있다 */
  reportsDir?: string;
}

const run: RunCommand = (file, args, timeout) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(stderr.trim().split('\n').at(-1) || err.message)) : resolve(stdout)));
});

const LIST_TTL_MS = 3_000;
const LIST_TIMEOUT_MS = 10_000;
const TIMEOUT_MS = 20_000;
/** 앱을 떠 두고 다시 설치하는 상한(큰 앱) */
const INSTALL_TIMEOUT_MS = 120_000;
const CRASHES_MAX = 5;
const SERVICES: Partial<Record<AppPermission, string>> = { microphone: 'microphone', location: 'location', contacts: 'contacts', calendar: 'calendar', photos: 'photos' };
const ACTIONS: Record<AppPermissionState, string> = { allow: 'grant', deny: 'revoke', ask: 'reset' };

/** `simctl list devices booted -j` → 켜진 iOS 시뮬레이터(워치·TV 는 뺀다) */
export function parseBooted(json: string): Simulator[] {
  const byRuntime = (JSON.parse(json) as { devices?: Record<string, Array<{ udid?: string; name?: string; state?: string }>> }).devices ?? {};
  return Object.entries(byRuntime).flatMap(([runtime, devices]) => {
    const version = /\.iOS-([\d-]+)$/.exec(runtime)?.[1]?.replaceAll('-', '.');
    return version ? devices.filter((d) => d.udid && d.state === 'Booted').map((d) => ({ udid: d.udid!, name: d.name ?? 'iPhone', osVersion: version })) : [];
  });
}

export function simctlSimulators(opts: SimctlOptions): IosSimulators {
  const exec = opts.run ?? run;
  const simctl = (args: string[], timeoutMs = TIMEOUT_MS): Promise<string> => exec('xcrun', ['simctl', ...args], timeoutMs);
  const reportsDir = opts.reportsDir ?? path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
  let known: { at: number; list: Simulator[] } | undefined;
  let reading: Promise<Simulator[]> | undefined;
  const appPath = async (udid: string, bundleId: string): Promise<string> => (await simctl(['get_app_container', udid, bundleId, 'app'])).trim();
  return {
    launcher: opts.launcher,
    permissions: new Set(Object.keys(SERVICES) as AppPermission[]),
    async list() {
      if (known && Date.now() - known.at < (opts.ttlMs ?? LIST_TTL_MS)) return known.list;
      // 못 읽었으면(Xcode 없음, simctl 이 바쁨) 아까 것 그대로: 한 번 실패했다고 쓰던 시뮬레이터의 러너를 닫지 않는다
      reading ??= simctl(['list', 'devices', 'booted', '-j'], LIST_TIMEOUT_MS).then((json) => parseBooted(json).filter((s) => opts.only === undefined || s.udid === opts.only)).catch(() => known?.list ?? [])
        .then((list) => { known = { at: Date.now(), list }; return list; }).finally(() => { reading = undefined; });
      return reading;
    },
    async appInstalled(udid, bundleId) {
      try { return (await appPath(udid, bundleId)) !== ''; } catch (err) {
        // 없는 앱: "No such file or directory". 그 밖(시뮬레이터가 꺼짐 등)은 모른다
        return /No such file|not installed/i.test(err instanceof Error ? err.message : '') ? false : undefined;
      }
    },
    async installedApps(udid) {
      const text = await simctl(['listapps', udid]).catch(() => undefined);
      const ids = [...(text ?? '').matchAll(/^\s*CFBundleIdentifier = "?([\w.-]+)"?;/gm)].map((m) => m[1]!);
      return ids.length ? [...new Set(ids)] : undefined; // 시스템 앱이 늘 있으니 비어 있으면 못 읽은 것
    },
    async crashes(udid, bundleId, since) {
      let files: string[];
      try { files = readdirSync(reportsDir).filter((f) => f.endsWith('.ips')); } catch { return undefined; }
      const out: Array<{ time: number; crash: AppCrash }> = [];
      for (const f of files) {
        try {
          const file = path.join(reportsDir, f);
          if (statSync(file).mtimeMs < since - 1000) continue;
          const text = readFileSync(file, 'utf8');
          // 다른 시뮬레이터의 같은 앱도 여기 쌓인다: 앱 경로에 든 시뮬레이터 번호로 가른다
          const c = text.includes(udid) ? parseIosCrash(text) : undefined;
          if (c?.bundleId === bundleId && !(c.time < since)) out.push({ time: c.time, crash: c.crash });
        } catch { /* 하나를 못 읽어도 나머지는 본다 */ }
      }
      return out.sort((a, b) => (a.time || 0) - (b.time || 0)).slice(-CRASHES_MAX).map((c) => c.crash);
    },
    async clearApp(udid, bundleId) {
      const installed = await appPath(udid, bundleId).catch(() => '');
      if (!installed) throw new RpcError(RPC_ERRORS.invalidParams, `설치되지 않은 앱: ${bundleId}`);
      // 사용자가 깐 앱은 시뮬레이터 폴더 안에, 시스템 앱은 런타임 안에 있다. 시스템 앱은 지울 수 없다
      if (!installed.includes('/Containers/Bundle/Application/')) throw new RpcError(RPC_ERRORS.invalidParams, `시스템 앱의 데이터는 지울 수 없음: ${bundleId}`);
      const dir = mkdtempSync(path.join(os.tmpdir(), 'sinclair-sim-app-'));
      const copy = path.join(dir, path.basename(installed));
      await exec('ditto', [installed, copy], INSTALL_TIMEOUT_MS).catch((err: unknown) => { rmSync(dir, { recursive: true, force: true }); throw err; }); // 아직 아무것도 지우지 않았다
      try {
        await simctl(['uninstall', udid, bundleId]);
        await simctl(['install', udid, copy], INSTALL_TIMEOUT_MS);
      } catch (err) {
        // 지운 뒤 설치하지 못했을 수 있다: 떠 둔 앱을 남기고 자리를 알린다
        throw new RpcError(RPC_ERRORS.internal, `앱을 다시 설치하지 못함(${bundleId}): ${err instanceof Error ? err.message : String(err)} — 떠 둔 앱: ${copy}`);
      }
      rmSync(dir, { recursive: true, force: true });
    },
    async setPermission(udid, bundleId, permission, state) {
      await simctl(['privacy', udid, ACTIONS[state], SERVICES[permission]!, bundleId]);
    },
  };
}
