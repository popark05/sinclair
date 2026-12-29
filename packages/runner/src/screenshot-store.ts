// 기준 그림 저장소(spec 0006): 테스트 파일 옆 `<파일>-screenshots/<이름>.<플랫폼>-<너비>x<높이>.png`.
// 이번 run 에서 쓴 그림을 기억한다 — 아무도 보지 않은 그림과 견줘 재시도가 통과하지 않게.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** 기준 그림을 쓸지: none 은 쓰지 않는다(자동 실행), missing 은 없는 것만(로컬 작성), all 은 다른 것도 바꾼다(의도한 변경) */
export const SCREENSHOT_WRITES = ['none', 'missing', 'all'] as const;
export type ScreenshotWrite = (typeof SCREENSHOT_WRITES)[number];

/** 파일 이름이 되므로 경로 글자를 받지 않는다. 한글은 macOS 와 Linux 의 유니코드 표현이 달라 같은 파일을 못 찾을 수 있다 */
export const SCREENSHOT_NAME = /^[A-Za-z0-9_-]{1,80}$/;

export interface BaselineKey { testFile: string; name: string; platform: string; width: number; height: number }

export interface ScreenshotStore {
  readonly write: ScreenshotWrite;
  file(key: BaselineKey): string;
  /** 없으면 undefined. 읽지 못하는 까닭이 '없음' 이 아니면 던진다 */
  read(file: string): Promise<Uint8Array | undefined>;
  save(file: string, png: Uint8Array): Promise<void>;
  /** 이번 run 에서 쓴 그림인가(재시도·다른 테스트 포함) */
  isNew(file: string): boolean;
  /** 이름은 같고 플랫폼·크기가 다른 기준 그림의 파일 이름들 */
  others(key: BaselineKey): Promise<string[]>;
}

export function createScreenshotStore(write: ScreenshotWrite = 'none'): ScreenshotStore {
  if (!SCREENSHOT_WRITES.includes(write)) throw new RangeError(`screenshots 는 ${SCREENSHOT_WRITES.join('|')} 중 하나여야 함: ${String(write)}`);
  const written = new Set<string>();
  const dirOf = (testFile: string) => `${path.resolve(testFile)}-screenshots`;
  return {
    write,
    file: (k) => path.join(dirOf(k.testFile), `${k.name}.${k.platform}-${k.width}x${k.height}.png`),
    async read(file) {
      try { return new Uint8Array(await fs.readFile(file)); } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw err;
      }
    },
    async save(file, png) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      // 쓰다 끊긴 반쪽 그림이 기준으로 남지 않게 옆에 쓰고 이름을 바꾼다
      const tmp = `${file}.${randomUUID()}.tmp`;
      try { await fs.writeFile(tmp, png); await fs.rename(tmp, file); } catch (err) { await fs.rm(tmp, { force: true }); throw err; }
      written.add(file);
    },
    isNew: (file) => written.has(file),
    async others(k) {
      const own = path.basename(this.file(k));
      const names = await fs.readdir(dirOf(k.testFile)).catch(() => [] as string[]);
      return names.filter((n) => n.startsWith(`${k.name}.`) && n.endsWith('.png') && n !== own).sort();
    },
  };
}
