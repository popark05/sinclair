// iOS 러너 HTTP 클라이언트(ios-backend 02): 기기 안 XCUITest 러너(호스트 포트 포워드 너머)에 Bearer 토큰으로.
// 계약(Android 헬퍼와 같은 모양): GET /ping·/dump·/snapshot·/app/foreground, POST /action·/app. 러너는 포인트, 호스트는 픽셀 — 여기서 배율로 바꾼다.
// 앱 위에 시스템 알림창이 떠 있으면 /dump·/snapshot 이 alert 로 따로 주고, type·key 는 409 로 거부한다.
import * as http from 'node:http';
import type { Point, SemanticNode, SnapshotResult, SystemUi } from '@sinclair/protocol';
import { toSemanticTree, type IosElement } from './ios-tree.ts';
import { backButtonPoint } from './back-button.ts';
import { iosSystemUi } from './system-bars.ts';

export interface IosRunnerPing { ok: boolean; version: string; iosVersion: string; model: string; screen: { width: number; height: number }; scale: number }
export const IOS_RUNNER_PORT = 22087;
// XCUITest 는 동작마다 앱이 잠잠해지길 기다려 느리다: 앱 실행은 수십 초(첫 실행·스플래시), 입력·트리는 십수 초까지
/** 입력의 기한. XCUITest 는 계속 움직이는 앱을 60초까지 기다린 뒤 입력을 낸다 — 그보다 먼저 포기하면 실패라고 해 놓은 탭이 뒤늦게 눌린다(실기, screen-vision 17) */
export const ACTION_TIMEOUT_MS = 75_000;
const TIMEOUT_MS: Record<string, number> = { '/snapshot': 20_000, '/dump': 20_000, '/action': ACTION_TIMEOUT_MS, '/app': 60_000, '/url': 60_000, '/app/foreground': 15_000 };
interface RunnerScreen { root: IosElement; alert?: IosElement; screenshot?: string }
/** 홈 화면(springboard) 트리에 있는 앱 카드의 식별자: 앞에 떠 있는 앱도 카드로 있다(실기 iOS 27.2.1) */
const APP_CARD = /^card:([\w.-]+):sceneID:/;
function appCards(root: IosElement): string[] {
  const ids = new Set<string>();
  const walk = (e: IosElement): void => { const id = APP_CARD.exec(e.identifier ?? '')?.[1]; if (id) ids.add(id); e.children.forEach(walk); };
  walk(root);
  return [...ids];
}
const round2 = (v: number): number => Math.round(v * 100) / 100;

export class IosRunnerClient {
  private scale = 0;
  constructor(private readonly port: number, private readonly token: string) {}

  async ping(): Promise<IosRunnerPing> {
    const p = await this.request('GET', '/ping') as IosRunnerPing;
    if (typeof p.scale === 'number' && p.scale > 0) this.scale = p.scale;
    return p;
  }
  private async ensureScale(): Promise<number> { if (!this.scale) await this.ping(); return this.scale || 1; }
  private pt(p: Point, scale: number): { x: number; y: number } { return { x: round2(p.x / scale), y: round2(p.y / scale) }; }

  /**
   * 앞 화면의 트리. 러너는 자기가 띄웠거나 후보로 받은 앱만 앞 화면으로 안다: 설치 목록을 못 얻는 기기(iOS 27.2 에 Xcode 26.3)에서 사람이 아이콘으로 연 앱은
   * 몰라보고 홈 화면의 트리를 준다. 그 트리의 앱 카드를 후보로 돌려주면 러너가 앞에 있는 앱을 기억한다. 카드의 앱이 앞에 없으면 정말 홈 화면이다
   */
  private async screen(path: '/dump' | '/snapshot'): Promise<RunnerScreen> {
    const r = await this.request('GET', path) as RunnerScreen;
    return (await this.foregroundCard(r.root)) ? await this.request('GET', path) as RunnerScreen : r;
  }
  private async foregroundCard(root: IosElement): Promise<string | null> {
    const cards = appCards(root);
    return cards.length ? this.foreground(cards).catch(() => null) : null;
  }
  async dump(bundleId?: string): Promise<SemanticNode> {
    const scale = await this.ensureScale();
    const r = bundleId ? await this.request('GET', `/dump?bundleId=${encodeURIComponent(bundleId)}`) as RunnerScreen : await this.screen('/dump');
    return toSemanticTree(r.root, scale, r.alert);
  }
  /** 막대의 자리와 키보드(spec 0006). 키보드는 앱 트리에 원소로 있다 */
  async systemUi(): Promise<SystemUi | undefined> {
    const scale = await this.ensureScale();
    return iosSystemUi((await this.screen('/dump')).root, scale);
  }
  /** 누를 뒤로 버튼의 자리(픽셀). 없거나 알림창이 떠 있으면 undefined */
  async backButton(): Promise<Point | undefined> {
    const scale = await this.ensureScale();
    const { root, alert } = await this.screen('/dump');
    const p = alert ? undefined : backButtonPoint(root);
    return p && { x: Math.round(p.x * scale), y: Math.round(p.y * scale) };
  }
  async snapshot(): Promise<Omit<SnapshotResult, 'capturedAt'>> {
    const scale = await this.ensureScale();
    const r = await this.screen('/snapshot');
    return { root: toSemanticTree(r.root, scale, r.alert), ...(r.screenshot ? { screenshot: { format: 'png' as const, base64: r.screenshot }, atomic: false, detail: '러너가 그림과 트리를 차례로 찍음' } : { screenshot: { format: 'png' as const, base64: '' }, atomic: false, detail: '러너가 스크린샷 없이 응답함' }) };
  }
  async tap(p: Point): Promise<void> { const s = await this.ensureScale(); await this.request('POST', '/action', { action: 'tap', ...this.pt(p, s) }); }
  async longPress(p: Point, durationMs: number): Promise<void> { const s = await this.ensureScale(); await this.request('POST', '/action', { action: 'long_press', ...this.pt(p, s), durationMs }); }
  async swipe(a: Point, b: Point, durationMs: number): Promise<void> {
    const s = await this.ensureScale();
    const from = this.pt(a, s), to = this.pt(b, s);
    await this.request('POST', '/action', { action: 'swipe', fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, durationMs });
  }
  async type(text: string): Promise<void> { await this.request('POST', '/action', { action: 'type', text }); }
  /** 키: return·delete·tab·escape 등(러너가 XCUIKeyboardKey 로) */
  async key(key: string): Promise<void> { await this.request('POST', '/action', { action: 'key', key }); }
  /** 하드웨어 버튼: home·volume_up·volume_down(XCUIDevice.Button) */
  async button(name: 'home' | 'volume_up' | 'volume_down'): Promise<void> { await this.request('POST', '/action', { action: 'button', button: name }); }
  async app(action: 'launch' | 'terminate' | 'activate', bundleId: string): Promise<void> { await this.request('POST', '/app', { action, bundleId }); }
  /** 앱의 권한 하나를 '아직 답하지 않음' 으로 되돌린다(러너 0.4.0) */
  async resetPermission(bundleId: string, resource: string): Promise<void> { await this.request('POST', '/app', { action: 'reset-permission', bundleId, resource }); }
  /** URL 을 맡은 앱으로 연다(iOS 16.4+). 맡은 앱이 없으면 러너가 400 */
  async openUrl(url: string): Promise<void> { await this.request('POST', '/url', { url }); }
  /** 앞 화면 앱. candidates(설치 앱 목록)를 주면 러너가 띄우지 않은 앱(사람이 연 앱)도 그중에서 찾는다 */
  async foreground(candidates?: readonly string[]): Promise<string | null> {
    const r = candidates?.length ? await this.request('POST', '/app/foreground', { candidates }) : await this.request('GET', '/app/foreground');
    return (r as { bundleId: string | null }).bundleId;
  }
  /** 후보를 모를 때의 앞 화면 앱: 홈 화면 트리의 앱 카드에서 찾는다. 트리를 읽으므로 잦은 확인에는 쓰지 않는다 */
  async foregroundFromCards(): Promise<string | null> { return this.foregroundCard((await this.request('GET', '/dump') as RunnerScreen).root); }

  private request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
    const timeout = TIMEOUT_MS[path.split('?')[0]!] ?? 5_000;
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: this.port, path, method, timeout, headers: { authorization: `Bearer ${this.token}`, ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode !== 200) return reject(new Error(`iOS 러너 ${path}: HTTP ${res.statusCode} ${text.slice(0, 200)}`));
          try { resolve(text ? JSON.parse(text) : null); } catch (e) { reject(new Error(`iOS 러너 응답 JSON 파싱 실패(${path}): ${(e as Error).message}`)); }
        });
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error(`iOS 러너 응답 시간 초과(${path}, ${timeout}ms)`)));
      req.on('error', reject);
      req.end(payload);
    });
  }
}
