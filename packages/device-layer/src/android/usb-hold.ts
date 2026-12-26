// Android USB 를 EverMock 과 다투지 않기(evermock-link). macOS 에서는 두 프로세스가 같은 ADB 인터페이스를 함께 열 수 있어, 겹치면 서로의 데이터를
// 빼앗고 EverMock 은 node-usb 안에서 죽었다(실기 SM-F936N, 2026-12-27). 그래서 양쪽 모두 '내 표시를 남긴다 → 상대 표시를 본다 → USB 를 연다' 순서를
// 지킨다. 동시에 시작해도 적어도 한쪽은 상대를 본다.
//   Sinclair 표시: <데이터>/sinclair/usb-holders/<pid>-<n>.json {pid, owner, devices}  — EverMock 은 살아 있는 표시가 있는 동안 USB 를 건드리지 않는다
//   EverMock 표시: <데이터>/EverMock/control.json {pid, port, token}                    — 있으면 POST /v1/usb/release 로 놓게 한다
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface UsbHold { /** 쥔 기기를 알린다(EverMock 이 화면에 보여 준다) */ setDevices(serials: string[]): void; release(): void }
export interface UsbHoldOptions { /** OS 데이터 디렉터리(테스트) */ dataDir?: string; owner?: string; /** EverMock 이 놓기를 기다리는 상한(ms) */ timeoutMs?: number }

const RELEASE_TIMEOUT_MS = 10_000;
let nextId = 0;

/** runner-agent 의 데이터 디렉터리 규칙과 같고, Electron 의 appData 와도 같은 자리다 */
function osDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env['HOME'] ?? env['USERPROFILE'] ?? '.';
  return process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? (env['APPDATA'] ?? path.join(home, 'AppData', 'Roaming'))
    : (env['XDG_DATA_HOME'] ?? path.join(home, '.local', 'share'));
}
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
};

/** 표시를 남기고, 켜져 있는 EverMock 이 USB 를 놓은 뒤에 끝난다. 놓지 못했으면 표시를 거두고 던진다(그대로 열면 EverMock 이 죽을 수 있다) */
export async function holdUsb(opts: UsbHoldOptions = {}): Promise<UsbHold> {
  const data = opts.dataDir ?? osDataDir();
  const dir = path.join(data, 'sinclair', 'usb-holders');
  const file = path.join(dir, `${process.pid}-${nextId++}.json`);
  const write = (devices: string[]): void => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ pid: process.pid, owner: opts.owner ?? 'Sinclair', devices }), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file); // 반쯤 쓴 파일을 상대가 읽지 않게
  };
  const remove = (): void => { fs.rmSync(file, { force: true }); };
  const release = (): void => { process.off('exit', remove); remove(); };
  write([]);
  process.once('exit', remove);
  try { await askEverMock(path.join(data, 'EverMock', 'control.json'), opts.timeoutMs ?? RELEASE_TIMEOUT_MS); } catch (err) { release(); throw err; }
  return { setDevices: write, release };
}

async function askEverMock(controlFile: string, timeoutMs: number): Promise<void> {
  let control: { pid?: unknown; port?: unknown; token?: unknown };
  try { control = JSON.parse(fs.readFileSync(controlFile, 'utf8')) as typeof control; } catch { return; } // 켜져 있지 않거나 이 기능이 없는 옛 버전
  if (typeof control.pid !== 'number' || !alive(control.pid)) return;
  let reason: string;
  try {
    const res = await fetch(`http://127.0.0.1:${control.port}/v1/usb/release`, { method: 'POST', headers: { authorization: `Bearer ${control.token}` }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) return;
    reason = `HTTP ${res.status}`;
  } catch (err) {
    if (((err as Error).cause as NodeJS.ErrnoException | undefined)?.code === 'ECONNREFUSED') return; // 강제 종료 뒤 남은 파일(pid 는 다른 프로세스가 씀)
    reason = err instanceof Error ? err.message : String(err);
  }
  throw new Error(`EverMock 이 Android USB 를 놓지 않음(${reason}) — 함께 열면 서로 연결이 깨진다. EverMock 을 끄거나 다시 켠 뒤 시도하세요`);
}
