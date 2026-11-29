// 브라우저 해석(spec 0004): SINCLAIR_WEB_BROWSER(실행 파일) → 설치된 Google Chrome → Playwright 캐시의 Chromium.
// 사내망에서 내려받기에 기대지 않는다 — 설치된 Chrome 은 시스템 키체인의 사내 CA 를 그대로 신뢰한다.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

export type BrowserChoice =
  | { kind: 'path'; executablePath: string; label: string }
  | { kind: 'chrome'; label: string }
  | { kind: 'playwright'; label: string };

/** 운영체제별 Google Chrome 기본 위치 */
const CHROME_PATHS: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
};

/** 쓸 브라우저. 없으면 undefined(엔진 생성이 device-unavailable 로 안내) */
export function findBrowser(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): BrowserChoice | undefined {
  const given = env.SINCLAIR_WEB_BROWSER;
  if (given) return existsSync(given) ? { kind: 'path', executablePath: given, label: `SINCLAIR_WEB_BROWSER(${given})` } : undefined;
  if ((CHROME_PATHS[platform] ?? []).some((p) => existsSync(p))) return { kind: 'chrome', label: 'Google Chrome' };
  try { if (existsSync(chromium.executablePath())) return { kind: 'playwright', label: 'Playwright Chromium' }; } catch { /* Playwright 캐시 없음 */ }
  return undefined;
}

export const NO_BROWSER = '웹 브라우저를 찾을 수 없음 — Google Chrome 을 설치하거나 SINCLAIR_WEB_BROWSER 에 Chrome/Chromium 실행 파일 경로를 준다';

export async function launchBrowser(choice: BrowserChoice, opts: { headless: boolean }) {
  if (choice.kind === 'path') return chromium.launch({ executablePath: choice.executablePath, headless: opts.headless });
  if (choice.kind === 'chrome') return chromium.launch({ channel: 'chrome', headless: opts.headless });
  return chromium.launch({ headless: opts.headless });
}
