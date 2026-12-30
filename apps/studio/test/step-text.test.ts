// @vitest-environment node
// 세션의 한 단계를 사람 말로: 버튼 이름과 조사, 이름 없는 대상, 하지 못한 까닭. 입력 글자는 어디에도 없다.
import { describe, expect, it } from 'vitest';
import { stepText } from '../src/renderer/src/step-text.ts';
import { toTurnView } from '../src/worker/sessions.ts';
import type { SemanticNode } from '@sinclair/protocol';

describe('stepText', () => {
  it.each([
    [{ tool: 'tap', role: 'button', label: '검색', result: 'ok' }, '‘검색’ 버튼을 눌렀어요'],
    [{ tool: 'tap', role: 'link', label: '자세히', result: 'ok' }, '‘자세히’ 링크를 눌렀어요'],
    [{ tool: 'tap', role: 'view', result: 'ok' }, '이름 없는 항목을 눌렀어요'],
    [{ tool: 'type', role: 'textbox', label: '검색어', result: 'ok' }, '‘검색어’ 입력칸에 글자를 넣었어요'],
    [{ tool: 'tap', role: 'button', label: '확인', result: 'rejected', guard: 'covered' }, '‘확인’ 버튼을 누르지 못했어요: 다른 것에 가려져 있었어요'],
    [{ tool: 'done', result: 'ok' }, '목표를 이뤘는지 확인했어요'],
    [{ result: 'rejected' }, '다음 할 일을 고르지 못했어요'],
  ] as const)('%j → %s', (t, want) => { expect(stepText(t)).toBe(want); });
});

describe('toTurnView 의 대상 이름', () => {
  const root: SemanticNode = { ref: '@r', role: 'root', children: [
    { ref: '@row', role: 'button', children: [{ ref: '@t', role: 'text', text: '운동화' }] },
    { ref: '@in', role: 'textbox', placeholder: '검색어', text: '비밀 글자', value: '비밀 글자' },
    { ref: '@in2', role: 'textbox', text: '비밀 글자' },
  ] };
  const view = (ref: string) => toTurnView({ call: { name: 'tap', input: { ref } }, result: 'ok' } as never, root);
  it('이름 없는 행은 안의 글자, 입력칸은 안내 글자만(든 값은 싣지 않는다)', () => {
    expect(view('@row')).toMatchObject({ role: 'button', label: '운동화' });
    expect(view('@in')).toMatchObject({ role: 'textbox', label: '검색어' });
    expect(view('@in2').label).toBeUndefined();
    expect(JSON.stringify([view('@in'), view('@in2')])).not.toContain('비밀');
  });
});
