// 앱 하나의 logcat 과 크래시(mobai-adoption 04). 다른 앱의 로그에는 남의 알림·계정이 섞여 있어 uid(또는 pid)로 거른 것만 가져온다.
import type { AppCrash, DeviceLogsResult } from '@sinclair/protocol';

/** 앱 로그 상한: 넘으면 최근 것만(실패 직전이 필요하다) */
const TEXT_BYTES = 256 * 1024;
/** 크래시 버퍼·이벤트에서 읽는 상한 */
const CRASH_BYTES = 128 * 1024;
const CRASHES_MAX = 5;
const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

interface Line { at: string; pid: number; tid: number; tag: string; text: string }
/** threadtime: `12-25 13:34:46.123  1234  1240 E AndroidRuntime: 글` */
function parseLine(raw: string): Line | undefined {
  const m = /^(\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\s+(\d+)\s+(\d+)\s+[VDIWEFA]\s+(.*?)\s*: ?(.*)$/.exec(raw.trimEnd());
  return m ? { at: m[1]!, pid: Number(m[2]), tid: Number(m[3]), tag: m[4]!, text: m[5]! } : undefined;
}
/** `com.app` 자신과 그 앱의 다른 프로세스(`com.app:remote`) */
const ofApp = (process: string | undefined, appId: string): boolean => process === appId || process?.startsWith(`${appId}:`) === true;

/** 크래시 버퍼(-b crash)와 이벤트의 am_anr·am_crash 줄 → 그 앱의 크래시 */
export function parseAndroidCrashes(crashBuffer: string, eventLines: string, appId: string): AppCrash[] {
  const blocks: Line[][] = [];
  const open = new Map<string, Line[]>(); // 두 앱이 함께 죽으면 줄이 섞인다: 쓴 스레드마다 따로 모은다
  for (const raw of crashBuffer.split('\n')) {
    const l = parseLine(raw);
    if (!l) continue;
    const key = `${l.pid}/${l.tid}/${l.tag}`;
    let block = open.get(key);
    if (!block || /^FATAL EXCEPTION|^\*\*\* \*\*\*/.test(l.text)) { block = []; open.set(key, block); blocks.push(block); }
    block.push(l);
  }
  const crashes: Array<AppCrash & { pid: number }> = [];
  for (const b of blocks) {
    const texts = b.map((l) => l.text);
    const detail = texts.join('\n');
    const java = /^Process: ([^,\s]+)(?:, PID: (\d+))?/m.exec(detail);
    const native = /^pid: (\d+), .*>>> (\S+) <<</m.exec(detail);
    if (java && ofApp(java[1], appId)) {
      const thrown = texts[texts.findIndex((t) => t.startsWith('Process: ')) + 1]?.trim();
      const cause = texts.filter((t) => t.startsWith('Caused by: ')).at(-1)?.trim();
      crashes.push({ kind: 'crash', at: b[0]!.at, pid: Number(java[2] ?? b[0]!.pid), summary: [thrown || '알 수 없는 예외', ...(cause ? [cause] : [])].join(' — '), detail });
    } else if (native && ofApp(native[2], appId)) {
      const signal = texts.find((t) => /^signal \d+/.test(t)), abort = texts.find((t) => t.startsWith('Abort message:'));
      crashes.push({ kind: 'crash', at: b[0]!.at, pid: Number(native[1]), summary: [signal ?? '네이티브 크래시', ...(abort ? [abort] : [])].join(' — '), detail });
    }
  }
  for (const raw of eventLines.split('\n')) {
    const l = parseLine(raw);
    const body = l && /^\[(.*)\]$/.exec(l.text)?.[1]?.split(',');
    if (!l || !body || !ofApp(body[2], appId)) continue;
    // 앞 두 칸은 사용자 번호와 PID 인데 순서가 버전마다 다르다(Android 17 은 태그 정의와 반대): 어느 쪽이든 맞으면 같은 프로세스
    const ids = [Number(body[0]), Number(body[1])];
    const pid = Math.max(...ids);
    const rest = body.slice(4).join(',');
    if (l.tag === 'am_anr') crashes.push({ kind: 'anr', at: l.at, pid, summary: rest || '응답 없음', detail: l.text });
    // 크래시 버퍼가 비었거나 덮어써졌을 때만: 스택이 없는 요약이다
    else if (l.tag === 'am_crash' && !crashes.some((c) => c.kind === 'crash' && ids.includes(c.pid))) crashes.push({ kind: 'crash', at: l.at, pid, summary: rest || '알 수 없는 예외', detail: l.text });
  }
  return crashes.slice(-CRASHES_MAX).map(({ kind, at, summary, detail }) => ({ kind, ...(at ? { at } : {}), summary, detail }));
}

export async function readAndroidLogs(sh: (command: string) => Promise<string>, appId: string, sinceMs: number): Promise<DeviceLogsResult> {
  const now = Number((await sh('date +%s')).trim());
  if (!Number.isFinite(now) || now <= 0) throw new Error('기기 시각을 읽지 못함');
  const since = `-T ${(now - sinceMs / 1000).toFixed(3)}`;
  // 이름은 부분 일치로 나온다: 정확히 그 패키지의 줄만
  const uid = (await sh(`cmd package list packages -U ${quote(appId)}`)).split('\n').map((l) => /^package:(\S+) uid:(\d+)/.exec(l.trim())).find((m) => m?.[1] === appId)?.[2];
  const crashes = parseAndroidCrashes(
    await sh(`logcat -d -b crash -v threadtime ${since} 2>/dev/null | tail -c ${CRASH_BYTES}`),
    await sh(`logcat -d -b events -v threadtime ${since} 2>/dev/null | grep -E "am_anr|am_crash" | tail -c ${CRASH_BYTES}`), appId);
  const byUid = uid !== undefined && Number(await sh('logcat --help 2>&1 | grep -c -e --uid')) > 0;
  // --uid 가 없는 옛 logcat 은 살아 있는 프로세스의 것만 거를 수 있다(죽은 앱의 앞선 로그는 못 얻는다)
  const pid = byUid ? undefined : (await sh(`pidof ${quote(appId)}`)).trim().split(/\s+/)[0];
  const filter = byUid ? `--uid=${uid}` : pid ? `--pid=${pid}` : undefined;
  if (!filter) return { appId, crashes, text: '', truncated: false, detail: '실행 중인 앱 프로세스가 없어 앱 로그를 고를 수 없음' };
  const out = await sh(`logcat -d -v threadtime ${since} ${filter} 2>/dev/null | tail -c ${TEXT_BYTES}`);
  const truncated = Buffer.byteLength(out) >= TEXT_BYTES;
  const text = (truncated ? out.slice(out.indexOf('\n') + 1) : out).split('\n').filter((l) => !l.startsWith('--------- ')).join('\n').trim();
  return { appId, crashes, text, truncated };
}
