// iPhone 실시간 화면(ios-live 01): sinclair-ios-screen(macOS AVFoundation — QuickTime 과 같은 화면 캡처 장치, packages/device-layer/ios-screen)을
// 띄워 표준 출력의 protocol stream-frames(설정 jpeg + JPEG)를 읽는다. 설정의 기기 크기는 캡처 원본 픽셀 = iOS 트리·탭 좌표(러너 포인트 × 배율)와 같은 단위.
// 도구는 표준 입력이 닫히면 끝나고, 실패(장치 없음·카메라 권한)는 표준 오류 한 줄과 종료 코드로 알린다.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStreamFrameParser, type StreamFrame } from '@sinclair/protocol';
import type { DeviceStream, DeviceStreamOptions } from '../backend.ts';

export const IOS_SCREEN_BUILD_HINT = 'packages/device-layer/ios-screen/build.sh 로 빌드하거나 SINCLAIR_IOS_SCREEN 에 경로를 준다(macOS 전용)';

/**
 * 도구 위치: SINCLAIR_IOS_SCREEN(Studio 설치본의 작업 프로세스), 다음 설치본 자산 SINCLAIR_RESOURCES_DIR/ios-screen(데몬 — 있을 때만. 환경변수가 없어도 runner-agent 가 자기 자산 폴더를 넣어 부른다),
 * 없으면 리포 빌드 산출물(번들에서는 존재하지 않는 경로가 되어 빌드 안내 오류로 끝난다)
 */
export function iosScreenBinary(env: NodeJS.ProcessEnv): string {
  if (env.SINCLAIR_IOS_SCREEN) return env.SINCLAIR_IOS_SCREEN;
  const bundled = env.SINCLAIR_RESOURCES_DIR ? path.join(env.SINCLAIR_RESOURCES_DIR, 'ios-screen', 'sinclair-ios-screen') : undefined;
  if (bundled && existsSync(bundled)) return bundled;
  return fileURLToPath(new URL('../../ios-screen/build/sinclair-ios-screen', import.meta.url));
}

/** 정지 화면에서도 도구는 프레임을 낸다(캡처 장치가 계속 보낸다) — 이만큼 조용하면 끊긴 것 */
const QUIET_LIMIT_MS = 15_000;
/**
 * 첫 그림을 기다리는 시간(보통 4~6초). 넘으면 도구를 닫고 한 번만 다시 연다. 도구는 떠 있는데 그림이 오지 않는 때가 있다:
 * 다른 기기에 갔다 와 USB 가 다시 붙고 러너가 새로 뜨는 때와 겹쳤다(실기 iOS 27.2.1). 도구가 장치를 찾는 상한(10초)보다 길게 둔다
 */
const FIRST_FRAME_MS = 12_000;
/** 도구가 macOS 카메라 권한 창을 띄우고 기다리는 동안 표준 오류에 내는 표지 — 사람이 누를 때까지는 조용해도 끊긴 것이 아니다 */
export const PERMISSION_WAIT_MARK = '카메라 권한을 묻는 중';
/** 권한 창 대기의 상한(사람이 자리에 없으면 결국 끝낸다) */
const PERMISSION_WAIT_MS = 5 * 60_000;

export interface IosScreenOptions extends DeviceStreamOptions {
  fps?: number;
  /** 테스트용 — 끊김 판정(도구가 무엇이든 낸 뒤) */
  quietMs?: number;
  /** 테스트용 — 도구의 첫 출력을 기다리는 시간 */
  firstMs?: number;
  /** 첫 그림이 오지 않아 도구를 다시 열기 전에 기다릴 일 */
  beforeRetry?: () => Promise<void>;
}

/** 도구가 떠 있는데 그림을 내지 않는다 */
class QuietError extends Error {}

/** 도구 프로세스 하나 */
async function launch(binary: string, udid: string, opts: IosScreenOptions, lastTry: boolean): Promise<DeviceStream & { exited(): boolean }> {
  const child = spawn(binary, [udid, String(opts.maxSize ?? 1280), String(opts.fps ?? 15)], { stdio: ['pipe', 'pipe', 'pipe'] });
  const firstMs = lastTry ? QUIET_LIMIT_MS : FIRST_FRAME_MS;
  let stderr = '';
  let exitCode: number | null | undefined;
  let spoke = false;
  child.stderr.on('data', (d: Buffer) => { spoke = true; stderr = (stderr + d.toString('utf8')).slice(-2000); });
  child.stdout.once('data', () => { spoke = true; });
  const exited = new Promise<void>((resolve) => child.on('close', (code) => { exitCode = code; resolve(); }));
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', (e) => reject(new Error(`sinclair-ios-screen 을 띄우지 못함(${binary}): ${e.message} — ${IOS_SCREEN_BUILD_HINT}`))); });
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    child.stdin.end();
    const t = setTimeout(() => child.kill('SIGTERM'), 1_000);
    await exited;
    clearTimeout(t);
  };
  const said = (): string | undefined => stderr.split('\n').map((l) => l.trim()).filter((l) => l && !/deprecated/i.test(l)).at(-1);
  const reason = (): string => said() ?? `종료 코드 ${exitCode}`;
  async function* frames(): AsyncGenerator<StreamFrame> {
    const parser = createStreamFrameParser();
    const queue: Buffer[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    let framed = false;
    child.stdout.on('data', (d: Buffer) => { queue.push(d); wake?.(); });
    child.stderr.on('data', () => wake?.()); // 권한 창 표지가 오면 상한을 다시 정한다
    child.stdout.on('end', () => { ended = true; wake?.(); });
    try {
      while (!closed) {
        const chunk = queue.shift();
        if (chunk) { for (const f of parser.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))) { framed = true; yield f; } continue; }
        if (ended) {
          await exited;
          if (!closed && exitCode !== 0) throw new Error(`iPhone 실시간 화면 실패: ${reason()}`);
          return;
        }
        const asking = reason().includes(PERMISSION_WAIT_MARK);
        // 도구가 아직 아무 말도 안 했으면(기동 중) 기본 상한 — quietMs 는 첫 출력 뒤부터
        const limit = asking ? PERMISSION_WAIT_MS : !spoke ? opts.firstMs ?? firstMs : opts.quietMs ?? (framed ? QUIET_LIMIT_MS : firstMs);
        const quiet = await Promise.race([new Promise<boolean>((r) => { wake = () => r(false); }), new Promise<boolean>((r) => setTimeout(() => r(true), limit).unref())]);
        if (quiet && !closed && !asking && reason().includes(PERMISSION_WAIT_MARK)) continue; // 기다리는 사이 표지가 왔다 — 권한 창 상한으로 다시
        if (quiet && !closed) throw new (asking || framed ? Error : QuietError)(`iPhone 실시간 화면이 ${Math.round(limit / 1000)}초 동안 프레임을 내지 않음${said() ? `: ${said()}` : ' — macOS 카메라 권한(시스템 설정 > 개인정보 보호 및 보안 > 카메라)을 확인'}`);
      }
    } finally { await close(); }
  }
  return { frames: frames(), close, exited: () => exitCode !== undefined };
}

export async function spawnIosScreen(binary: string, udid: string, opts: IosScreenOptions): Promise<DeviceStream & { exited(): boolean }> {
  let tool = await launch(binary, udid, opts, false);
  let closed = false;
  async function* frames(): AsyncGenerator<StreamFrame> {
    try { yield* tool.frames; return; } catch (err) { if (!(err instanceof QuietError)) throw err; }
    await opts.beforeRetry?.(); // 앞 도구는 이미 닫혔다
    if (closed) return;
    const again = await launch(binary, udid, opts, true);
    tool = again;
    if (closed) { await again.close(); return; } // 띄우는 사이 닫혔다
    yield* again.frames;
  }
  return { frames: frames(), close: async () => { closed = true; await tool.close(); }, exited: () => tool.exited() };
}
