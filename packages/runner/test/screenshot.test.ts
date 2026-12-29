// 스크린샷 비교(spec 0006): 트리의 rect 를 색칠한 진짜 PNG 를 주는 페이크로 판정 규칙·기준 그림·덮기·아티팩트를 확인한다.
// 실제 브라우저의 그림은 apps/runner-agent/test/screenshot.browser.test.ts 가 본다.
import { describe, it, expect as vexpect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { decodePng, encodePng } from '@sinclair/agent';
import type { Engine, Observation, ObserveOptions, SemanticNode, SystemUi } from '@sinclair/protocol';
import { FakeEngine } from '@sinclair/protocol/testing';
import { AssertionError, createScreen, expect, runTests, type ScreenshotOptions, type ScreenshotWrite } from '../src/index.ts';
import type { ScreenshotContext } from '../src/screenshot.ts';
import { createScreenshotStore } from '../src/screenshot-store.ts';

type Rgb = readonly [number, number, number];
interface Box { ref: string; role?: string; text?: string; value?: string; secure?: boolean; rect: { x: number; y: number; width: number; height: number }; color: Rgb }
const WIDTH = 60, HEIGHT = 40;
const BLUE: Rgb = [26, 115, 232], GREEN: Rgb = [24, 128, 56], RED: Rgb = [200, 0, 0], MASK: Rgb = [255, 0, 255];

const BUTTON: Box = { ref: '@1', role: 'button', text: '저장', rect: { x: 5, y: 5, width: 20, height: 10 }, color: BLUE };
const CLOCK: Box = { ref: '@2', role: 'text', text: '12:00', rect: { x: 40, y: 5, width: 10, height: 6 }, color: RED };

/** 상자들을 그려 주는 엔진. scale 은 그림 픽셀 / 요소 단위(레티나 화면), next 는 관찰마다 상자를 바꾼다 */
class PaintEngine extends FakeEngine {
  boxes: Box[];
  observed = 0;
  /** 휴대폰 흉내: 막대의 자리와 키보드. root 는 창(대화상자)이 떠 트리 루트가 화면보다 작을 때 */
  system: SystemUi | undefined;
  windowRect = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
  onObserve: ((n: number, o?: ObserveOptions) => void) | undefined;
  constructor(boxes: Box[], private readonly scale = 1) { super({ root: { ref: '@0', role: 'root' } }); this.boxes = boxes; }
  private tree(): SemanticNode {
    return { ref: '@0', role: 'root', name: '문서 제목', rect: this.windowRect, children: this.boxes.map((b) => ({ ref: b.ref, role: b.role ?? 'text', ...(b.text ? { text: b.text } : {}), ...(b.value ? { value: b.value } : {}), ...(b.secure ? { states: { secure: true } } : {}), rect: b.rect })) };
  }
  override async observe(o?: ObserveOptions): Promise<Observation> {
    this.onObserve?.(++this.observed, o);
    this.setRoot(this.tree());
    const base = await super.observe(o);
    return o?.pixels ? { ...base, pixels: this.paint(), atomic: false, ...(o.system && this.system ? { system: this.system } : {}) } : base;
  }
  paint(): Uint8Array {
    const w = WIDTH * this.scale, h = HEIGHT * this.scale, rgb = new Uint8Array(w * h * 3).fill(255);
    for (const b of this.boxes) for (let y = b.rect.y * this.scale; y < (b.rect.y + b.rect.height) * this.scale; y++) for (let x = b.rect.x * this.scale; x < (b.rect.x + b.rect.width) * this.scale; x++) if (x < w && y < h) rgb.set(b.color, (y * w + x) * 3);
    return encodePng(rgb, w, h);
  }
}

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-shot-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** 한 번의 run: 같은 store 를 쓰는 동안은 같은 실행이다 */
function run(engine: Engine, write: ScreenshotWrite, holdsSecret: ScreenshotContext['holdsSecret'] = () => false) {
  const store = createScreenshotStore(write);
  const artifacts: Record<string, Uint8Array> = {};
  let shots = 0;
  const context: ScreenshotContext = { engine, testFile: path.join(dir, 'a.sinclair.ts'), store, nextShot: () => ++shots, holdsSecret, artifact: async (shot, role, png) => { artifacts[`${shot}-${role}`] = png; } };
  const screen = createScreen(engine, { timeoutMs: 200, pollMs: 10 });
  const check = (name: string, o?: ScreenshotOptions) => expect(screen, { screenshot: context }).toHaveScreenshot(name, { timeoutMs: 400, ...o });
  const checkButton = (name: string, o?: ScreenshotOptions) => expect(screen.getByRole('button'), { screenshot: context }).toHaveScreenshot(name, { timeoutMs: 400, ...o });
  return { screen, check, checkButton, artifacts, context };
}
async function failure(p: Promise<unknown>): Promise<Error> {
  try { await p; } catch (e) { return e as Error; }
  throw new Error('실패해야 하는데 통과함');
}
/** 기준을 만들고(실패) 새 실행인 척한다 */
const approve = async (boxes: Box[], name = 'home', o?: ScreenshotOptions, scale = 1) => { await failure(run(new PaintEngine(boxes, scale), 'missing').check(name, o)); };
const baseline = (name = 'home', size = `${WIDTH}x${HEIGHT}`) => path.join(dir, 'a.sinclair.ts-screenshots', `${name}.fake-${size}.png`);
const pixel = (png: Uint8Array, x: number, y: number) => { const b = decodePng(png)!; return [...b.data.subarray((y * b.width + x) * b.channels, (y * b.width + x) * b.channels + 3)]; };

describe('toHaveScreenshot 판정', () => {
  it('기준과 같으면 한 장으로 통과하고, 멈춘 그림을 요청한다', async () => {
    await approve([BUTTON]);
    const engine = new PaintEngine([BUTTON]);
    await run(engine, 'none').check('home');
    vexpect(engine.stillCalls).toBe(1);
    vexpect(engine.performed).toEqual([]);
  });

  it('색 하나가 바뀌면 실패하고 기준·지금·차이를 남긴다', async () => {
    await approve([BUTTON]);
    const r = run(new PaintEngine([{ ...BUTTON, color: GREEN }]), 'none');
    const e = await failure(r.check('home'));
    vexpect(e).toBeInstanceOf(AssertionError);
    vexpect(e.message).toContain('200픽셀(8.33%)');
    vexpect(e.message).toContain('--update-screenshots all');
    vexpect(Object.keys(r.artifacts).sort()).toEqual(['1-actual', '1-diff', '1-expected']);
    vexpect(pixel(r.artifacts['1-expected']!, 6, 6)).toEqual([...BLUE]);
    vexpect(pixel(r.artifacts['1-actual']!, 6, 6)).toEqual([...GREEN]);
    vexpect(pixel(r.artifacts['1-diff']!, 6, 6)).toEqual([255, 0, 0]);
  });

  it('옅은 바탕색만 바뀌어도 잡는다: 회색 버튼 → 연분홍(실기 iPhone 에서 허용치 0.2 로는 놓쳤다)', async () => {
    const gray: Box = { ...BUTTON, color: [233, 233, 234] };
    await approve([gray]);
    await run(new PaintEngine([gray]), 'none').check('home');
    const pink = () => run(new PaintEngine([{ ...gray, color: [245, 208, 208] }]), 'none');
    vexpect((await failure(pink().check('home'))).message).toContain('200픽셀');
    await pink().check('home', { threshold: 0.1 }); // 이만큼만 낮춰서는 놓친다
  });

  it('늦게 그려지는 화면은 기한 안에서 기다렸다 통과한다', async () => {
    await approve([BUTTON]);
    const engine = new PaintEngine([]);
    engine.onObserve = (n) => { if (n === 4) engine.boxes = [BUTTON]; };
    await run(engine, 'none').check('home', { timeoutMs: 3_000 });
  });

  it('허용 범위: 픽셀 수와 비율을 함께 주면 더 엄격한 쪽', async () => {
    await approve([BUTTON]);
    const changed = () => run(new PaintEngine([{ ...BUTTON, color: GREEN }]), 'none');
    await changed().check('home', { maxDiffPixels: 200 });
    await changed().check('home', { maxDiffPixelRatio: 0.1 });
    await failure(changed().check('home', { maxDiffPixels: 200, maxDiffPixelRatio: 0.01 }));
    await failure(changed().check('home', { maxDiffPixels: 199 }));
    await changed().check('home', { threshold: 1 });
  });

  it('요소만 견주면 다른 곳의 변화는 보지 않고, 요소의 크기가 달라지면 크기 차이로 알린다', async () => {
    await failure(run(new PaintEngine([BUTTON, CLOCK]), 'missing').checkButton('save'));
    vexpect(decodePng(fs.readFileSync(baseline('save')))).toMatchObject({ width: 20, height: 10 });
    await run(new PaintEngine([BUTTON, { ...CLOCK, color: BLUE }]), 'none').checkButton('save');
    const e = await failure(run(new PaintEngine([{ ...BUTTON, rect: { ...BUTTON.rect, width: 22 } }]), 'none').checkButton('save'));
    vexpect(e.message).toContain('크기가 다름(20x10 → 22x10)');
  });

  it('요소가 없거나 화면 밖에 걸치면 까닭을 알리고 실패한다', async () => {
    vexpect((await failure(run(new PaintEngine([]), 'missing').checkButton('save'))).message).toContain('화면에 없음');
    vexpect((await failure(run(new PaintEngine([{ ...BUTTON, rect: { ...BUTTON.rect, y: 35 } }]), 'missing').checkButton('save'))).message).toContain('scrollIntoView');
    vexpect(fs.existsSync(baseline('save'))).toBe(false);
  });

  it('읽을 수 없는 화면 그림은 통과가 아니라 엔진 오류다', async () => {
    vexpect(await failure(run(new FakeEngine({ root: { ref: '@0', role: 'root', rect: { x: 0, y: 0, width: 1, height: 1 } } }), 'missing').check('home'))).toMatchObject({ code: 'device-error' });
  });

  it('이름·옵션이 잘못되면 화면을 보기 전에 거부한다', async () => {
    const engine = new PaintEngine([BUTTON]);
    const r = run(engine, 'missing');
    for (const name of ['../home', 'home.png', '홈', '']) vexpect(await failure(r.check(name))).toBeInstanceOf(RangeError);
    for (const o of [{ threshold: 2 }, { maxDiffPixels: -1 }, { maxDiffPixelRatio: 1.5 }, { maskRegions: [{ x: 0, y: 0, width: -1, height: 1 }] }, { maxDiffPixel: 3 } as ScreenshotOptions]) vexpect(await failure(r.check('home', o))).toBeInstanceOf(RangeError);
    vexpect(engine.observed).toBe(0);
  });

  it('.not 과 러너 밖의 expect 는 unsupported-action', async () => {
    const engine = new PaintEngine([BUTTON]);
    const r = run(engine, 'missing');
    vexpect(await failure(expect(r.screen.getByRole('button'), { screenshot: r.context }).not.toHaveScreenshot('home'))).toMatchObject({ code: 'unsupported-action' });
    vexpect(await failure(expect(r.screen).toHaveScreenshot('home'))).toMatchObject({ code: 'unsupported-action' });
  });
});

describe('기준 그림', () => {
  it('missing: 없으면 만들고 실패한다. 같은 실행의 재시도도 실패, 다음 실행은 통과', async () => {
    const r = run(new PaintEngine([BUTTON]), 'missing');
    vexpect((await failure(r.check('home'))).message).toContain('새로 만들었음');
    vexpect(fs.existsSync(baseline())).toBe(true);
    vexpect((await failure(r.check('home'))).message).toContain('아직 확인되지 않음');
    await run(new PaintEngine([BUTTON]), 'missing').check('home');
  });

  it('missing 은 달라진 기준을 바꾸지 않는다', async () => {
    await approve([BUTTON]);
    const before = fs.readFileSync(baseline());
    await failure(run(new PaintEngine([{ ...BUTTON, color: GREEN }]), 'missing').check('home'));
    vexpect(fs.readFileSync(baseline())).toEqual(before);
  });

  it('none: 만들지 않고 지금 그림만 남기며, 크기가 다른 기준이 있으면 알린다', async () => {
    const r = run(new PaintEngine([BUTTON]), 'none');
    vexpect((await failure(r.check('home'))).message).toContain('기준 그림이 없음');
    vexpect(Object.keys(r.artifacts)).toEqual(['1-actual']);
    vexpect(fs.readdirSync(dir)).toEqual([]);
    await approve([BUTTON]);
    vexpect((await failure(run(new PaintEngine([BUTTON], 2), 'none').check('home'))).message).toContain(`home.fake-${WIDTH}x${HEIGHT}.png`);
  });

  it('all: 달라진 기준을 바꾸고 통과한다. 같은 것은 다시 쓰지 않고, 같은 이름을 다른 화면에 또 쓰면 실패', async () => {
    await approve([BUTTON]);
    const stamp = fs.statSync(baseline()).mtimeMs;
    await run(new PaintEngine([BUTTON]), 'all').check('home');
    vexpect(fs.statSync(baseline()).mtimeMs).toBe(stamp);
    const engine = new PaintEngine([{ ...BUTTON, color: GREEN }]);
    const r = run(engine, 'all');
    await r.check('home');
    vexpect(pixel(fs.readFileSync(baseline()), 6, 6)).toEqual([...GREEN]);
    engine.boxes = [CLOCK];
    vexpect((await failure(r.check('home'))).message).toContain('다른 이름');
    vexpect(pixel(fs.readFileSync(baseline()), 6, 6)).toEqual([...GREEN]);
  });

  it('멈추지 않는 화면은 기준으로 삼지 않는다', async () => {
    const engine = new PaintEngine([BUTTON]);
    engine.onObserve = (n) => { engine.boxes = [{ ...BUTTON, rect: { ...BUTTON.rect, x: 5 + (Math.floor(n / 2) % 10) } }]; };
    const r = run(engine, 'missing');
    vexpect((await failure(r.check('home'))).message).toContain('멈추지 않아');
    vexpect(fs.existsSync(baseline())).toBe(false);
  });

  it('손상된 기준은 통과로 넘기지 않는다', async () => {
    await approve([BUTTON]);
    fs.writeFileSync(baseline(), 'not a png');
    vexpect((await failure(run(new PaintEngine([BUTTON]), 'none').check('home'))).message).toContain('기준 그림을 읽지 못함');
  });
});

describe('덮기', () => {
  it('mask 한 요소와 maskRegions 는 바뀌어도 통과하고, 기준 그림에도 덮여 있다', async () => {
    const engine = new PaintEngine([BUTTON, CLOCK]);
    const r = run(engine, 'missing');
    await failure(r.check('home', { mask: [r.screen.getByText('12:00')] }));
    vexpect(pixel(fs.readFileSync(baseline()), 41, 6)).toEqual([...MASK]);
    const later = run(new PaintEngine([BUTTON, { ...CLOCK, color: BLUE }]), 'none');
    await later.check('home', { mask: [later.screen.getByText('12:00')] });
    await later.check('home', { maskRegions: [CLOCK.rect] });
    const e = await failure(later.check('home', { mask: [later.screen.getByText('없는 글')] }));
    vexpect(e.message).toContain('찾지 못한 mask');
  });

  it('요소 위에 떠 있는 도구 막대는 덮어야 빠진다: 덮으면 막대가 바뀌어도 통과하고 요소의 변화는 잡는다(iOS 27 Safari)', async () => {
    const view: Box = { ref: '@5', role: 'button', rect: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, color: [255, 255, 255] };
    const back = (color: Rgb): Box => ({ ref: '@6', role: 'text', text: '뒤로', rect: { x: 4, y: 32, width: 6, height: 4 }, color });
    const content = (color: Rgb): Box => ({ ref: '@7', text: '담기', rect: { x: 10, y: 10, width: 10, height: 5 }, color });
    const bar = { maskRegions: [{ x: 0, y: 30, width: WIDTH, height: 10 }] };
    const shown = (toolbar: Rgb, body: Rgb = BLUE) => run(new PaintEngine([view, content(body), back(toolbar)]), 'none');
    await failure(run(new PaintEngine([view, content(BLUE), back([200, 200, 203])]), 'missing').checkButton('page', bar));
    await shown([40, 40, 40]).checkButton('page', bar);
    vexpect((await failure(shown([40, 40, 40], GREEN).checkButton('page', bar))).message).toContain('50픽셀');
    vexpect((await failure(shown([40, 40, 40]).checkButton('page'))).message).toContain('기준과 다름');
  });

  it('비밀번호 칸과 비밀값이 보이는 요소는 시키지 않아도 덮는다', async () => {
    const password: Box = { ref: '@3', role: 'textbox', secure: true, rect: { x: 5, y: 20, width: 20, height: 8 }, color: RED };
    const id: Box = { ref: '@4', role: 'textbox', value: 'qa-user-1', rect: { x: 30, y: 20, width: 20, height: 8 }, color: RED };
    await failure(run(new PaintEngine([password, id]), 'missing', (n) => n.value === 'qa-user-1').check('login'));
    const png = fs.readFileSync(baseline('login'));
    vexpect(pixel(png, 6, 21)).toEqual([...MASK]);
    vexpect(pixel(png, 31, 21)).toEqual([...MASK]);
    vexpect(pixel(png, 1, 1)).toEqual([255, 255, 255]);
  });

  it('그림이 요소 단위보다 촘촘하면(레티나) 배율에 맞춰 덮는다', async () => {
    const engine = new PaintEngine([BUTTON, CLOCK], 2);
    const r = run(engine, 'missing');
    await failure(r.check('home', { mask: [r.screen.getByText('12:00')] }));
    const png = fs.readFileSync(baseline('home', `${WIDTH * 2}x${HEIGHT * 2}`));
    vexpect(pixel(png, 80, 10)).toEqual([...MASK]);
    vexpect(pixel(png, 99, 21)).toEqual([...MASK]);
    vexpect(pixel(png, 100, 10)).toEqual([255, 255, 255]);
  });

  it('찍는 사이 덮을 요소가 움직이면 그 그림을 버리고 다시 찍는다(덮이지 않은 채 남지 않게)', async () => {
    const at = (x: number): Box => ({ ref: '@3', role: 'textbox', secure: true, rect: { x, y: 20, width: 10, height: 8 }, color: RED });
    const engine = new PaintEngine([at(5)]);
    engine.onObserve = (n) => { if (n === 2) engine.boxes = [at(30)]; };
    await failure(run(engine, 'missing').check('login', { timeoutMs: 3_000 }));
    const png = fs.readFileSync(baseline('login'));
    vexpect(pixel(png, 31, 21)).toEqual([...MASK]);
    vexpect(pixel(png, 6, 21)).toEqual([255, 255, 255]);
  });
});

describe('휴대폰', () => {
  const BAR = { x: 0, y: 0, width: WIDTH, height: 4 }, HANDLE = { x: 0, y: 37, width: WIDTH, height: 3 };
  const time = (color: Rgb): Box => ({ ref: '@8', text: '9:41', rect: { x: 2, y: 1, width: 8, height: 2 }, color });
  const phone = (boxes: Box[], over: Partial<SystemUi> = {}, scale = 1) => {
    const e = new PaintEngine(boxes, scale);
    e.system = { platform: 'android', screen: { width: WIDTH, height: HEIGHT }, bars: [BAR, HANDLE], keyboardShown: false, ...over };
    return e;
  };
  const file = (platform = 'android', size = `${WIDTH}x${HEIGHT}`) => path.join(dir, 'a.sinclair.ts-screenshots', `home.${platform}-${size}.png`);

  it(`시계가 바뀌어도 20번 이어서 통과하고, 버튼 색 하나를 바꾸면 20번 모두 실패한다`, async () => {
    await failure(run(phone([time(RED), BUTTON]), 'missing').check('home'));
    vexpect(pixel(fs.readFileSync(file()), 3, 1)).toEqual([...MASK]);
    vexpect(pixel(fs.readFileSync(file()), 30, 38)).toEqual([...MASK]);
    for (let i = 0; i < 20; i++) {
      const minute = time([i * 10, 90, 200 - i]);
      await run(phone([minute, BUTTON]), 'none').check('home');
      vexpect((await failure(run(phone([minute, { ...BUTTON, color: GREEN }]), 'none').check('home', { timeoutMs: 0 }))).message).toContain('200픽셀');
    }
  });

  it('기준은 엔진 이름이 아니라 플랫폼과 해상도로 나눈다', async () => {
    await failure(run(phone([BUTTON], { platform: 'ios' }), 'missing').check('home'));
    await failure(run(phone([BUTTON], {}, 2), 'missing').check('home'));
    vexpect([file('ios'), file('android', `${WIDTH * 2}x${HEIGHT * 2}`)].map((f) => fs.existsSync(f))).toEqual([true, true]);
    const e = await failure(run(phone([BUTTON]), 'none').check('home'));
    vexpect(e.message).toContain(`home.ios-${WIDTH}x${HEIGHT}.png`);
  });

  it('키보드가 떠 있으면 찍지 않고, 내려가면 통과한다', async () => {
    const up = phone([BUTTON], { keyboardShown: true });
    vexpect((await failure(run(up, 'missing').check('home'))).message).toContain('키보드를 내린 뒤');
    vexpect(fs.existsSync(file())).toBe(false);
    await failure(run(phone([BUTTON]), 'missing').check('home'));
    const later = phone([BUTTON], { keyboardShown: true });
    later.onObserve = (n) => { if (n === 3) later.system = { ...later.system!, keyboardShown: false }; };
    await run(later, 'none').check('home', { timeoutMs: 3_000 });
  });

  it('대화상자가 떠 트리 루트가 화면보다 작아도 요소의 자리를 화면 크기로 잰다', async () => {
    const e = phone([BUTTON]);
    e.windowRect = { x: 5, y: 5, width: 30, height: 20 };
    await failure(run(e, 'missing').checkButton('home'));
    const png = decodePng(fs.readFileSync(file()))!;
    vexpect(png).toMatchObject({ width: 20, height: 10 });
    vexpect([...png.data.subarray(0, 3)]).toEqual([...BLUE]);
  });

  it('그림과 화면의 방향이 다르거나 온통 까만 그림은 기준으로 삼지 않는다', async () => {
    vexpect((await failure(run(phone([BUTTON], { screen: { width: HEIGHT, height: WIDTH } }), 'missing').check('home'))).message).toContain('방향이 다름');
    const black: Box = { ref: '@9', rect: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, color: [0, 0, 0] };
    vexpect((await failure(run(phone([black]), 'missing').check('home'))).message).toContain('보안 화면');
    vexpect(fs.existsSync(path.dirname(file()))).toBe(false);
  });
});

describe('runTests 안에서', () => {
  // 테스트 파일은 러너와 같은 모듈 인스턴스를 써야 해 패키지 안의 임시 폴더에 둔다
  let tests: string;
  beforeEach(() => {
    tests = fs.mkdtempSync(path.join(import.meta.dirname, 'fixtures', 'tmp-shot-'));
    fs.writeFileSync(path.join(tests, 'shot.sinclair.ts'), `import { test } from '../../../src/index.ts';
test('화면', async ({ screen, expect, secret }) => {
  secret('USER');
  await expect(screen).toHaveScreenshot('home', { timeoutMs: 300 });
  await expect(screen.getByRole('button', { name: undefined })).toHaveScreenshot('save', { timeoutMs: 300 });
});
`);
  });
  afterEach(() => fs.rmSync(tests, { recursive: true, force: true }));
  const go = (engine: Engine, screenshots?: ScreenshotWrite, retries = 0) => runTests([path.join(tests, 'shot.sinclair.ts')], { engine, artifactsDir: dir, retries, secrets: { get: () => 'qa-user-1' }, ...(screenshots ? { screenshots } : {}) });
  const files = () => { try { return fs.readdirSync(path.join(tests, 'shot.sinclair.ts-screenshots')).sort(); } catch { return []; } };

  it('기본은 쓰지 않고, missing 은 재시도에도 실패하며, 확인한 뒤에는 통과한다', async () => {
    const boxes = [BUTTON, { ...CLOCK, value: 'qa-user-1' }];
    vexpect((await go(new PaintEngine(boxes))).tests[0]).toMatchObject({ result: 'failed', errorCode: 'assertion' });
    vexpect(files()).toEqual([]);
    vexpect((await go(new PaintEngine(boxes), 'missing', 2)).tests[0]).toMatchObject({ result: 'failed', attempts: 3 });
    vexpect(files()).toEqual([`home.fake-${WIDTH}x${HEIGHT}.png`]);
    // secret() 으로 받은 값이 보이는 요소는 덮인다
    vexpect(pixel(fs.readFileSync(path.join(tests, 'shot.sinclair.ts-screenshots', files()[0]!)), 41, 6)).toEqual([...MASK]);
    await go(new PaintEngine(boxes), 'missing');
    const passed = (await go(new PaintEngine(boxes))).tests[0]!;
    vexpect(passed).toMatchObject({ result: 'passed', artifacts: [] });
    vexpect(passed.steps.map((s) => [s.kind, s.instruction])).toEqual([['assert', 'expect screen toHaveScreenshot("home")'], ['assert', vexpect.stringMatching(/^expect .*toHaveScreenshot\("save"\)$/)]]);
  });

  it('다르면 그림 셋을 screenshot 아티팩트로 신고한다', async () => {
    await go(new PaintEngine([BUTTON]), 'all');
    const t = (await go(new PaintEngine([{ ...BUTTON, color: GREEN }]))).tests[0]!;
    const shots = t.artifacts.filter((a) => a.key.includes('.shot1-'));
    vexpect(shots.map((a) => [a.kind, a.key.replace(/^.*\./, '').length > 0 && a.key.split('.')[1]])).toEqual([['screenshot', 'shot1-actual'], ['screenshot', 'shot1-expected'], ['screenshot', 'shot1-diff']]);
    for (const a of shots) vexpect(decodePng(fs.readFileSync(path.join(dir, a.key)))).toMatchObject({ width: WIDTH, height: HEIGHT });
  });
});
