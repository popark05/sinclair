// 한 턴에 여러 입력(mobai-adoption T9): 모델이 입력 칸 여럿을 한 번에 부르면 호출마다 화면을 다시 보고 이어서 실행하고, 어긋나면 나머지를 버린다.
import { describe, it, expect } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { FakeEngine, HOME_SCREEN, LOGIN_SCREEN } from '@sinclair/protocol/testing';
import { runAct, scriptedExecutor, type StepReply, type ToolCall } from '../src/index.ts';

const type = (ref: string, text: string): ToolCall => ({ name: 'type', input: { ref, text } });
const tap = (ref: string): ToolCall => ({ name: 'tap', input: { ref } });
const done: ToolCall = { name: 'done', input: { summary: '환영합니다' } };
const batch = (...calls: ToolCall[]): StepReply => ({ call: calls[0]!, more: calls.slice(1) });
const login = () => new FakeEngine({ root: LOGIN_SCREEN, onTap: (n) => (n.name === '로그인' ? HOME_SCREEN : undefined) });
const did = (e: FakeEngine) => e.performed.map((p) => `${p.action} ${p.ref}`);

describe('한 턴에 여러 입력', () => {
  it('입력 둘과 탭을 모델 한 번으로 실행하고, 턴·녹화는 하나씩 부른 것과 같다', async () => {
    const engine = login();
    const exec = scriptedExecutor([batch(type('@e2', 'qa'), type('@e3', 'pw'), tap('@e4')), done]);
    const r = await runAct(engine, '아이디 qa, 비밀번호 pw 로 로그인', { executor: exec });
    expect(r).toMatchObject({ ok: true, modelCalls: 2, turns: 4 });
    expect(did(engine)).toEqual(['type @e2', 'type @e3', 'tap @e4']);
    expect(r.recording?.actions.map((a) => a.tool)).toEqual(['type', 'type', 'tap']);
    expect(exec.requests[1]!.history.map((h) => h.result)).toEqual(['ok', 'ok', 'ok']);
  });

  it('사이에 노드가 밀려 ref 가 바뀌어도 모델이 본 그 칸을 찾아 넣는다', async () => {
    const shifted: SemanticNode = structuredClone(LOGIN_SCREEN);
    // 첫 입력 뒤 오류 문구가 끼어 뒤 번호가 하나씩 밀린다
    shifted.children = [shifted.children![0]!, shifted.children![1]!, { ref: '@e3', role: 'text', text: '사용할 수 있는 아이디', rect: { x: 40, y: 430, width: 500, height: 20 } }, { ...shifted.children![2]!, ref: '@e4' }, { ...shifted.children![3]!, ref: '@e5' }];
    class Shifting extends FakeEngine {
      override async perform(ref: string, action: Parameters<FakeEngine['perform']>[1], arg?: string) { await super.perform(ref, action, arg); if (ref === '@e2') this.setRoot(shifted); }
    }
    const engine = new Shifting({ root: LOGIN_SCREEN });
    await runAct(engine, 'x', { executor: scriptedExecutor([batch(type('@e2', 'qa'), type('@e3', 'pw')), done]) });
    expect(did(engine)).toEqual(['type @e2', 'type @e4']);
  });

  it('대상이 사라지면 나머지를 버리고 이유를 알려 다시 묻는다', async () => {
    class Leaving extends FakeEngine {
      override async perform(ref: string, action: Parameters<FakeEngine['perform']>[1], arg?: string) { await super.perform(ref, action, arg); if (ref === '@e2') this.setRoot(HOME_SCREEN); }
    }
    const engine = new Leaving({ root: LOGIN_SCREEN });
    const exec = scriptedExecutor([batch(type('@e2', 'qa'), type('@e3', 'pw'), tap('@e4')), done]);
    const r = await runAct(engine, 'x', { executor: exec });
    expect(did(engine)).toEqual(['type @e2']);
    expect(exec.requests[1]!.incident).toMatch(/2개.*실행하지 않음/);
    expect(r).toMatchObject({ ok: true, turns: 2 });
  });

  /** 이름 없는 칸 셋(200px 간격). after 는 첫 입력 뒤의 화면 */
  const form = (dy: number, extra: SemanticNode[] = [], names: string[] = []): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
    ...[0, 1, 2].map((i) => ({ ref: `@f${i}`, role: 'textbox', ...(names[i] ? { name: names[i] } : {}), rect: { x: 0, y: 600 + i * 200 - dy, width: 1000, height: 100 } })), ...extra] });
  const runForm = async (before: SemanticNode, after: SemanticNode) => {
    class Moving extends FakeEngine {
      override async perform(ref: string, action: Parameters<FakeEngine['perform']>[1], arg?: string) { await super.perform(ref, action, arg); this.setRoot(after); }
    }
    const engine = new Moving({ root: before });
    const exec = scriptedExecutor([batch(type('@f0', 'a'), type('@f1', 'b')), done]);
    await runAct(engine, 'x', { executor: exec });
    return { did: did(engine), incident: exec.requests[1]!.incident };
  };
  it('가릴 신호가 없는 칸은 화면이 밀리면 이어서 넣지 않는다(옆 칸에 들어간다). 그대로면 넣는다', async () => {
    const moved = await runForm(form(0), form(200));
    expect(moved.did).toEqual(['type @f0']);
    expect(moved.incident).toMatch(/실행하지 않음/);
    expect((await runForm(form(0), form(0))).did).toEqual(['type @f0', 'type @f1']);
  });
  it('입력 뒤 뜬 목록(자동완성)이 다음 칸을 덮으면 이어서 넣지 않는다', async () => {
    const names = ['가', '나', '다'];
    const list: SemanticNode = { ref: '@s', role: 'list', rect: { x: 0, y: 700, width: 1000, height: 300 }, children: [{ ref: '@s1', role: 'button', name: '제안', rect: { x: 0, y: 800, width: 1000, height: 100 } }] };
    expect((await runForm(form(0, [], names), form(0, [list], names))).did).toEqual(['type @f0']);
  });

  it('키보드와 함께 늘어난 화면 전체 크기의 빈 묶음(실기 iPhone)은 덮은 것이 아니다', async () => {
    const names = ['가', '나', '다'];
    const wrap: SemanticNode = { ref: '@w', role: 'group', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [{ ref: '@w1', role: 'group', rect: { x: 0, y: -150, width: 1000, height: 2800 } }] };
    expect((await runForm(form(0, [], names), form(0, [wrap], names))).did).toEqual(['type @f0', 'type @f1']);
  });

  it('앞 호출이 실패하면 나머지를 실행하지 않는다', async () => {
    const engine = login();
    const exec = scriptedExecutor([batch(type('@e1', '글자 노드'), type('@e2', 'qa'), tap('@e4')), done]);
    await runAct(engine, 'x', { executor: exec });
    expect(did(engine)).toEqual(['type @e1']); // 엔진이 거부한 시도만
    expect(exec.requests[1]!.incident).toMatch(/실행하지 않음/);
  });

  it('탭 뒤에 이어 부른 것과 done 은 버린다: 바뀐 화면을 보지 않고 고른 것이다', async () => {
    const engine = login();
    const exec = scriptedExecutor([batch(tap('@e4'), tap('@h2')), batch(type('@h2', 'x'), done), done]);
    await runAct(engine, 'x', { executor: exec });
    expect(did(engine)).toEqual(['tap @e4', 'type @h2']);
    expect(exec.requests[1]!.incident).toMatch(/tap/);
    expect(exec.requests).toHaveLength(3);
  });

  it('턴 한도는 이어서 부른 호출도 센다', async () => {
    const engine = login();
    const r = await runAct(engine, 'x', { maxTurns: 2, executor: scriptedExecutor([batch(type('@e2', 'a'), type('@e2', 'b'), type('@e2', 'c'))]) });
    expect(r.ok).toBe(false);
    expect(engine.performed).toHaveLength(2);
  });
});
