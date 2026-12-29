// 정답 자리(window.targets)를 읽는다. 엔진과 에이전트가 볼 수 없는 값이라 별도 브라우저로 같은 크기의 화면을 열어 얻는다.
import { findBrowser, launchBrowser } from '../../../packages/engine-web/src/index.ts';
export const VIEWPORT = { width: 412, height: 800 };
export type Box = { x: number; y: number; width: number; height: number; visible: boolean };
let browser: ReturnType<typeof launchBrowser> | undefined;
export async function targetsOf(url: string): Promise<Record<string, Box>> {
  const choice = findBrowser(process.env);
  if (!choice) throw new Error('브라우저 없음');
  browser ??= launchBrowser(choice, { headless: true });
  const page = await (await browser).newPage({ viewport: VIEWPORT });
  try { await page.goto(url); return await page.evaluate('window.targets') as Record<string, Box>; } finally { await page.close(); }
}
export async function closeTargets(): Promise<void> { const b = browser; browser = undefined; await (await b)?.close(); }
