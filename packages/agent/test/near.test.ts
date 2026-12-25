// 같은 모양의 대상이 여럿인 녹화(mobai-adoption 03): 같은 행의 글자로 좁혀 남기고, 재생은 그 행의 것이 정확히 하나일 때만 누른다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import { CACHE_SCHEMA, parseCacheEntry, type CacheEntry, type SemanticNode } from '@sinclair/protocol';
import { replayRecording, runAct, scriptedExecutor, SecretBox, secretPlaceholder, type ToolCall } from '../src/index.ts';

const CART: SemanticNode = { ref: '@c', role: 'root', children: [{ ref: '@c1', role: 'text', text: '담았습니다' }] };
type Row = { name: string; price?: string; sold?: boolean };
const shop = (rows: Row[]): SemanticNode => ({ ref: '@r', role: 'root', children: [{ ref: '@l', role: 'list', children: rows.map((r, i) => ({
  ref: `@row${i}`, role: 'group', children: [{ ref: `@n${i}`, role: 'text', text: r.name }, ...(r.price ? [{ ref: `@p${i}`, role: 'text', text: r.price }] : []), r.sold ? { ref: `@s${i}`, role: 'text', text: '품절' } : { ref: `@b${i}`, role: 'button', name: '담기' }],
})) }] });
const engineOf = (rows: Row[]) => new FakeEngine({ root: shop(rows), onTap: () => CART });
const tap = (ref: string): ToolCall => ({ name: 'tap', input: { ref } });
const done: ToolCall = { name: 'done', input: { summary: '담음' } };
const FRUIT: Row[] = [{ name: '사과' }, { name: '배' }, { name: '귤' }];
const record = async (rows: Row[], ref: string, goal = '배를 담는다') => runAct(engineOf(rows), goal, { executor: scriptedExecutor([tap(ref), done]) });
const entryOf = (r: Awaited<ReturnType<typeof record>>): CacheEntry => ({ schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {}, ...r.recording! }) as CacheEntry;
const replay = (engine: FakeEngine, e: CacheEntry) => replayRecording(engine, e, { goal: '배를 담는다', findTimeoutMs: 150, quietMs: 0 });

describe('가까운 글자로 좁힌 녹화', () => {
  it('같은 버튼이 여럿이면 그 행의 글자와 함께 녹화하고, 행 순서가 바뀌어도 그 행의 버튼을 누른다', async () => {
    const r = await record(FRUIT, '@b1');
    expect(r.recording!.actions[0]).toMatchObject({ target: { role: 'button', label: '담기', near: { label: '배', up: 1 } }, summary: 'tap button "담기" ("배" 옆)' });
    expect(parseCacheEntry(entryOf(r)).ok).toBe(true);
    const moved = engineOf([{ name: '배' }, { name: '사과' }, { name: '감' }]);
    expect(await replay(moved, entryOf(r))).toMatchObject({ outcome: 'replayed' });
    expect(moved.performed).toEqual([{ ref: '@b0', action: 'tap' }]);
  });

  it('그 행의 버튼이 없어지고 다른 행의 같은 버튼 하나만 남으면 누르지 않는다', async () => {
    const e = entryOf(await record(FRUIT, '@b1'));
    const engine = engineOf([{ name: '사과' }, { name: '배', sold: true }, { name: '귤', sold: true }]);
    expect(await replay(engine, e)).toMatchObject({ outcome: 'missed', reason: expect.stringMatching(/"배" 옆.*찾지 못함/) });
    expect(engine.performed).toEqual([]);
  });

  it('재생 때 같은 글자의 행이 둘이면 멈춘다', async () => {
    const engine = engineOf([{ name: '배' }, { name: '배' }]);
    expect(await replay(engine, entryOf(await record(FRUIT, '@b1')))).toMatchObject({ outcome: 'missed', reason: expect.stringMatching(/애매함/) });
    expect(engine.performed).toEqual([]);
  });

  it('목표에 나온 글자를 먼저 쓰고, 가격·개수처럼 바뀌는 글자는 쓰지 않는다', async () => {
    const two = (over: Partial<Row>[]): Row[] => [{ name: '신상', price: '사과', ...over[0] }, { name: '특가', price: '배', ...over[1] }];
    expect((await record(two([]), '@b1')).recording!.actions[0]!.target!.near).toEqual({ label: '배', up: 1 });
    const prices = await record([{ name: '세트', price: '1,200원' }, { name: '세트', price: '3,400원' }], '@b1');
    expect(prices).toMatchObject({ ok: true, notRecorded: 'ambiguous-target' });
  });

  it('가까운 글자가 개인정보뿐이면 남기지 않는다', async () => {
    const r = await record([{ name: 'a@example.com' }, { name: 'b@example.com' }], '@b1');
    expect(r.recording).toBeUndefined();
    expect(r.notRecorded).toBe('ambiguous-target');
  });

  it('비밀값: 그 행의 칸이 없으면 하나 남은 다른 칸에 넣지 않는다', async () => {
    const P = secretPlaceholder('PIN');
    const field = (i: number, name: string): SemanticNode => ({ ref: `@g${i}`, role: 'group', children: [{ ref: `@n${i}`, role: 'text', text: name }, { ref: `@f${i}`, role: 'textbox', testId: 'pw' }] });
    const engine = new FakeEngine({ root: { ref: '@r', role: 'root', children: [field(1, '새 비밀번호')] } });
    const e: CacheEntry = { schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {}, actions: [{ tool: 'enter_secret', target: { role: 'textbox', testId: 'pw', near: { label: '지금 비밀번호', up: 1 } }, text: P, summary: 'x' }], end: { anchors: [] } };
    expect(await replayRecording(engine, e, { goal: `${P} 입력`, secrets: new SecretBox([['PIN', '135790']]), findTimeoutMs: 100 })).toMatchObject({ outcome: 'missed' });
    expect(engine.performed).toEqual([]);
  });
});
