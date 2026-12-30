// 상태 표시줄·내비게이션 막대의 자리(spec 0006): 스크린샷 비교가 시계·배터리를 덮는다. 기기 설정을 바꾸지 않고 dumpsys 로 읽기만 한다.
// 1) `dumpsys window displays` 의 InsetsSource(Android 11+): 보이는지와 자리를 함께 준다. 이름은 버전마다 다르다(ITYPE_STATUS_BAR → statusBars).
// 2) 그 줄이 없으면 `dumpsys window windows` 의 STATUS_BAR·NAVIGATION_BAR 창(옛 버전·바꿔 놓은 제조사). 둘 다 없으면 모른다 — 덮지 않은 시계로 비교하지 않게 undefined.
import type { SystemUi } from '@sinclair/protocol';

type Rect = SystemUi['bars'][number];
export interface SystemBars { screen: SystemUi['screen']; bars: Rect[] }

export const DISPLAYS_COMMAND = 'dumpsys window displays | grep -E "Display: mDisplayId=|cur=[0-9]+x[0-9]+|InsetsSource "';
export const WINDOWS_COMMAND = 'dumpsys window windows | grep -E "Window #|mDisplayId=|ty=|mViewVisibility=|rame=\\[|isVisible="';

const STATUS = new Set(['statusBars', 'ITYPE_STATUS_BAR', 'STATUS_BAR']);
const NAVIGATION = new Set(['navigationBars', 'ITYPE_NAVIGATION_BAR', 'NAVIGATION_BAR']);

const rectOf = (text: string): Rect | undefined => {
  const m = /\b(?:mF|f)rame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(text);
  if (!m) return undefined;
  const [left, top, right, bottom] = m.slice(1).map(Number) as [number, number, number, number];
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/** 막대마다 자리와 보이는지 → 보이는 것만. 상태 표시줄이 하나도 없으면(숨은 것은 있는 것이다) 읽지 못한 것이다 */
function visibleBars(found: ReadonlyArray<{ type: string; visible: boolean; rect: Rect | undefined }>): Rect[] | undefined {
  if (!found.some((f) => STATUS.has(f.type) && (f.rect || !f.visible))) return undefined;
  const bars = new Map<string, Rect>();
  for (const { visible, rect } of found) if (visible && rect && rect.width > 0 && rect.height > 0) bars.set(JSON.stringify(rect), rect);
  return [...bars.values()];
}

/** 기본 디스플레이(0)의 줄만: 접힌 화면·미러링 같은 다른 디스플레이의 막대를 섞지 않는다 */
function defaultDisplay(out: string): string[] {
  const lines = out.split('\n');
  if (!lines.some((l) => /Display: mDisplayId=\d+/.test(l))) return lines;
  let mine = false;
  return lines.filter((l) => { const m = /Display: mDisplayId=(\d+)/.exec(l); if (m) mine = m[1] === '0'; return mine; });
}

export function parseDisplays(out: string): { screen?: SystemUi['screen']; bars?: Rect[] } {
  const lines = defaultDisplay(out);
  const cur = lines.map((l) => /\bcur=(\d+)x(\d+)/.exec(l)).find(Boolean);
  // 같은 막대가 상태와 제공자 양쪽에 되풀이해 찍힌다: 먼저 나온 것(지금 상태)만 쓴다
  const seen = new Set<string>();
  const found = lines.flatMap((l) => {
    const type = /InsetsSource (?:id=(\S+) )?type=(\w+)/.exec(l);
    if (!type || !(STATUS.has(type[2]!) || NAVIGATION.has(type[2]!))) return [];
    const key = `${type[1] ?? ''} ${type[2]!}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ type: type[2]!, visible: /\bvisible=true\b/.test(l), rect: rectOf(l) }];
  });
  const bars = visibleBars(found);
  return { ...(cur ? { screen: { width: Number(cur[1]), height: Number(cur[2]) } } : {}), ...(bars ? { bars } : {}) };
}

export function parseWindows(out: string): Rect[] | undefined {
  const blocks = out.split(/^\s*Window #\d+ /m).slice(1);
  return visibleBars(blocks.flatMap((b) => {
    const type = /\bty=(STATUS_BAR|NAVIGATION_BAR)\b/.exec(b)?.[1];
    if (!type || (/\bmDisplayId=(\d+)/.exec(b)?.[1] ?? '0') !== '0') return [];
    const shown = /\bisVisible=(true|false)/.exec(b)?.[1];
    return [{ type, visible: shown ? shown === 'true' : /\bmViewVisibility=0x0\b/.test(b), rect: rectOf(b) }];
  }));
}

export async function readSystemBars(sh: (command: string) => Promise<string>): Promise<SystemBars | undefined> {
  const { screen, bars } = parseDisplays(await sh(DISPLAYS_COMMAND));
  if (!screen) return undefined;
  const found = bars ?? parseWindows(await sh(WINDOWS_COMMAND));
  return found && { screen, bars: found };
}
