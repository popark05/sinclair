// 모델 없는 화면 점검(mobai-adoption 06): 이름 없는 컨트롤을 트리만으로 찾아 탐색의 warning 으로 남긴다. 빼는 경우는 모두 실기(SM-F956N 설정 앱)에서 나온 오탐이다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import type { SemanticNode } from '@sinclair/protocol';
import { runExplore, scriptedExecutor, unnamedControls, type ToolCall } from '../src/index.ts';

const root = (children: SemanticNode[]): SemanticNode => ({ ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children });
const text = (ref: string, t: string): SemanticNode => ({ ref, role: 'text', text: t });
const icon = (ref: string, over: Partial<SemanticNode> = {}): SemanticNode => ({ ref, role: 'button', rect: { x: 900, y: 20, width: 80, height: 80 }, ...over });
const refs = (r: SemanticNode): string[] => unnamedControls(r).map((n) => n.ref);

describe('unnamedControls', () => {
  it('이름도 글자도 없는 버튼을 찾는다. 이름·글자·자식 글자·placeholder 가 있으면 아니다', () => {
    expect(refs(root([icon('@a'), icon('@b', { name: '검색' }), icon('@c', { text: '확인' }), icon('@d', { children: [text('@t', '저장')] }), { ref: '@e', role: 'image' }]))).toEqual(['@a']);
  });
  it('행 버튼 안의 스위치는 행이 이름을 말한다', () => {
    expect(refs(root([icon('@row', { children: [text('@t', 'Wi-Fi'), { ref: '@s', role: 'switch' }] })]))).toEqual([]);
  });
  it('목록 가장자리에 걸친 행은 글자가 아직 트리에 없다: 목록의 첫·마지막 항목은 보지 않는다', () => {
    const row = (ref: string, named = true): SemanticNode => ({ ref, role: 'button', ...(named ? { children: [text(`${ref}t`, ref)] } : {}) });
    expect(refs(root([{ ref: '@l', role: 'list', children: [row('@1', false), row('@2'), row('@3', false), row('@4'), row('@5', false)] }]))).toEqual(['@3']);
  });
  it('첫·마지막 줄이어도 버튼 자신이 가장자리에 닿지 않으면 본다: 줄이 하나뿐인 목록에서도(app-kinds contacts)', () => {
    const line = (i: number): SemanticNode => ({ ref: `@g${i}`, role: 'group', rect: { x: 0, y: 200 + i * 100, width: 1000, height: 100 }, children: [text(`@t${i}`, `지점 ${i}`), icon(`@${i}`, { rect: { x: 900, y: 210 + i * 100, width: 80, height: 80 } })] });
    const list = (n: number): SemanticNode => root([{ ref: '@l', role: 'list', rect: { x: 0, y: 200, width: 1000, height: n * 100 }, children: Array.from({ length: n }, (_, i) => line(i)) }]);
    expect(refs(list(3))).toEqual(['@0', '@1', '@2']);
    expect(refs(list(1))).toEqual(['@0']);
  });
  it('목록이나 화면의 가장자리에 닿거나 넘친 것은 잘린 것일 수 있다. 묶음 하나에 다 든 스크롤 화면도 같다', () => {
    const row = (ref: string, y: number, height = 100): SemanticNode => ({ ref, role: 'button', rect: { x: 0, y, width: 1000, height } });
    const area = { x: 0, y: 200, width: 1000, height: 1000 };
    expect(refs(root([{ ref: '@l', role: 'scrollable', rect: area, children: [{ ref: '@w', role: 'group', rect: area, children: [row('@top', 200, 40), row('@mid', 600), row('@end', 1160, 40)] }] }]))).toEqual(['@mid']);
    // iOS: 목록의 rect 가 화면 밖까지 이어져도 화면에서 잘린다
    expect(refs(root([{ ref: '@l', role: 'list', rect: { x: 0, y: 0, width: 1000, height: 5000 }, children: [row('@1', 300), row('@2', 1950)] }]))).toEqual(['@1']);
  });
  it('가로로 늘어선 카드는 좌우 가장자리를 본다', () => {
    const card = (ref: string, x: number, width: number): SemanticNode => ({ ref, role: 'button', rect: { x, y: 320, width, height: 200 } });
    expect(refs(root([{ ref: '@l', role: 'list', rect: { x: 0, y: 300, width: 1000, height: 240 }, children: [card('@1', 20, 400), card('@2', 440, 400), card('@3', 860, 140)] }]))).toEqual(['@1', '@2']);
  });
  it('시스템 알림창 안은 앱의 것이 아니다', () => {
    expect(refs(root([{ ref: '@s', role: 'dialog', testId: 'system-alert', children: [icon('@x')] }]))).toEqual([]);
  });
});

describe('탐색의 자동 점검', () => {
  const end: ToolCall = { name: 'end_exploration', input: { assessment: '봄' } };
  const tap = (ref: string): ToolCall => ({ name: 'tap', input: { ref } });
  const explore = (screens: SemanticNode[], script: ToolCall[], goal = '둘러본다', more: Partial<Parameters<typeof runExplore>[2]> = {}) => {
    let i = 0;
    const executor = scriptedExecutor(script);
    return runExplore(new FakeEngine({ root: screens[0]!, onTap: () => screens[Math.min(++i, screens.length - 1)] }), goal, { executor, budget: { maxTurns: 10, timeoutMs: 10_000 }, ...more });
  };
  const next = (ref: string): SemanticNode => ({ ref, role: 'button', name: '다음' });

  it('모델이 보고하지 않아도 warning 하나로 남고, 어느 것인지와 재현 단계가 있으며, 같은 컨트롤은 한 번만', async () => {
    const seen: string[] = [];
    const r = await explore([root([next('@n')]), root([icon('@a', { testId: 'com.app:id/more' }), next('@n')]), root([text('@z', '끝'), icon('@b', { testId: 'com.app:id/more' })])], [tap('@n'), tap('@n'), end], '둘러본다', { onFinding: (f) => { seen.push(f.findingId); } });
    expect(r.findings).toEqual([{ findingId: 'f1', kind: 'warning', severity: 'low', summary: '이름 없는 button: more — 화면 읽기 사용자가 무엇인지 알 수 없다', expected: expect.stringMatching(/이름/), steps: ['tap button "다음"'], screen: 'com.app' }]);
    expect(seen).toEqual(['f1']);
  });
  it('testId 가 없으면 같은 행의 글자로 가리킨다(개인정보는 쓰지 않는다)', async () => {
    const row = (label: string): SemanticNode => ({ ref: '@g', role: 'group', children: [text('@t', label), icon('@a')] });
    expect((await explore([root([row('프로필')])], [end])).findings[0]!.summary).toMatch(/"프로필" 옆/);
    expect((await explore([root([row('user@example.com')])], [end])).findings[0]!.summary).not.toMatch(/example/);
  });
  it('이미 보고된 발견은 다시 남기지 않고, 한 탐색에 다섯까지만', async () => {
    const many = root(Array.from({ length: 9 }, (_, i) => icon(`@${i}`, { testId: `com.app:id/i${i}` })));
    expect((await explore([many], [end])).findings).toHaveLength(5);
    const known = `둘러본다\n\n이미 보고된 발견(다시 기록하지 않는다):\n- 이름 없는 button: i0 — 화면 읽기 사용자가 무엇인지 알 수 없다`;
    expect((await explore([many], [end], known)).findings.some((f) => f.summary.includes(' i0 '))).toBe(false);
  });
});
