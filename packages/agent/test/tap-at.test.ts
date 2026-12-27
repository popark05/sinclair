// 좌표 탭(screen-vision 08): 누르는 곳, 거부하는 때, 녹화를 끊는 자리. 엔진에 실제로 간 동작(performed)으로 본다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import type { Observation, ObserveOptions, SemanticNode } from '@sinclair/protocol';
import { encodePng, runAct, runExplore, scriptedExecutor, SecretBox, visionFromEnv, type ActOptions, type ToolCall } from '../src/index.ts';

const APP = 'com.example.map';
const W = 200, H = 400, SCALE = 2; // 트리는 포인트, 그림은 두 배 픽셀(iOS·웹). 아래 좌표는 400×800 자리로 적고 반으로 줄인다
/** 흰 바탕에 가는 × 하나(centre, 포인트) */
const shot = (cx2: number, cy2: number, extra?: (x: number, y: number) => boolean): Uint8Array => {
  const cx = cx2 / 2, cy = cy2 / 2;
  const rgb = new Uint8Array(W * SCALE * H * SCALE * 3).fill(255);
  const dot = (x: number, y: number): void => { const i = (Math.round(y) * W * SCALE + Math.round(x)) * 3; if (i >= 0 && i < rgb.length) rgb.fill(40, i, i + 3); };
  for (let d = -16; d <= 16; d++) for (let t = -1; t <= 1; t++) { dot(cx * SCALE + d + t, cy * SCALE + d); dot(cx * SCALE + d + t, cy * SCALE - d); }
  if (extra) for (let y = 0; y < H * SCALE; y++) for (let x = 0; x < W * SCALE; x++) if (extra(x, y)) dot(x, y);
  for (let x = 0; x < 200; x++) dot(x, 3); // 빈 그림으로 보이지 않게
  return encodePng(rgb, W * SCALE, H * SCALE);
};
/** 포인트 → 보낸 그림의 픽셀 */
const at = (x: number, y: number, what = '×'): ToolCall => ({ name: 'tap_at', input: { x, y, what } });
const screen = (...children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: W, height: H }, children });
const row = (ref: string, name: string, y: number): SemanticNode => ({ ref, role: 'button', name, rect: { x: 0, y: y / 2, width: W, height: 30 } });
const CANVAS = screen({ ref: '@t', role: 'heading', name: '지도', rect: { x: 0, y: 0, width: W, height: 20 } });
const ROWS = screen(row('@a', '충전 완료', 100), row('@b', '예약 변경', 160), row('@c', '새 버전', 220));
const look: ToolCall = { name: 'look', input: {} };
const done: ToolCall = { name: 'done', input: { summary: '됨' } };

interface Frame { root: SemanticNode; png: Uint8Array; app?: string }
/** 그림을 찍을 때마다 frames 를 차례로(마지막은 계속). 트리만 읽을 때는 지금 frame 의 트리 */
function engineOf(...frames: Frame[]) {
  const engine = new FakeEngine({ root: frames[0]!.root });
  let shots = 0;
  engine.observe = async (o?: ObserveOptions): Promise<Observation> => {
    const f = frames[Math.min(o?.pixels ? shots++ : Math.max(0, shots - 1), frames.length - 1)]!;
    return { root: structuredClone(f.root), ...(o?.pixels ? { pixels: f.png, atomic: true, foreground: { app: f.app ?? APP, keyboardShown: false } } : {}) };
  };
  return engine;
}
async function act(engine: FakeEngine, script: ToolCall[], opts: Partial<ActOptions> = {}) {
  const executor = scriptedExecutor(script);
  const r = await runAct(engine, '목표', { executor, vision: { apps: [APP], act: true, tapAt: true }, ...opts });
  return { r, requests: executor.requests, tools: executor.requests[0]!.tools.map((t) => t.name), sent: executor.requests.map((q) => q.pixels !== undefined) };
}
const pin = shot(300, 400);

describe('tap_at 이 누르는 곳', () => {
  it('트리에 없는 대상: 그림의 픽셀을 기기 좌표로 바꿔 한 번 누르고, 다음 턴에 새 그림이 온다', async () => {
    const engine = engineOf({ root: CANVAS, png: pin });
    const { r, sent } = await act(engine, [at(300, 400, '시청 핀'), done]);
    expect(engine.performed).toEqual([{ ref: '@150,200', action: 'tap' }]);
    expect(sent).toEqual([true, true]);
    expect(r.pictures![1]!.why).toContain('tap-at');
    expect(r.history[0]!.change).toMatch(/그림으로 확인/);
  });

  it('줄 끝의 그려진 아이콘: 줄 가운데가 아니라 고른 점을 누르고, 줄이 옮겨 갔으면 따라간다', async () => {
    const seen = { root: ROWS, png: shot(380, 190) };
    const still = engineOf(seen);
    await act(still, [look, at(380, 190), done]);
    expect(still.performed).toEqual([{ ref: '@190,95', action: 'tap' }]);
    const moved = engineOf(seen, { root: screen(row('@a', '충전 완료', 100), row('@n', '새 알림', 160), row('@b', '예약 변경', 220), row('@c', '새 버전', 280)), png: shot(380, 250) });
    await act(moved, [look, at(380, 190), done]);
    expect(moved.performed).toEqual([{ ref: '@190,125', action: 'tap' }]);
  });

  it('탐색에서도 쓰고, 재현 단계에 무엇을 눌렀는지 남는다', async () => {
    const engine = engineOf({ root: CANVAS, png: pin });
    const executor = scriptedExecutor([at(300, 400, '시청 핀'), { name: 'end_exploration', input: { assessment: '끝' } }]);
    const r = await runExplore(engine, '목표', { executor, budget: { maxTurns: 5, timeoutMs: 5000 }, vision: { apps: [APP], explore: true, tapAt: true } });
    expect(engine.performed).toHaveLength(1);
    expect(r.actions).toEqual(['tap_at "시청 핀"']);
  });
});

describe('tap_at 을 거부하는 때: 엔진에 아무것도 가지 않고, 다음 턴에 그림이 온다', () => {
  const refused = async (engine: FakeEngine, script: ToolCall[], detail: RegExp) => {
    const { r, sent } = await act(engine, [...script, done]);
    expect(engine.performed).toEqual([]);
    const turn = r.history[script.length - 1]!;
    expect(turn).toMatchObject({ result: 'rejected', detail: expect.stringMatching(detail) });
    return { sent, guard: turn.guard };
  };
  it('그림이 없던 턴', async () => {
    expect((await refused(engineOf({ root: ROWS, png: shot(380, 190) }), [at(380, 190)], /그림이 오지 않았다/)).sent).toEqual([false, true]);
  });
  it('그림 밖의 좌표', async () => { await refused(engineOf({ root: CANVAS, png: pin }), [at(500, 400)], /그림 밖/); });
  it('점 주변이 바뀜: 가는 아이콘이 사라지거나 옮겨 가거나, 무언가 덮음', async () => {
    for (const later of [shot(100, 700), shot(310, 400), shot(300, 400, (x, y) => x > 200 && y > 300 && y < 500)]) {
      expect((await refused(engineOf({ root: CANVAS, png: pin }, { root: CANVAS, png: later }), [at(300, 400)], /바뀌었거나/)).guard).toBe('covered');
    }
  });
  it('점에서 먼 곳만 바뀐 것은 거부하지 않는다', async () => {
    const engine = engineOf({ root: CANVAS, png: pin }, { root: CANVAS, png: shot(300, 400, (x, y) => y < 40 && x < 100) });
    await act(engine, [at(300, 400), done]);
    expect(engine.performed).toHaveLength(1);
  });
  it('끼어든 창·다른 앱·풀 수 없는 그림', async () => {
    const popup = screen(...CANVAS.children!, { ref: '@d', role: 'dialog', name: '권한', testId: 'com.android.permissioncontroller:id/grant_dialog', rect: { x: 0, y: 300, width: W, height: 100 }, children: [{ ref: '@ok', role: 'button', name: '허용', testId: 'com.android.permissioncontroller:id/permission_allow_button', rect: { x: 0, y: 350, width: W, height: 30 } }] });
    await refused(engineOf({ root: CANVAS, png: pin }, { root: popup, png: pin }, { root: CANVAS, png: pin }), [at(300, 400)], /실행하지 않았다/);
    await refused(engineOf({ root: CANVAS, png: pin }, { root: CANVAS, png: pin, app: 'com.other' }, { root: CANVAS, png: pin }), [at(300, 400)], /허용하지 않은 앱/);
    await refused(engineOf({ root: CANVAS, png: pin }, { root: CANVAS, png: new Uint8Array(40) }, { root: CANVAS, png: pin }), [at(300, 400)], /실행하지 않았다/);
  });
  it('툴이 없는 때: 기본값, 비밀값이 있는 테스트, 좌표 탭을 못 하는 엔진. look 도 함께 없다', async () => {
    const frame = { root: CANVAS, png: pin };
    const noPointer = engineOf(frame); Object.defineProperty(noPointer, 'performAt', { value: undefined });
    for (const { tools } of [await act(engineOf(frame), [done], { vision: { apps: [APP], act: true } }), await act(engineOf(frame), [done], { secrets: new SecretBox([['QA_PIN', '482913']]) }), await act(noPointer, [done])]) {
      expect(tools).not.toContain('tap_at'); expect(tools).not.toContain('look');
    }
    expect((await act(engineOf(frame), [done])).tools).toEqual(expect.arrayContaining(['tap_at', 'look']));
  });
});

describe('tap_at 과 녹화', () => {
  it('좌표는 남기지 않고 그 앞에서 끊는다(visual-target). 뒤의 동작이 이유를 바꾸지 않는다', async () => {
    const { r } = await act(engineOf({ root: ROWS, png: shot(380, 190) }), [{ name: 'tap', input: { ref: '@a' } }, look, at(380, 190), done]);
    // 화면을 바꾸지 못한 tap 은 헛동작으로 빠진다: 끊는 자리는 남은 액션 기준
    expect(r.recording!.gap).toEqual({ at: 0, reason: 'visual-target' });
    expect(r.recording!.actions).toEqual([{ tool: 'tap', summary: 'tap_at "×"' }]);
    expect(JSON.stringify(r.recording)).not.toMatch(/380|190/);
  });
  it('노드 가운데를 눌렀으면 보통 탭으로 남아 모델 없이 재생된다', async () => {
    const { r } = await act(engineOf({ root: ROWS, png: shot(200, 190) }), [look, at(203, 192), done]);
    expect(r.recording!.gap).toBeUndefined();
    expect(r.recording!.actions).toEqual([{ tool: 'tap', target: { role: 'button', label: '예약 변경' }, summary: 'tap button "예약 변경"' }]);
  });
  it('같은 자리를 여러 번 눌러도(숫자판 1111) 진척 없음으로 멈추지 않는다', async () => {
    const engine = engineOf({ root: CANVAS, png: pin });
    const { r } = await act(engine, [...Array.from({ length: 5 }, () => at(300, 400)), done]);
    expect(r.ok).toBe(true); expect(engine.performed).toHaveLength(5);
  });
  it('이어받기 안내는 값이 아니라 그림에서 찾을 대상을 말한다', async () => {
    const { requests } = await act(engineOf({ root: CANVAS, png: pin }), [done], { replayedPrefix: { done: ['tap button "지도"'], total: 1, reason: '멈춤', gap: 'visual-target' } });
    expect(requests[0]!.handOff).toMatch(/그림에서 찾아/); expect(requests[0]!.handOff).not.toMatch(/값을/);
  });
});

it('SINCLAIR_AGENT_VISION 의 tap_at: act·explore 와 함께만', () => {
  expect(visionFromEnv({ SINCLAIR_AGENT_VISION: 'act,tap_at', SINCLAIR_AGENT_VISION_APPS: APP })).toEqual({ apps: [APP], act: true, tapAt: true });
  expect(visionFromEnv({ SINCLAIR_AGENT_VISION: 'act', SINCLAIR_AGENT_VISION_APPS: APP })).not.toHaveProperty('tapAt');
  for (const v of ['tap_at', 'judge,tap_at', 'act,tapat']) expect(() => visionFromEnv({ SINCLAIR_AGENT_VISION: v })).toThrow(/tap_at/);
});
