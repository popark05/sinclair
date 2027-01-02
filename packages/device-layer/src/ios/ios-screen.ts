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
/** 도구가 macOS 카메라 권한 창을 띄우고 기다리는 동안 표준 오류에 내는 표지 — 사람이 누를 때까지는 조용해도 끊긴 것이 아니다 */
export const PERMISSION_WAIT_MARK = '카메라 권한을 묻는 중';
/** 권한 창 대기의 상한(사람이 자리에 없으면 결국 끝낸다) */
const PERMISSION_WAIT_MS = 5 * 60_000;

export async function spawnIosScreen(binary: string, udid: string, opts: DeviceStreamOptions & { fps?: number; /** 테스트용 — 끊김 판정 */ quietMs?: number }): Promise<DeviceStream & { exited(): boolean }> {
  const child = spawn(binary, [udid, String(opts.maxSize ?? 1280), String(opts.fps ?? 15)], { stdio: ['pipe', 'pipe', 'pipe'] });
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
  const reason = (): string => stderr.split('\n').map((l) => l.trim()).filter((l) => l && !/deprecated/i.test(l)).at(-1) ?? `종료 코드 ${exitCode}`;
  async function* frames(): AsyncGenerator<StreamFrame> {
    const parser = createStreamFrameParser();
    const queue: Buffer[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    child.stdout.on('data', (d: Buffer) => { queue.push(d); wake?.(); });
    child.stderr.on('data', () => wake?.()); // 권한 창 표지가 오면 상한을 다시 정한다
    child.stdout.on('end', () => { ended = true; wake?.(); });
    try {
      while (!closed) {
        const chunk = queue.shift();
        if (chunk) { for (const f of parser.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))) yield f; continue; }
        if (ended) {
          await exited;
          if (!closed && exitCode !== 0) throw new Error(`iPhone 실시간 화면 실패: ${reason()}`);
          return;
        }
        const asking = reason().includes(PERMISSION_WAIT_MARK);
        // 도구가 아직 아무 말도 안 했으면(기동 중) 기본 상한 — quietMs 는 첫 출력 뒤부터
        const limit = asking ? PERMISSION_WAIT_MS : !spoke ? Math.max(opts.quietMs ?? 0, QUIET_LIMIT_MS) : opts.quietMs ?? QUIET_LIMIT_MS;
        const quiet = await Promise.race([new Promise<boolean>((r) => { wake = () => r(false); }), new Promise<boolean>((r) => setTimeout(() => r(true), limit).unref())]);
        if (quiet && !closed && !asking && reason().includes(PERMISSION_WAIT_MARK)) continue; // 기다리는 사이 표지가 왔다 — 권한 창 상한으로 다시
        if (quiet && !closed) throw new Error(`iPhone 실시간 화면이 ${Math.round(limit / 1000)}초 동안 프레임을 내지 않음${stderr ? `: ${reason()}` : ' — macOS 카메라 권한(시스템 설정 > 개인정보 보호 및 보안 > 카메라)을 확인'}`);
      }
    } finally { await close(); }
  }
  return { frames: frames(), close, exited: () => exitCode !== undefined };
}
