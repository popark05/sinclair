// 녹화 편집 모델(recording-edit 04): 스텝 지우기·대상 기술자 고치기(요약은 같은 규칙으로 다시)·입력 글자 고치기·끝 표지 빼기. 원본은 건드리지 않는다.
import { describe, it, expect } from 'vitest';
import { CACHE_SCHEMA, parseCacheEntry, type CacheEntry } from '@sinclair/protocol';
import { removeAction, setTarget, setText, removeAnchor, describeTarget } from '../src/shared/recording-edit.ts';

const entry: CacheEntry = {
  schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: { app: 'com.app' },
  actions: [
    { tool: 'type', target: { role: 'textbox', testId: 'com.app:id/username', placeholder: '아이디' }, text: 'qa', summary: 'type textbox [아이디]' },
    { tool: 'tap', target: { role: 'button', label: '로그인' }, summary: 'tap button "로그인"' },
  ],
  end: { anchors: [{ role: 'text', label: '환영합니다' }, { role: 'button', label: '로그아웃' }], gone: [{ role: 'button', label: '로그인' }] },
};

describe('녹화 편집 모델', () => {
  it('스텝 지우기·대상 고치기(빈 칸은 뺀다, 요약을 다시)·글자 고치기·끝 표지 빼기 — 원본은 그대로, 결과는 계약 통과', () => {
    const a = removeAction(entry, 0);
    expect(a.actions.map((x) => x.summary)).toEqual(['tap button "로그인"']);
    const b = setTarget(entry, 1, { label: '로그인하기', testId: '' });
    expect(b.actions[1]).toEqual({ tool: 'tap', target: { role: 'button', label: '로그인하기' }, summary: 'tap button "로그인하기"' });
    const c = setText(entry, 0, 'qa2');
    expect(c.actions[0]!.text).toBe('qa2');
    const d = removeAnchor(removeAnchor(entry, 'anchors', 1), 'gone', 0);
    expect(d.end).toEqual({ anchors: [{ role: 'text', label: '환영합니다' }] });
    expect(entry.actions).toHaveLength(2);
    expect(entry.actions[1]!.target!.label).toBe('로그인');
    for (const x of [a, b, c, d]) expect(parseCacheEntry(x).ok).toBe(true);
  });
  it('가까운 글자(near)는 다른 칸을 고쳐도 남는다(사라지면 다른 행을 누를 수 있다)', () => {
    const e = structuredClone(entry); e.actions[1]!.target = { role: 'button', label: '담기', near: { label: '배', up: 1 } };
    expect(setTarget(e, 1, { label: '넣기' }).actions[1]).toMatchObject({ target: { label: '넣기', near: { label: '배', up: 1 } }, summary: 'tap button "넣기" ("배" 옆)' });
    expect(describeTarget(e.actions[1]!.target!)).toBe('button "담기" ("배" 옆)');
  });
  it('글자는 type 에만, 역할은 비울 수 없다', () => {
    expect(() => setText(entry, 1, 'x')).toThrow(/type/);
    expect(() => setTarget(entry, 1, { role: ' ' })).toThrow(/역할/);
  });
  it('대상 한 줄 표시', () => {
    expect(describeTarget({ role: 'textbox', testId: 'com.app:id/username', placeholder: '아이디' })).toBe('textbox [아이디] · com.app:id/username');
    expect(describeTarget({ role: 'button', label: '로그인' })).toBe('button "로그인"');
  });
});
