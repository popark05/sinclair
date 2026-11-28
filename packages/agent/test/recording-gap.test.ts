// 녹화 캐시(recording-cache 08): 이번 실행의 값을 입력하는 액션은 녹화의 gap — 앞 액션까지만 항목이 되고 재생은 거기서 이어받는다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '@sinclair/protocol/testing';
import { CACHE_SCHEMA, parseCacheEntry, type SemanticNode } from '@sinclair/protocol';
import { runAct, scriptedExecutor, secretPlaceholder, SecretBox, cacheableRecording, type ToolCall } from '../src/index.ts';

/** 인증 화면: 화면에 코드가 떠 있고, 입력칸(검색창 하나·코드 칸 여섯)과 확인 버튼 */
const CODE_SCREEN: SemanticNode = { ref: '@e0', role: 'root', children: [
  { ref: '@e1', role: 'text', text: '인증 코드 482913' },
  { ref: '@e2', role: 'textbox', testId: 'memo', placeholder: '메모' },
  ...Array.from({ length: 6 }, (_, i) => ({ ref: `@e${3 + i}`, role: 'textbox', testId: `otp${i + 1}`, placeholder: `칸 ${i + 1}` })),
  { ref: '@e9', role: 'button', name: '확인' },
] };
const engine = () => new FakeEngine({ root: CODE_SCREEN, onTap: (n) => (n.name === '확인' ? { ref: '@f0', role: 'root', children: [{ ref: '@f1', role: 'text', text: '인증되었습니다' }] } : undefined) });
const run = (goal: string, script: ToolCall[], opts: Record<string, unknown> = {}) => runAct(engine(), goal, { executor: scriptedExecutor(script), ...opts });

describe('runAct · 녹화 gap', () => {
  it('화면에서 읽은 값을 입력하면 그 액션부터 gap 이다(코드가 화면에 보였다)', async () => {
    const r = await run('화면에 뜬 인증 코드를 입력하고 확인', [
      { name: 'type', input: { ref: '@e2', text: '앞서 적은 메모' } },
      { name: 'type', input: { ref: '@e3', text: '482913' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.ok).toBe(true);
    expect(r.recording!.gap).toEqual({ at: 1, reason: 'minted-token' });
    expect(r.recording!.actions).toHaveLength(3); // 전체 액션은 그대로(Studio 내보내기가 순서로 짝짓는다). 자르는 것은 cacheableRecording
  });

  it('목표에 적힌 값과 모델이 지은 값은 gap 이 아니다', async () => {
    const r = await run('메모에 점검 완료 라고 적는다', [
      { name: 'type', input: { ref: '@e2', text: '점검 완료' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.recording!.gap).toBeUndefined();
    const free = await run('메모에 아무 말이나 적는다', [
      { name: 'type', input: { ref: '@e2', text: '안녕하세요 테스트입니다' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(free.recording!.gap).toBeUndefined();
  });

  it('목표에 적힌 코드는 화면에 보여도 재생한다 — 목표가 값의 출처다', async () => {
    const r = await run('코드 482913 을 입력하고 확인', [
      { name: 'type', input: { ref: '@e3', text: '482913' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.recording!.gap).toBeUndefined();
  });

  it('비밀값 자리표시는 gap 이 아니다(재생 때 그 실행의 값으로 채운다)', async () => {
    const P = secretPlaceholder('QA_CODE');
    const r = await run(`코드 ${P} 를 입력`, [
      { name: 'type', input: { ref: '@e3', text: P } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ], { secrets: new SecretBox([['QA_CODE', '482913']]) });
    expect(r.recording!.gap).toBeUndefined();
  });

  it('여섯 칸에 한 자리씩 나눠 친 코드는 첫 조각부터 gap 이다 — 조각마다는 화면의 한 단어가 아니다', async () => {
    const digits = '482913'.split('');
    const r = await run('화면의 인증 코드를 칸마다 한 자리씩 입력', [
      ...digits.map((d, i) => ({ name: 'type', input: { ref: `@e${3 + i}`, text: d } }) as ToolCall),
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.recording!.gap).toEqual({ at: 0, reason: 'minted-token' });
  });

  it('칸 사이에 탭이 끼어도 한 줄로 이어 본다. 다른 액션(스크롤·뒤로)이 끼면 끊긴다', async () => {
    const withTaps = await run('화면의 인증 코드를 입력', [
      { name: 'type', input: { ref: '@e3', text: '482' } },
      { name: 'tap', input: { ref: '@e6' } },
      { name: 'type', input: { ref: '@e6', text: '913' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(withTaps.recording!.gap?.at).toBe(0);
  });

  it('날짜·시각은 gap 이다(모델이 오늘을 기준으로 셈한다)', async () => {
    const r = await run('메모에 오늘 날짜를 적는다', [
      { name: 'type', input: { ref: '@e2', text: '2026-11-28' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.recording!.gap).toEqual({ at: 0, reason: 'date' });
  });

  it('모델이 스크린샷을 받는 실행기면 목표에 없는 값은 gap(pixels) 이다', async () => {
    const r = await runAct(engine(), '메모에 숫자를 적는다', { executor: { ...scriptedExecutor([
      { name: 'type', input: { ref: '@e2', text: '77' } },
      { name: 'tap', input: { ref: '@e9' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]), pixels: true } });
    expect(r.recording!.gap).toEqual({ at: 0, reason: 'pixels' });
  });

  it('첫 gap 만 남긴다(뒤 액션의 판정은 이미 잘린 뒤라 뜻이 없다)', async () => {
    const r = await run('화면의 인증 코드와 날짜를 입력', [
      { name: 'type', input: { ref: '@e2', text: '2026-11-28' } },
      { name: 'type', input: { ref: '@e3', text: '482913' } },
      { name: 'done', input: { summary: '인증됨' } },
    ]);
    expect(r.recording!.gap).toEqual({ at: 0, reason: 'date' });
  });
});

describe('cacheableRecording — 항목이 될 앞부분', () => {
  const rec = (gap?: { at: number; reason: 'date' }) => ({
    actions: [
      { tool: 'tap' as const, target: { role: 'button', label: '추가' }, summary: 'tap button "추가"' },
      { tool: 'type' as const, target: { role: 'textbox', placeholder: '날짜' }, text: '2026-11-28', summary: 'type textbox [날짜]' },
      { tool: 'tap' as const, target: { role: 'button', label: '저장' }, summary: 'tap button "저장"' },
    ],
    end: { anchors: [{ role: 'text', label: '저장됨' }] },
    ...(gap ? { gap } : {}),
  });

  it('gap 이 없으면 그대로', () => {
    const r = rec();
    expect(cacheableRecording(r)).toEqual({ actions: r.actions, end: r.end });
  });

  it('gap 이 있으면 그 앞 액션만, 끝 anchor 는 비우고, 이유를 gap 으로 남긴다 — 그대로 항목 계약을 통과한다', () => {
    const c = cacheableRecording(rec({ at: 1, reason: 'date' }))!;
    expect(c).toEqual({ actions: [expect.objectContaining({ tool: 'tap' })], end: { anchors: [] }, gap: { reason: 'date' } });
    expect(parseCacheEntry({ schema: CACHE_SCHEMA, createdAt: 'x', recordedBy: {}, start: {}, ...c }).ok).toBe(true);
  });

  it('첫 액션이 gap 이면 재생할 앞부분이 없다 — 녹화하지 않는다', () => {
    expect(cacheableRecording(rec({ at: 0, reason: 'date' }))).toBeUndefined();
  });
});

describe('runAct · gap 에서 이어받을 때의 안내(recording-cache 12)', () => {
  // 실기 YouTube: 재생이 gap 앞(tap 검색)에서 멈춘 뒤 이어받은 에이전트가 값을 바로 입력하고도 지우기를 눌러 입력·지우기를 반복했다 — 남은 일이 무엇인지 안내가 말하지 않았다
  it('gap 으로 멈췄으면 "이번 실행의 값을 입력하기 직전에 멈췄다 — 값을 지금 화면에서 읽어 입력하고, 목표가 입력까지면 done" 을 매 턴 싣는다', async () => {
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e3', text: '482913' } }, { name: 'done', input: { summary: '입력됨' } }]);
    const r = await runAct(engine(), '화면의 인증 코드를 입력', { executor: exec, replayedPrefix: { done: ['tap button "검색"'], total: 1, reason: '이번 실행의 값이 필요함(minted-token)', gap: 'minted-token' } });
    expect(r.ok).toBe(true);
    for (const req of exec.requests) expect(req.handOff).toMatch(/입력하기 직전에 멈췄다.*지금 화면에서 읽어.*done/);
  });

  it('gap 이 아닌 이어받기(대상 없음 등)는 지금처럼 — 그 문장을 싣지 않는다', async () => {
    const exec = scriptedExecutor([{ name: 'done', input: { summary: 'x' } }]);
    await runAct(engine(), '확인', { executor: exec, replayedPrefix: { done: ['tap button "검색"'], total: 2, reason: '대상을 찾지 못함' } });
    expect(exec.requests[0]!.handOff).not.toMatch(/입력하기 직전/);
  });
});
