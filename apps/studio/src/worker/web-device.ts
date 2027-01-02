// 작업 프로세스의 웹 기기(studio-web 01): 이 머신의 Chromium 하나를 기기처럼. 헤드리스로 띄워 패널은 스크린샷으로 보고,
// 패널 조작·세션·판정·테스트 실행이 모두 **같은 엔진(같은 탭)** 을 쓴다 — 세션이 한 일이 패널에 보이고, 패널에서 연 페이지에서 세션이 시작한다.
// 브라우저는 처음 쓸 때 띄우고 close 에서 닫는다. engine-web(→ playwright-core)은 웹 기기를 볼 때만 불러온다(번들에서 external).
import type { SemanticNode } from '@sinclair/protocol';
import type { WebEngine } from '@sinclair/engine-web';
import type { DeviceStream } from '@sinclair/device-layer';
import type { StreamFrame } from '@sinclair/protocol';
import { WEB_DEVICE_ID, type StudioDevice, type StudioKey, type StudioSnapshot } from '../shared/studio-ipc.ts';
import type { DeviceConnection } from './device-session.ts';

export { WEB_DEVICE_ID };

const KEYS: Record<StudioKey, string> = { enter: 'Enter', backspace: 'Backspace', tab: 'Tab', escape: 'Escape', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

export interface WebDevice {
  /** 목록에 넣을 웹 기기. 브라우저가 없으면 available false 와 사유 */
  info(): Promise<{ available: true; device: StudioDevice } | { available: false; reason: string; device?: undefined }>;
  snapshot(): Promise<StudioSnapshot>;
  tap(x: number, y: number): Promise<void>;
  /** 드래그: 손가락으로 끄는 것처럼 — 위로 끌면 아래로 스크롤 */
  swipe(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void>;
  text(text: string): Promise<void>;
  key(key: StudioKey): Promise<void>;
  /** back = 브라우저 뒤로, home = 마지막으로 연 주소를 새 탭으로(처음 화면 — 모바일 '앱 다시 띄우기' 와 같은 뜻) */
  button(button: 'back' | 'home'): Promise<void>;
  navigate(url: string): Promise<void>;
  /** 지금 페이지 URL(빈 탭이면 null) — 툴바의 '현재 앱' */
  currentUrl(): Promise<string | null>;
  /** 세션·판정·테스트 실행이 쓰는 엔진(같은 탭) */
  engine(): Promise<WebEngine>;
  /** 실시간 화면(live-stream 03): CDP screencast 를 stream-frames(설정 jpeg + JPEG)로 */
  openStream(): Promise<DeviceStream>;
  close(): Promise<void>;
}

export function createWebDevice(opts: { env: NodeJS.ProcessEnv }): WebDevice {
  const load = () => import('@sinclair/engine-web');
  let engine: Promise<WebEngine> | undefined;
  let version = '';
  /** 마지막으로 연 주소(home 이 돌아갈 곳). 세션·테스트가 연 주소는 모른다 — 패널의 주소 칸이 정한다 */
  let home: string | undefined;
  const live = (): Promise<WebEngine> => (engine ??= load().then((m) => m.createWebEngine({ env: opts.env })).then((e) => { version = e.browserVersion; return e; }).catch((err: unknown) => { engine = undefined; throw err; }));

  const device: WebDevice = {
    async info() {
      let m: Awaited<ReturnType<typeof load>>;
      try { m = await load(); } catch (err) { return { available: false, reason: `웹 엔진을 불러오지 못함: ${err instanceof Error ? err.message.split('\n')[0]! : String(err)}` }; }
      const choice = m.findBrowser(opts.env);
      if (!choice) return { available: false, reason: opts.env.SINCLAIR_WEB_BROWSER ? `${m.NO_BROWSER} (SINCLAIR_WEB_BROWSER=${opts.env.SINCLAIR_WEB_BROWSER} 가 없음)` : m.NO_BROWSER };
      return { available: true, device: { id: WEB_DEVICE_ID, platform: 'web', model: 'Chromium', osVersion: version, state: 'device', stateDetail: choice.label } };
    },
    async snapshot() {
      const e = await live();
      // 세션·테스트의 restart 가 탭을 닫고 새로 여는 순간 패널 폴링이 겹치면 닫힌 탭을 읽는다: 한 번 기다렸다 다시(새 탭)
      const o = await e.observe({ pixels: true }).catch(async (err: unknown) => {
        if (!/has been closed/.test(err instanceof Error ? err.message : String(err))) throw err;
        await new Promise((r) => setTimeout(r, 300));
        return e.observe({ pixels: true });
      });
      return { png: Buffer.from(o.pixels!).toString('base64'), root: o.root as SemanticNode, capturedAt: new Date().toISOString(), ...(o.location ? { location: o.location } : {}) };
    },
    async tap(x, y) { await (await live()).performAt(x, y, 'tap'); },
    async swipe(from, to) { await (await live()).wheel(from.x, from.y, from.x - to.x, from.y - to.y); },
    async text(text) { await (await live()).keyboard.type(text); },
    async key(key) { await (await live()).keyboard.press(KEYS[key]); },
    async button(button) {
      const e = await live();
      if (button === 'back') await e.session.back();
      else await e.session.restart(home ?? (await device.currentUrl()) ?? undefined);
    },
    async navigate(url) { home = url; await (await live()).session.open(url); },
    async currentUrl() {
      if (!engine) return null;
      const location = (await (await live()).observe()).location;
      return location && location !== 'about:blank' ? location : null;
    },
    engine: live,
    async openStream() {
      const e = await live();
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let closed = false;
      let size = '';
      const stop = await e.screencast((f) => {
        const s = `${f.width}x${f.height}`;
        if (s !== size) { size = s; queue.push({ kind: 'config', config: { codec: 'jpeg', width: f.width, height: f.height, deviceWidth: f.width, deviceHeight: f.height } }); }
        // 받는 쪽이 늦으면 옛 JPEG 는 버린다(라이브 화면은 마지막 것만 뜻이 있다) — 설정은 남긴다
        while (queue.filter((x) => x.kind === 'jpeg').length >= 3) queue.splice(queue.findIndex((x) => x.kind === 'jpeg'), 1);
        queue.push({ kind: 'jpeg', data: f.jpeg });
        wake?.();
      });
      const close = async (): Promise<void> => { if (closed) return; closed = true; wake?.(); await stop(); };
      async function* frames(): AsyncGenerator<StreamFrame> {
        try {
          while (!closed) {
            const next = queue.shift();
            if (next) yield next; else await new Promise<void>((r) => { wake = r; });
          }
        } finally { await close(); }
      }
      return { frames: frames(), close };
    },
    async close() { const e = engine; engine = undefined; await (await e?.catch(() => undefined))?.dispose(); },
  };
  return device;
}

/** 디바이스 연결 + 웹 기기: 목록에 웹 기기를 붙이고 deviceId 'web' 의 조작은 웹 기기로 보낸다. 디바이스 연결이 없어도(none) 웹 기기는 쓴다 */
export function withWebDevice(conn: DeviceConnection, web: WebDevice): DeviceConnection & { navigate(deviceId: string, url: string): Promise<void> } {
  const isWeb = (id: string): boolean => id === WEB_DEVICE_ID;
  return {
    ...conn,
    get connection() { return conn.connection; }, // 펼치면 그때의 값으로 굳는다(데몬이 다시 켜지면 바뀐다)
    listDevices: async () => {
      const [list, w] = await Promise.all([conn.listDevices(), web.info()]);
      return w.available ? [...list, w.device] : list;
    },
    foregroundApp: (id) => (isWeb(id) ? web.currentUrl() : conn.foregroundApp(id)),
    onHome: async (id) => !isWeb(id) && conn.onHome(id),
    snapshot: (id) => (isWeb(id) ? web.snapshot() : conn.snapshot(id)),
    tap: (id, x, y) => (isWeb(id) ? web.tap(x, y) : conn.tap(id, x, y)),
    swipe: (id, from, to, ms) => (isWeb(id) ? web.swipe(from, to) : conn.swipe(id, from, to, ms)),
    text: (id, t) => (isWeb(id) ? web.text(t) : conn.text(id, t)),
    key: (id, k) => (isWeb(id) ? web.key(k) : conn.key(id, k)),
    button: (id, b) => (isWeb(id) ? web.button(b) : conn.button(id, b)),
    navigate: async (id, url) => { if (!isWeb(id)) throw new Error('주소 이동은 웹 기기에서만'); await web.navigate(url); },
    openStream: async (id, o) => {
      if (isWeb(id)) return web.openStream();
      if (!conn.openStream) throw new Error('이 연결은 실시간 화면이 없음');
      return conn.openStream(id, o);
    },
    close: async () => { await web.close().catch(() => {}); await conn.close(); },
  };
}
