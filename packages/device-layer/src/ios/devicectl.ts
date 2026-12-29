// iOS 설치 앱 확인(ios-backend 05): Xcode 의 `xcrun devicectl device info apps` 로. 기기 안 러너는 샌드박스라 설치 여부를 알 수 없고,
// 설치되지 않은 앱을 XCUITest 로 activate 하면 1분 넘게 붙잡혀 그동안 러너의 모든 요청이 밀린다(실기 iOS 17 확인). 그래서 호스트가 먼저 거른다.
// 화면 잠금도 같은 도구로 본다(devicectlLocked): 잠긴 iPhone 에서는 러너가 뜨지 않는다.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AppCrash } from '@sinclair/protocol';
import { parseIosCrash } from './crash-report.ts';
import * as os from 'node:os';
import * as path from 'node:path';

export interface DevicectlOptions {
  /** xcrun 인자로 실행(테스트가 바꿔 끼운다). 기본 execFile('xcrun') */
  run?: (args: string[]) => Promise<void>;
  /** 목록 캐시 수명(기본 30초) */
  ttlMs?: number;
}

const xcrun = (args: string[]): Promise<void> => new Promise((resolve, reject) => {
  execFile('xcrun', args, { timeout: 20_000 }, (err) => (err ? reject(err) : resolve()));
});

/** `devicectl device info <what>` 의 result. 못 읽으면 undefined. devicectl 은 JSON 을 파일로만 준다 */
async function info(run: (args: string[]) => Promise<void>, what: string, udid: string, extra: string[] = []): Promise<unknown> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sinclair-devicectl-'));
  const out = path.join(dir, 'result.json');
  try {
    await run(['devicectl', 'device', 'info', what, '--device', udid, ...extra, '--json-output', out, '--quiet']);
    return (JSON.parse(readFileSync(out, 'utf8')) as { result?: unknown }).result ?? {};
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** 설치 앱 목록(list)과 설치 확인(installed)을 같은 캐시로. list 는 못 읽으면 undefined, installed 는 true·false·모름 undefined */
export function devicectlApps(opts: DevicectlOptions = {}): { list(udid: string): Promise<string[] | undefined>; installed(udid: string, bundleId: string): Promise<boolean | undefined> } {
  const run = opts.run ?? xcrun;
  const ttl = opts.ttlMs ?? 30_000;
  const cache = new Map<string, { at: number; ids: Set<string> }>();
  const read = async (udid: string): Promise<Set<string> | undefined> => {
    const r = await info(run, 'apps', udid, ['--include-all-apps']) as { apps?: Array<{ bundleIdentifier?: string }> } | undefined;
    if (!r) return undefined;
    const ids = new Set((r.apps ?? []).map((a) => a.bundleIdentifier).filter((x): x is string => !!x));
    // 시스템 앱까지 달라고 했으니 비어 있을 수 없다: iOS 27.2 에 Xcode 26.3 의 devicectl 은 성공이라면서 빈 목록을 준다(실기) → 모름
    if (!ids.size) return undefined;
    cache.set(udid, { at: Date.now(), ids });
    return ids;
  };
  const fresh = (udid: string): Set<string> | undefined => { const c = cache.get(udid); return c && Date.now() - c.at < ttl ? c.ids : undefined; };
  return {
    async list(udid) { const ids = fresh(udid) ?? (await read(udid)); return ids ? [...ids] : undefined; },
    async installed(udid, bundleId) {
      if (fresh(udid)?.has(bundleId)) return true;
      // 캐시에 없으면(막 깐 앱일 수 있다) 새로 읽는다
      const ids = await read(udid);
      return ids ? ids.has(bundleId) : undefined;
    },
  };
}

/** (udid, bundleId) → 설치됨 true · 없음 false · 모름 undefined(devicectl 실패) */
export function devicectlAppInstalled(opts: DevicectlOptions = {}): (udid: string, bundleId: string) => Promise<boolean | undefined> {
  return devicectlApps(opts).installed;
}

/** 잠금 확인은 0.3~1초면 답한다(실기). 기기가 바빠 매달리면 모름으로 두고 넘어간다: 러너 기동·인벤토리를 붙잡지 않게 */
const LOCK_TIMEOUT_S = 5;
/** udid → 암호를 풀어야 하는 상태인가. 모르면 undefined */
export function devicectlLocked(opts: Pick<DevicectlOptions, 'run'> = {}): (udid: string) => Promise<boolean | undefined> {
  return async (udid) => {
    const r = await info(opts.run ?? xcrun, 'lockState', udid, ['--timeout', String(LOCK_TIMEOUT_S)]) as { passcodeRequired?: unknown } | undefined;
    return typeof r?.passcodeRequired === 'boolean' ? r.passcodeRequired : undefined;
  };
}

/** 크래시 기록 읽기 한 번의 상한(실기: 목록 2초, 파일 0.5초) */
const CRASH_TIMEOUT_S = 8;
const CRASHES_MAX = 5;
/** bug_type 309 = 앱 크래시(감시 종료 포함). 그 밖은 자원 사용·분석 보고다 */
const CRASH_BUG_TYPE = '309';
/** (udid, bundleId, since) → 그 시각 뒤에 죽은 그 앱의 기록(오래된 것부터). 못 읽으면 undefined. 기록은 앱이 죽고 약 4초 뒤에 생긴다(실기 iOS 18) */
export function devicectlCrashes(opts: Pick<DevicectlOptions, 'run'> = {}): (udid: string, bundleId: string, since: number) => Promise<AppCrash[] | undefined> {
  const run = opts.run ?? xcrun;
  const limit = ['--timeout', String(CRASH_TIMEOUT_S)];
  return async (udid, bundleId, since) => {
    const r = await info(run, 'files', udid, ['--domain-type', 'systemCrashLogs', ...limit]) as { files?: Array<{ relativePath?: string; metadata?: { lastModDate?: string; extendedAttributes?: Record<string, string> } }> } | undefined;
    if (!r) return undefined;
    // 파일은 죽은 뒤에 쓰인다: 고친 시각이 since 앞이면 볼 것 없다. 정확한 구간은 기록 안의 시각으로 다시 거른다
    const recent = (r.files ?? []).filter((f) => f.relativePath && Date.parse(f.metadata?.lastModDate ?? '') >= since - 1000 && f.metadata?.extendedAttributes?.['bug_type'] === CRASH_BUG_TYPE)
      .sort((a, b) => Date.parse(a.metadata!.lastModDate!) - Date.parse(b.metadata!.lastModDate!)).slice(-CRASHES_MAX);
    const out: AppCrash[] = [];
    for (const f of recent) {
      // 다른 앱의 기록일 수 있다: 임시 폴더에 받아 앱을 확인하고 바로 지운다
      const dir = mkdtempSync(path.join(os.tmpdir(), 'sinclair-crash-'));
      try {
        const file = path.join(dir, 'report.ips');
        await run(['devicectl', 'device', 'copy', 'from', '--device', udid, '--domain-type', 'systemCrashLogs', '--source', f.relativePath!, '--destination', file, ...limit, '--quiet']);
        const c = parseIosCrash(readFileSync(file, 'utf8'));
        if (c?.bundleId === bundleId && !(c.time < since)) out.push(c.crash);
      } catch { /* 하나를 못 읽어도 나머지는 본다 */ } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    return out;
  };
}
