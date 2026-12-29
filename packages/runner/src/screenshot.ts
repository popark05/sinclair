// 스크린샷 비교(spec 0006): 승인한 기준 그림과 지금 화면을 픽셀로 견준다. 설계는 e2e 의 방식(같은 화면이 두 번 나올 때까지 기다림, 처음 만든 기준은 실패)을 따르고 코드는 새로 썼다.
import { decodePng, encodePng, type Bitmap } from '@sinclair/agent';
import { EngineError, type Engine, type SemanticNode } from '@sinclair/protocol';
import pixelmatch from 'pixelmatch';
import { AssertionError } from './assertion-error.ts';
import { nodesInTree, type Locator } from './screen.ts';
import { SCREENSHOT_NAME, type ScreenshotStore } from './screenshot-store.ts';
import { summarize } from './summary.ts';

export interface Region { x: number; y: number; width: number; height: number }

export interface ScreenshotOptions {
  /** 픽셀 하나의 색이 얼마나 달라도 같다고 볼지 0~1(기본 0.05) */
  threshold?: number;
  /** 달라도 되는 픽셀 수(기본 0). maxDiffPixelRatio 도 주면 더 엄격한 쪽 */
  maxDiffPixels?: number;
  /** 달라도 되는 픽셀 비율 0~1 */
  maxDiffPixelRatio?: number;
  /** 덮고 견줄 요소들(시각·광고처럼 매번 바뀌는 곳). 맞는 것을 모두 덮고, 화면에 없으면 덮지 않는다 */
  mask?: readonly Locator[];
  /** 덮고 견줄 영역들. 단위는 요소의 rect 와 같다(웹은 뷰포트 CSS px, 휴대폰은 기기 픽셀). 요소를 견줘도 화면 기준이다 */
  maskRegions?: readonly Region[];
  /** 기다리는 상한 ms(기본 15초) */
  timeoutMs?: number;
}

export type ShotRole = 'expected' | 'actual' | 'diff' | 'previous';

/** 러너가 주는 것: 어느 테스트의 무엇을 어디에 */
export interface ScreenshotContext {
  engine: Engine;
  testFile: string;
  store: ScreenshotStore;
  /** 실패 그림을 아티팩트로 남긴다. shot 은 판정 하나에 번호 하나 */
  artifact(shot: number, role: ShotRole, png: Uint8Array): Promise<void>;
  /** 이 시도의 판정 번호(1부터) */
  nextShot(): number;
  /** 이 노드의 글자에 비밀값이 있는가 — 비밀번호 칸이 아닌 곳에 입력한 비밀값도 덮는다 */
  holdsSecret(node: SemanticNode): boolean;
}

export const SCREENSHOT_TIMEOUT_MS = 15_000;
const POLL_MS = 100;
/** 0.2(흔한 기본값)와 0.1 은 옅은 바탕색 변화를 놓친다: 실기 iPhone 의 버튼 #e9e9ea → #f5d0d0 는 0.095 에서야 다르다. 되풀이해 찍은 페이지 그림은 픽셀까지 같아 이만큼 낮춰도 된다 */
const THRESHOLD = 0.05;
/** 덮는 색: 화면에 드문 자홍 — 덮은 자리임을 사람이 바로 알게 */
const MASK_COLOR = [255, 0, 255] as const;

/** RGBA 그림(비교용). 알파는 버린다 — 화면은 불투명하다 */
interface Picture { width: number; height: number; data: Uint8Array }

function toPicture(b: Bitmap): Picture {
  const data = new Uint8Array(b.width * b.height * 4);
  const gray = b.channels < 3;
  for (let i = 0, from = 0; i < data.length; i += 4, from += b.channels) {
    data[i] = b.data[from]!;
    data[i + 1] = b.data[gray ? from : from + 1]!;
    data[i + 2] = b.data[gray ? from : from + 2]!;
    data[i + 3] = 255;
  }
  return { width: b.width, height: b.height, data };
}

function toPng(p: Picture): Uint8Array {
  const rgb = new Uint8Array(p.width * p.height * 3);
  for (let i = 0, to = 0; i < p.data.length; i += 4, to += 3) { rgb[to] = p.data[i]!; rgb[to + 1] = p.data[i + 1]!; rgb[to + 2] = p.data[i + 2]!; }
  return encodePng(rgb, p.width, p.height);
}

/** 요소 단위(CSS px·포인트)의 자리 → 그림 픽셀. 경계 픽셀이 새지 않게 바깥으로 올림하고 그림 안으로 자른다 */
function toPixels(r: Region, scale: number, p: Picture): { left: number; top: number; right: number; bottom: number } {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    left: clamp(Math.floor(r.x * scale), p.width), top: clamp(Math.floor(r.y * scale), p.height),
    right: clamp(Math.ceil((r.x + r.width) * scale), p.width), bottom: clamp(Math.ceil((r.y + r.height) * scale), p.height),
  };
}

function cover(p: Picture, r: Region, scale: number): void {
  const { left, top, right, bottom } = toPixels(r, scale, p);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) p.data.set(MASK_COLOR, (y * p.width + x) * 4);
}

function crop(p: Picture, r: Region, scale: number): Picture {
  const { left, top, right, bottom } = toPixels(r, scale, p);
  const width = right - left, height = bottom - top;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(p.data.subarray(((top + y) * p.width + left) * 4, ((top + y) * p.width + right) * 4), y * width * 4);
  return { width, height, data };
}

interface Difference { same: boolean; pixels: number; total: number; sizes?: string; diff?: Picture }

function compare(a: Picture, b: Picture, o: ScreenshotOptions): Difference {
  const total = b.width * b.height;
  if (a.width !== b.width || a.height !== b.height) return { same: false, pixels: total, total, sizes: `${a.width}x${a.height} → ${b.width}x${b.height}` };
  const diff: Picture = { width: b.width, height: b.height, data: new Uint8Array(b.data.length) };
  const pixels = pixelmatch(a.data, b.data, diff.data, b.width, b.height, { threshold: o.threshold ?? THRESHOLD });
  const allowed = Math.min(o.maxDiffPixels ?? Infinity, o.maxDiffPixelRatio === undefined ? Infinity : o.maxDiffPixelRatio * total);
  return { same: pixels <= (allowed === Infinity ? 0 : allowed), pixels, total, diff };
}

const flatten = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(flatten)];
const boxKey = (r: Region | undefined): string => (r ? `${r.x},${r.y},${r.width},${r.height}` : '-');

/** 트리에서 찾은 자리들: 견줄 요소 하나와 덮을 곳 */
interface Places { target?: Region; missing?: string; covers: Region[] }

function placesIn(root: SemanticNode, screen: Region, ctx: ScreenshotContext, locator: Locator | undefined, o: ScreenshotOptions): Places {
  const covers: Region[] = [];
  for (const m of o.mask ?? []) for (const n of nodesInTree(root, m)) if (n.rect) covers.push(n.rect);
  for (const n of flatten(root)) {
    if (n === root) continue; // 루트의 이름은 문서 제목이다 — 비밀값이 있어도 화면 전체를 덮지 않는다
    const secure = n.states?.secure === true;
    if (!secure && !ctx.holdsSecret(n)) continue;
    // 자리를 모르면 덮을 수 없다. 그림에 남기느니 멈춘다
    if (!n.rect) throw new EngineError('secure-read', `${secure ? '비밀번호 칸' : '비밀값이 있는 요소'}의 자리를 알 수 없어 화면을 찍지 않음(${n.role})`, { ref: n.ref });
    covers.push(n.rect);
  }
  if (!locator) return { covers };
  const nodes = nodesInTree(root, locator);
  if (nodes.length > 1) throw new EngineError('ambiguous', `${locator.describe()} 에 맞는 노드가 ${nodes.length}개: ${summarize(nodes)}. nth/first/testId/exact 로 좁히세요`, { candidates: nodes.length });
  const rect = nodes[0]?.rect;
  if (!nodes[0]) return { covers, missing: '화면에 없음' };
  if (!rect || rect.width <= 0 || rect.height <= 0) return { covers, missing: '화면에 자리가 없음' };
  const inside = rect.x >= screen.x && rect.y >= screen.y && rect.x + rect.width <= screen.x + screen.width && rect.y + rect.height <= screen.y + screen.height;
  return inside ? { covers, target: rect } : { covers, missing: '일부가 화면 밖에 있음 — 먼저 scrollIntoView 로 보이게 한다' };
}

type Capture = { ok: true; picture: Picture; platform: string; screen: { width: number; height: number } } | { ok: false; why: string };

/** 덮은 곳 말고는 모두 까만가: Android 는 보안 화면(FLAG_SECURE)을 까맣게 찍는다. 그런 그림은 앱이 어떻게 바뀌어도 같다 */
function allBlack(p: Picture): boolean {
  let seen = false;
  for (let i = 0; i < p.data.length; i += 4) {
    const r = p.data[i]!, g = p.data[i + 1]!, b = p.data[i + 2]!;
    if (r === MASK_COLOR[0] && g === MASK_COLOR[1] && b === MASK_COLOR[2]) continue;
    if (r || g || b) return false;
    seen = true;
  }
  return seen;
}

/** 화면 한 장: 멈춘 그림을 찍고, 덮을 곳을 칠하고, 요소면 잘라 낸다 */
async function capture(ctx: ScreenshotContext, locator: Locator | undefined, o: ScreenshotOptions): Promise<Capture> {
  const seen = await ctx.engine.observe({ pixels: true, still: true, system: true });
  const bitmap = seen.pixels ? decodePng(seen.pixels) : undefined;
  if (!bitmap) throw new EngineError('device-error', '화면 그림을 읽지 못함(8비트 PNG 만 견줄 수 있다) — 견주지 않은 것을 통과로 넘기지 않는다');
  const { system } = seen;
  // 휴대폰은 창(대화상자)이 뜨면 트리 루트가 화면보다 작다: 기기가 알려 준 화면 크기로 잰다
  const area: Region | undefined = system ? { x: 0, y: 0, ...system.screen } : seen.root.rect;
  if (!area?.width) throw new EngineError('device-error', '화면 크기를 몰라 그림에서 요소의 자리를 찾을 수 없음');
  const scale = bitmap.width / area.width;
  if (system && Math.abs(bitmap.height - area.height * scale) > 2) return { ok: false, why: `그림(${bitmap.width}x${bitmap.height})과 화면(${area.width}x${area.height})의 방향이 다름 — 화면이 도는 중이거나 눕힌 화면을 지원하지 않는 기기` };
  // 키보드는 추천 단어·대소문자 상태가 매번 다르고, 추천 단어에 입력한 글자가 보인다
  if (system?.keyboardShown) return { ok: false, why: '화면 키보드가 떠 있음 — 키보드를 내린 뒤 견준다' };
  const places = placesIn(seen.root, area, ctx, locator, o);
  if (seen.atomic !== true) {
    // 트리와 그림이 같은 순간이 아니다: 그림 앞뒤의 자리가 같을 때만 믿는다(옮겨 간 비밀번호 칸이 덮이지 않은 채 남지 않게)
    const after = placesIn((await ctx.engine.observe()).root, area, ctx, locator, o);
    const key = (p: Places) => [boxKey(p.target), ...p.covers.map(boxKey)].join('|');
    if (key(places) !== key(after)) return { ok: false, why: '찍는 사이 요소가 움직임' };
  }
  if (locator && !places.target) return { ok: false, why: `${locator.describe()} 가 ${places.missing}` };
  const full = toPicture(bitmap);
  for (const r of [...(system?.bars ?? []), ...places.covers, ...(o.maskRegions ?? [])]) cover(full, r, scale);
  if (system && allBlack(full)) return { ok: false, why: '화면 그림이 온통 까맣다 — 캡처를 막은 보안 화면이거나 화면이 꺼져 있다' };
  return { ok: true, picture: places.target ? crop(full, places.target, scale) : full, platform: system?.platform ?? ctx.engine.name, screen: { width: bitmap.width, height: bitmap.height } };
}

function checkOptions(name: string, o: ScreenshotOptions): void {
  if (typeof name !== 'string' || !SCREENSHOT_NAME.test(name)) throw new RangeError(`toHaveScreenshot 의 이름은 영문·숫자·_·- 80자 이내여야 함(확장자 없이): ${JSON.stringify(name)}`);
  const known = ['threshold', 'maxDiffPixels', 'maxDiffPixelRatio', 'mask', 'maskRegions', 'timeoutMs'];
  const unknown = Object.keys(o).filter((k) => !known.includes(k));
  if (unknown.length) throw new RangeError(`toHaveScreenshot 이 모르는 옵션: ${unknown.join(', ')}`); // 테스트 파일은 타입 검사 없이 돈다
  for (const k of ['threshold', 'maxDiffPixelRatio'] as const) if (o[k] !== undefined && !(o[k] >= 0 && o[k] <= 1)) throw new RangeError(`${k} 는 0~1 이어야 함: ${o[k]}`);
  if (o.maxDiffPixels !== undefined && !(Number.isInteger(o.maxDiffPixels) && o.maxDiffPixels >= 0)) throw new RangeError(`maxDiffPixels 는 0 이상의 정수여야 함: ${o.maxDiffPixels}`);
  if (o.timeoutMs !== undefined && !(o.timeoutMs >= 0)) throw new RangeError(`timeoutMs 는 0 이상이어야 함: ${o.timeoutMs}`);
  for (const r of o.maskRegions ?? []) if (![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width < 0 || r.height < 0) throw new RangeError(`maskRegions 의 영역이 잘못됨: ${JSON.stringify(r)}`);
}

/** 기준 그림과 같으면 돌아오고, 아니면 AssertionError. 화면을 바꾸지 않는다 */
export async function matchScreenshot(ctx: ScreenshotContext, locator: Locator | undefined, name: string, o: ScreenshotOptions = {}): Promise<void> {
  checkOptions(name, o);
  const { store, engine } = ctx;
  const what = `${locator ? locator.describe() : '화면'} 의 스크린샷 ${JSON.stringify(name)}`;
  const shot = ctx.nextShot();
  const keep = (role: ShotRole, p: Picture | undefined) => (p ? ctx.artifact(shot, role, toPng(p)) : undefined);
  const fail = (actual: unknown, message: string): never => { throw new AssertionError('toHaveScreenshot', name, actual, `${what}: ${message}`); };

  const started = Date.now(), deadline = started + (o.timeoutMs ?? SCREENSHOT_TIMEOUT_MS);
  let baseline: { file: string; picture: Picture | undefined } | undefined;
  let previous: Picture | undefined, last: Picture | undefined;
  let difference: Difference | undefined, unsettled: Difference | undefined, why = '';
  for (;;) {
    const c = await capture(ctx, locator, o);
    if (!c.ok) { why = c.why; previous = undefined; } else {
      why = '';
      const file = store.file({ testFile: ctx.testFile, name, platform: c.platform, ...c.screen });
      if (baseline?.file !== file) {
        const bytes = await store.read(file);
        const bitmap = bytes && decodePng(bytes);
        if (bytes && !bitmap && store.write !== 'all') fail('읽을 수 없는 기준 그림', `기준 그림을 읽지 못함(손상됐거나 8비트 PNG 가 아님): ${file}`);
        baseline = { file, picture: bitmap ? toPicture(bitmap) : undefined };
        previous = undefined;
      }
      last = c.picture;
      if (baseline.picture) {
        difference = compare(baseline.picture, last, o);
        // 이번 run 에서 처음 만든 그림이면 같아도 통과가 아니다. all 은 사람이 바꾸라고 한 것이라 통과
        if (difference.same && store.isNew(file) && store.write !== 'all') {
          await keep('actual', last);
          fail('확인 전 기준 그림', `이번 실행에서 만든 기준 그림이라 아직 확인되지 않음 — 그림을 보고 커밋한 뒤 다시 돌린다: ${file}`);
        }
        if (difference.same) return;
      }
      if (!baseline.picture || (store.write === 'all' && !store.isNew(file))) {
        // 기준을 새로 쓸 때는 두 번 이어서 같은 화면일 때만(움직이는 중의 그림을 기준으로 삼지 않는다)
        unsettled = previous && compare(previous, last, o);
        if (unsettled?.same) return settled(file, last);
        previous = last;
      }
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  const waited = `${Date.now() - started}ms 안에`;
  if (why) fail(why, `${waited} 찍지 못함 — ${why}`);
  await keep('actual', last);
  if (unsettled && !unsettled.same) {
    await keep('diff', unsettled.diff);
    fail('멈추지 않는 화면', `${waited} 화면이 멈추지 않아 기준 그림을 만들 수 없음(이어 찍은 두 장이 ${unsettled.sizes ?? `${unsettled.pixels}픽셀`} 다름). 움직이는 곳을 mask 로 덮는다`);
  }
  if (!baseline?.picture) fail('기준 그림 없음', `${waited} 같은 화면을 두 번 찍지 못해 기준 그림을 만들지 못함`);
  await keep('expected', baseline!.picture);
  await keep('diff', difference!.diff);
  const d = difference!;
  const hint = store.isNew(baseline!.file) ? '이번 실행의 다른 판정이 이미 이 이름으로 썼다 — 화면마다 다른 이름을 준다' : '의도한 변경이면 --update-screenshots all 로 다시 만든다';
  const unmatched = (o.mask ?? []).length ? await unmatchedMasks(ctx, o) : '';
  return fail(d.sizes ? `크기 ${d.sizes}` : `${d.pixels}픽셀 다름`,
    `${d.sizes ? `크기가 다름(${d.sizes})` : `${d.pixels}픽셀(${((d.pixels / d.total) * 100).toFixed(2)}%)이 기준과 다름`}. ${hint}: ${baseline!.file}${unmatched}`);

  /** 멈춘 화면을 얻었다: 쓰는 모드면 기준으로 저장하고, 새로 만든 것이면 사람이 보도록 실패로 끝낸다 */
  async function settled(file: string, picture: Picture): Promise<void> {
    if (store.write === 'all') { await store.save(file, toPng(picture)); return; }
    await keep('actual', picture);
    if (store.write === 'missing') {
      await store.save(file, toPng(picture));
      fail('새 기준 그림', `기준 그림이 없어 새로 만들었음 — 그림을 보고 커밋한 뒤 다시 돌린다: ${file}`);
    }
    const others = await store.others({ testFile: ctx.testFile, name, platform: engine.name, width: 0, height: 0 });
    fail('기준 그림 없음', `기준 그림이 없음: ${file}${others.length ? `. 플랫폼이나 화면 크기가 다른 것만 있음: ${others.join(', ')}` : ''}. 로컬에서 --update-screenshots missing 으로 만들어 커밋한다`);
  }
}

/** 실패를 볼 때 도움말: 아무것도 덮지 못한 mask(오타이거나 아직 없는 요소) */
async function unmatchedMasks(ctx: ScreenshotContext, o: ScreenshotOptions): Promise<string> {
  try {
    const root = (await ctx.engine.observe()).root;
    const none = (o.mask ?? []).filter((m) => nodesInTree(root, m).length === 0).map((m) => m.describe());
    return none.length ? `. 화면에서 찾지 못한 mask: ${none.join(', ')}` : '';
  } catch { return ''; }
}
