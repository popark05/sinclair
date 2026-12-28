// 목표와 반대 방향의 버튼·확인하지 못한 done(screen-vision 19): 실기 Kia 북미 앱에서 "비상등을 끈다" 목표에 "Turn On" 을 눌러 켜기 요청이 나갔고, 둘 다 done 으로 끝났다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import type { SemanticNode } from '@sinclair/protocol';
import { oppositeOf, runAct, scriptedExecutor, type ToolCall } from '../src/index.ts';

const card = (ref: string, title: string, action: string, y = 100): SemanticNode => ({ ref, role: 'button', rect: { x: 0, y, width: 200, height: 200 }, children: [{ ref: `${ref}a`, role: 'text', text: title }, { ref: `${ref}b`, role: 'text', text: action }] });
const root = (...children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children });
const tap = (ref: string): ToolCall => ({ name: 'tap', input: { ref } });
const done = (summary: string): ToolCall => ({ name: 'done', input: { summary } });

describe('oppositeOf', () => {
  it.each([
    ['비상등을 끈다', 'Hazard Lights Turn On'], ['Hazard Lights 를 끈다(Turn Off).', '비상등 켜기'], ['Turn off the hazard lights', 'Hazard Lights Turn On'],
    ['Wi-Fi 를 켠다', 'Wi-Fi 끄기'], ['문을 잠근다', 'Doors Unlock'], ['Lock the doors', '문 잠금 해제'], ['문 잠금을 해제한다', 'Doors Lock'],
  ])('%s ↔ %s 는 반대다', (goal, label) => { expect(oppositeOf(goal, label)).toBeDefined(); });
  it.each([
    ['비상등을 끈다', 'Hazard Lights Turn Off'], ['비상등을 켠다', 'Turn On'], ['비상등을 켰다가 끈다', 'Turn On'], ['비상등을 켰다가 끈다', 'Turn Off'],
    ['문을 잠근다', 'Doors Lock'], ['설정을 연다', 'Turn On'], ['비상등을 끈다', 'Control'], ['비상등을 끈다', '켜짐'], ['비상등을 끈다', 'Turn On / Turn Off'],
    ['시계 앱에서 알람을 연다', 'Lock'], ['Wi-Fi 설정을 켜 둔 채로 블루투스를 끈다', 'Bluetooth Turn On'],
  ])('%s ↔ %s 는 막지 않는다', (goal, label) => { expect(oppositeOf(goal, label)).toBeUndefined(); });
});

describe('반대 방향 버튼·확인하지 못한 done', () => {
  const run = async (goal: string, script: ToolCall[], screen = root(card('@1', 'Hazard Lights', 'Turn On'))) => {
    const taps: string[] = [];
    const r = await runAct(new FakeEngine({ root: screen, onTap: (n: SemanticNode) => { taps.push(n.ref); return undefined; } }), goal, { executor: scriptedExecutor(script), maxTurns: script.length });
    return { r, taps };
  };
  it('반대 글자의 버튼은 누르지 않고 까닭을 알린다. 같은 것을 다시 고르면 실행한다(글자만으로는 틀릴 수 있다)', async () => {
    const once = await run('비상등을 끈다', [tap('@1'), { name: 'blocked', input: { reason: '이미 꺼진 것으로 보인다', secret: '' } }]);
    expect(once.taps).toEqual([]);
    expect(once.r.history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/반대/) });
    expect(once.r.blocked).toBeDefined();
    expect((await run('비상등을 끈다', [tap('@1'), tap('@1')])).taps).toEqual(['@1']);
    expect((await run('비상등을 켠다', [tap('@1')])).taps).toEqual(['@1']);
  });
  it('확인하지 못했다고 쓴 done 은 한 번 돌려보낸다', async () => {
    const vague = done('Turn On 을 한 번 눌렀습니다. 다만 접수를 알리는 화면은 확인하지 못했습니다.');
    const { r } = await run('비상등을 켠다', [vague, { name: 'blocked', input: { reason: '결과를 알 수 없음', secret: '' } }]);
    expect(r.history[0]).toMatchObject({ result: 'rejected', detail: expect.stringMatching(/blocked/) });
    expect(r.ok).toBe(false);
    expect((await run('비상등을 켠다', [vague, vague])).r.ok).toBe(true);
    expect((await run('비상등을 켠다', [done('요청 접수 안내가 보입니다.')])).r.ok).toBe(true);
  });
});
