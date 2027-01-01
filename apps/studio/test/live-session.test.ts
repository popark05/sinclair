// 실시간 화면 이어 가기(live-stream 07): 끊기면 다시 잇되, 열자마자 끊기는 것을 쉬지 않고 되풀이하지 않고, 정말 안 되는 것은 사유와 함께 보인다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { StreamConfig } from '@sinclair/protocol';
import { keepLive } from '../src/renderer/src/live-session.ts';

const config: StreamConfig = { codec: 'h264', width: 8, height: 16, deviceWidth: 80, deviceHeight: 160 };
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(extra: { reconnect?: boolean; open?: () => Promise<string>; onPlay?: (n: number, on: { onConfig: (c: StreamConfig) => void; onError: (m: string) => void }) => void } = {}) {
  const log: string[] = [];
  const plays: Array<{ url: string; stopped: boolean; on: { onConfig: (c: StreamConfig) => void; onError: (m: string) => void } }> = [];
  let opened = 0;
  const session = keepLive({
    open: extra.open ?? (async () => `u${++opened}`),
    play: (url, on) => { const p = { url, stopped: false, on }; plays.push(p); extra.onPlay?.(plays.length, on); return { stop: () => { p.stopped = true; } }; },
    reconnect: extra.reconnect ?? true,
    onLive: () => log.push('live'),
    onLost: (m, retrying) => log.push(`${m}${retrying ? ' · 다시' : ''}`),
  });
  return { log, plays, session };
}
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('keepLive', () => {
  it('잘 나오다 끊기면 곧바로 새 주소로 다시 잇고, 사진으로 바꾸지 않는다', async () => {
    const s = setup();
    await pass(0);
    s.plays[0]!.on.onConfig(config);
    await pass(12_000);
    s.plays[0]!.on.onError('끝남');
    await pass(0);
    expect(s.plays.map((p) => p.url)).toEqual(['u1', 'u2']);
    expect(s.plays[0]!.stopped).toBe(true);
    await pass(1_000);
    s.plays[1]!.on.onConfig(config);
    await pass(60_000);
    expect(s.log).toEqual(['live', 'live']);
    expect(s.plays).toHaveLength(2);
  });

  it('다시 이어지지 않으면 3초 안에 사진으로 바꾸고 사유를 알린다', async () => {
    const s = setup();
    await pass(0);
    s.plays[0]!.on.onConfig(config);
    await pass(12_000);
    s.plays[0]!.on.onError('끝남');
    await pass(2_900);
    expect(s.log).toEqual(['live']);
    await pass(200);
    expect(s.log).toEqual(['live', '끝남 · 다시']);
    s.plays[1]!.on.onConfig(config); // 늦게라도 이어지면 돌아온다
    expect(s.log.at(-1)).toBe('live');
  });

  it('이으려는 것이 곧바로 실패하면 기다리지 않고 그 사유로 바꾼다', async () => {
    const s = setup({ onPlay: (n, on) => { if (n > 1) on.onError('기기 없음'); } });
    await pass(0);
    s.plays[0]!.on.onConfig(config);
    await pass(12_000);
    s.plays[0]!.on.onError('끝남');
    await pass(10);
    expect(s.log).toEqual(['live', '기기 없음 · 다시']);
    await pass(5_000);
    expect(s.log).not.toContain('끝남 · 다시');
  });

  it('계속 실패하면 간격을 늘린다: 1분에 7번을 넘지 않고, 그 뒤로는 30초에 한 번', async () => {
    const s = setup({ onPlay: (_n, on) => on.onError('503') });
    await pass(60_000);
    const first = s.plays.length;
    expect(first).toBeLessThanOrEqual(7);
    await pass(300_000);
    expect(s.plays.length - first).toBe(10);
  });

  it('열리자마자 끊기는 것도 실패로 센다', async () => {
    const s = setup({ onPlay: (_n, on) => { setTimeout(() => on.onConfig(config), 10); setTimeout(() => on.onError('끝남'), 500); } });
    await pass(60_000);
    expect(s.plays.length).toBeLessThanOrEqual(7);
  });

  it('다시 잇지 않는 기기(iPhone·웹)는 한 번 끊기면 끝: 켜고 끄는 것이 iPhone 러너를 죽인다', async () => {
    const s = setup({ reconnect: false });
    await pass(0);
    s.plays[0]!.on.onConfig(config);
    await pass(12_000);
    s.plays[0]!.on.onError('끝남');
    await pass(300_000);
    expect(s.plays).toHaveLength(1);
    expect(s.log).toEqual(['live', '끝남']);
  });

  it('주소를 못 받아도 다시 해 보고, 멈추면 아무것도 더 하지 않는다', async () => {
    let asked = 0;
    const s = setup({ open: async () => { asked++; throw new Error('작업 프로세스가 답하지 않음'); } });
    await pass(1_500);
    expect(asked).toBe(2);
    expect(s.log[0]).toBe('작업 프로세스가 답하지 않음 · 다시');
    s.session.stop();
    await pass(300_000);
    expect(asked).toBe(2);
    const held = setup();
    await pass(0);
    held.plays[0]!.on.onConfig(config);
    await pass(12_000);
    held.plays[0]!.on.onError('끝남');
    held.session.stop();
    await pass(300_000);
    expect(held.log).toEqual(['live']);
    expect(held.plays).toHaveLength(1);
  });

  it('끝난 재생기가 뒤늦게 하는 말은 듣지 않는다(디코더 오류가 두 번 온다)', async () => {
    const s = setup();
    await pass(0);
    s.plays[0]!.on.onConfig(config);
    s.plays[0]!.on.onError('디코더 오류');
    s.plays[0]!.on.onError('닫힌 디코더');
    s.plays[0]!.on.onConfig(config);
    expect(s.log).toEqual(['live', '디코더 오류 · 다시']);
    await pass(1_000);
    expect(s.plays).toHaveLength(2);
  });
});
