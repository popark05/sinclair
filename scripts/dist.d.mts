export const NODE_VERSION: string;
export const HELPER_APK_VERSION: string;
export const TARGETS: Record<string, { node: string; archive: string; exe: string; win: boolean; /** iPhone 실시간 화면 도구의 아키텍처(mac 타깃만) */ iosScreen?: 'arm64' | 'x64' }>;
export function defaultCacheDir(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string;
export function fetchNode(target: string, opts?: { version?: string; base?: string; cacheDir?: string; fetch?: typeof fetch }): Promise<{ exe: string; license: string; fromCache: boolean }>;
export function assembleDistributable(opts: {
  target: string; outDir?: string; version?: string; nodeBinary?: string; nodeLicense?: string; zip?: boolean; log?: (line: string) => void; bundlesDir?: string;
  nodeFetchOptions?: { version?: string; base?: string; cacheDir?: string; fetch?: typeof fetch }; helperApk?: string;
  /** 미리 빌드한 Console 디렉터리. 없으면 pnpm --filter @sinclair/console build */
  consoleDir?: string;
  /** iPhone 실시간 화면 도구를 outDir 에 만든다(mac 타깃만). 기본은 buildIosScreen(swiftc) */
  iosScreen?: (arch: 'arm64' | 'x64', outDir: string) => void;
}): Promise<{ stageDir: string; zipPath?: string; files: string[]; manifest: { target: string; version: string; node: string; helper: string; builtOn: string; zipMb?: number; files: string[] } }>;
export function buildConsole(log?: (line: string) => void): string;
export function buildIosScreen(arch: 'arm64' | 'x64', outDir: string): void;
