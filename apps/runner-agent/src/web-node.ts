// 웹 브라우저 슬롯(spec 0004): 노드가 Fleet 에 브라우저를 기기처럼 보고한다. 슬롯 하나 = 동시에 돌 수 있는 브라우저 하나.
// 슬롯 id 는 Fleet 전체에서 유일해야 한다(기기 lease 가 id 로 독점을 가른다): `<agentId>:web-chromium-<n>`.
// 엔진은 run 마다 새 브라우저(createWebEngine) — USB 같은 공유 자원이 없어 데몬이 준비·정리할 것이 없다(워커가 직접 띄운다).
// engine-web(→ playwright-core)은 웹을 쓸 때만 불러온다: 번들에서 playwright-core 는 external(설치본 node_modules)이라 fake·mobile 실행이 그것에 기대지 않게.
const loadWeb = () => import('@sinclair/engine-web');
import type { NodeDevice } from '@sinclair/protocol';
import { parseWebView, type RunArgs } from './args.ts';
import type { EngineHandle } from './engines.ts';

const SLOT = /(^|:)web-chromium-\d+$/;
export const webSlotId = (agentId: string, n: number): string => `${agentId}:web-chromium-${n}`;
export const isWebSlot = (id: string | undefined): boolean => id !== undefined && SLOT.test(id);

/** 웹 Run 의 시작 URL: --web-app, 없으면 --engine web 의 --app */
export const webStartUrl = (args: Pick<RunArgs, 'engine' | 'app' | 'webApp'>): string | undefined => args.webApp ?? (args.engine === 'web' ? args.app : undefined);

/** 웹 슬롯에서 돌 run 의 인자: 엔진 web, 세션 앱은 시작 URL(모바일 앱 id 는 쓰지 않는다) */
export function forWebSlot(args: RunArgs): RunArgs {
  const { app: _app, iosApp: _ios, ...rest } = args;
  const url = webStartUrl(args);
  return { ...rest, engine: 'web', ...(url ? { app: url } : {}) };
}

export interface BrowserInfo { label: string; version: string }

/** 이 머신의 브라우저를 한 번 띄워 버전을 안다(슬롯 보고의 osVersion). 없거나 못 띄우면 사유 */
export async function probeBrowser(env: NodeJS.ProcessEnv = process.env): Promise<BrowserInfo | { error: string }> {
  let web: Awaited<ReturnType<typeof loadWeb>>;
  try { web = await loadWeb(); } catch (err) { return { error: `웹 엔진을 불러오지 못함: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` }; }
  const { findBrowser, launchBrowser, NO_BROWSER } = web;
  const choice = findBrowser(env);
  if (!choice) return { error: NO_BROWSER };
  try {
    const browser = await launchBrowser(choice, { headless: true });
    const version = browser.version();
    await browser.close().catch(() => undefined);
    return { label: choice.label, version };
  } catch (err) {
    return { error: `${choice.label} 를 띄우지 못함: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` };
  }
}

export const webSlots = (agentId: string, count: number, browser: BrowserInfo): NodeDevice[] =>
  Array.from({ length: count }, (_, i) => ({ id: webSlotId(agentId, i + 1), platform: 'web', model: 'Chromium', osVersion: browser.version, connection: 'device' }));

/** run 하나용 웹 엔진. 브라우저가 없으면 EngineError(device-unavailable) → run 은 blocked */
export async function webEngineHandle(args: RunArgs, log: (line: string) => void): Promise<EngineHandle> {
  const url = webStartUrl(args);
  const { createWebEngine } = await loadWeb();
  const engine = await createWebEngine({ ...(url ? { startUrl: url } : {}), ...parseWebView(args.webView), env: process.env });
  const label = `${engine.browserLabel} ${engine.browserVersion}`;
  log(`브라우저 ${label}${args.webView ? `, 화면 ${args.webView}` : ''}${url ? `, 시작 URL ${url}` : ''}`);
  return { engine, deviceId: args.device ?? 'web-chromium-1', deviceLabel: label, dispose: async () => { await engine.dispose?.(); } };
}
