// 녹화 캐시(recording-cache 09): 사라져야 할 노드(gone anchor). 삭제·닫기 스텝은 새로 나타나는 것이 없어 끝 anchor 가 비므로, 시작 화면에 있다가 사라진 노드를 남기고 재생이 다시 사라졌는지 본다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import { CACHE_SCHEMA, type CacheEntry, type SemanticNode } from '@sinclair/protocol';
import { goneAnchors, replayRecording, runAct, scriptedExecutor, type ToolCall } from '../src/index.ts';

const hide = (s: string) => s;
const row = (i: number, name: string): SemanticNode[] => [
  { ref: `@r${i}a`, role: 'text', text: name },
  { ref: `@r${i}b`, role: 'button', name: '삭제', testId: `del-${i}` },
];
const list = (...names: string[]): SemanticNode => ({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '메모 목록' }, ...names.flatMap((n, i) => row(i, n))] });

describe('goneAnchors', () => {
  it('시작 화면에 있었고 끝 화면에서 사라진 이름 있는 노드를 문서 순서로 낸다', () => {
    expect(goneAnchors(list('점검 메모'), list(), hide)).toEqual([
      { role: 'text', label: '점검 메모' },
      { role: 'button', label: '삭제', testId: 'del-0' },
    ]);
  });

  it('끝 화면에도 있는 노드(제목)와 이름 없는 노드는 내지 않는다', () => {
    const start: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '제목' }, { ref: '@e2', role: 'image' }, { ref: '@e3', role: 'button', name: '닫기' }] };
    const end: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '제목' }] };
    expect(goneAnchors(start, end, hide)).toEqual([{ role: 'button', label: '닫기' }]);
  });

  it('입력칸은 담긴 글자가 바뀌어도 사라진 것이 아니다(이름이 정체다)', () => {
    const start: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'textbox', name: '메모', text: '' }] };
    const end: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'textbox', name: '메모', text: '점검 완료' }] };
    expect(goneAnchors(start, end, hide)).toEqual([]);
  });

  it('바뀌는 값(숫자 두 자리 이상)·가림에 걸리는 글자·secure 노드는 뺀다', () => {
    const start: SemanticNode = { ref: '@e0', role: 'root', children: [
      { ref: '@e1', role: 'text', text: '남은 시간 12:30' },
      { ref: '@e2', role: 'text', text: 'qa@example.com' },
      { ref: '@e3', role: 'textbox', name: '비밀번호', states: { secure: true } },
      { ref: '@e4', role: 'button', name: '취소' },
    ] };
    const maskEmail = (s: string) => s.replace(/\S+@\S+/g, '***');
    expect(goneAnchors(start, { ref: '@e0', role: 'root' }, maskEmail)).toEqual([{ role: 'button', label: '취소' }]);
  });

  it('여덟 개까지만', () => {
    const many: SemanticNode = { ref: '@e0', role: 'root', children: Array.from({ length: 12 }, (_, i) => ({ ref: `@m${i}`, role: 'button', name: `메뉴 ${String.fromCharCode(0xac00 + i)}` })) };
    expect(goneAnchors(many, { ref: '@e0', role: 'root' }, hide)).toHaveLength(8);
  });

  it('같은 모양이 둘이었고 하나만 사라지면 아직 있다 — 사라진 것이 아니다', () => {
    const two: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@a', role: 'button', name: '삭제' }, { ref: '@b', role: 'button', name: '삭제' }] };
    const one: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@a', role: 'button', name: '삭제' }] };
    expect(goneAnchors(two, one, hide)).toEqual([]);
  });
});

describe('runAct · 녹화 end.gone', () => {
  const deleteApp = () => new FakeEngine({ root: list('점검 메모'), onTap: (n) => (n.name === '삭제' ? { ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '메모 목록' }, { ref: '@f2', role: 'text', text: '삭제했습니다' }] } : undefined) });

  it('삭제 스텝: 새로 나타난 것(삭제했습니다)과 사라진 것(메모·삭제 버튼)을 함께 남긴다', async () => {
    const script: ToolCall[] = [{ name: 'tap', input: { ref: '@r0b' } }, { name: 'done', input: { summary: '삭제했습니다' } }];
    const r = await runAct(deleteApp(), '점검 메모를 지운다', { executor: scriptedExecutor(script) });
    expect(r.ok).toBe(true);
    expect(r.recording!.end).toEqual({
      anchors: [{ role: 'text', label: '삭제했습니다' }],
      gone: [{ role: 'text', label: '점검 메모' }, { role: 'button', label: '삭제', testId: 'del-0' }],
    });
  });

  it('사라진 것이 없으면 gone 키를 싣지 않는다', async () => {
    const e = new FakeEngine({ root: list(), onTap: () => undefined });
    const script: ToolCall[] = [{ name: 'tap', input: { ref: '@e1' } }, { name: 'done', input: { summary: '없음' } }];
    const r = await runAct(e, '아무것도', { executor: scriptedExecutor(script) });
    expect(r.recording === undefined || r.recording.end.gone === undefined).toBe(true);
  });
});

describe('replayRecording · gone 확인', () => {
  const entry = (over: Partial<CacheEntry['end']> = {}): CacheEntry => ({
    schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {},
    actions: [{ tool: 'tap', target: { role: 'button', label: '삭제', testId: 'del-0' }, summary: 'tap button "삭제"' }],
    end: { anchors: [], gone: [{ role: 'text', label: '점검 메모' }, { role: 'button', label: '삭제', testId: 'del-0' }], ...over },
  });
  const status = (t: string): SemanticNode => ({ ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '메모 목록' }, { ref: '@f2', role: 'text', text: t }] });
  const quick = { goal: '지운다', endTimeoutMs: 300, quietMs: 0, findTimeoutMs: 200 };

  it('사라져야 할 것이 사라지면 replayed — 새로 나타난 anchor 가 없는 삭제 스텝도 확인된다', async () => {
    const e = new FakeEngine({ root: list('점검 메모'), onTap: () => status('삭제했습니다') });
    expect(await replayRecording(e, entry(), quick)).toMatchObject({ outcome: 'replayed' });
  });

  it('탭은 됐고 화면도 달라졌지만 지울 것이 그대로면 diverged — 서명만 바뀐 우연한 변화로 통과하지 않는다', async () => {
    const stays: SemanticNode = { ...list('점검 메모'), children: [...list('점검 메모').children!, { ref: '@x', role: 'text', text: '오류가 발생했습니다' }] };
    const e = new FakeEngine({ root: list('점검 메모'), onTap: () => stays });
    expect(await replayRecording(e, entry(), quick)).toMatchObject({ outcome: 'diverged', executed: 1, reason: expect.stringMatching(/사라지지 않음/) });
  });

  it('재생 시작 화면에 이미 없던 것은 증거가 아니라 세지 않는다(남은 쪽 과반으로 판단)', async () => {
    // 시작 화면에 '점검 메모' 가 없다 → 사라진 것으로 셀 수 있는 것은 삭제 버튼 하나, 그것이 사라졌다
    const start: SemanticNode = { ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'text', text: '메모 목록' }, { ref: '@b', role: 'button', name: '삭제', testId: 'del-0' }] };
    const e = new FakeEngine({ root: start, onTap: () => status('삭제했습니다') });
    expect(await replayRecording(e, entry(), quick)).toMatchObject({ outcome: 'replayed' });
  });

  it('gone 이 없는 옛 항목은 지금까지처럼 확인한다', async () => {
    const e = new FakeEngine({ root: list('점검 메모'), onTap: () => status('삭제했습니다') });
    const old = entry();
    delete (old.end as { gone?: unknown }).gone;
    old.end.anchors = [{ role: 'text', label: '삭제했습니다' }];
    expect(await replayRecording(e, old, quick)).toMatchObject({ outcome: 'replayed' });
  });
});
