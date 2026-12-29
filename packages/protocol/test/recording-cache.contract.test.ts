// 녹화 캐시 계약: 항목 모양(닫힌 검증기)과 저장소 계약 스위트. 러너(기록·재생)와 control-plane(공유 저장)이 같은 계약을 쓴다.
import { describe, it, expect } from 'vitest';
import { actionSummary, parseCacheEntry, CACHE_KEY, CACHE_LIMITS } from '../src/index.ts';
import { cacheStoreContractSuite, createMemoryCacheStore, SAMPLE_CACHE_ENTRY as SAMPLE_ENTRY } from '../src/testing/index.ts';


describe('parseCacheEntry', () => {
  it('올바른 항목은 그대로 통과한다', () => {
    expect(parseCacheEntry(structuredClone(SAMPLE_ENTRY))).toEqual({ ok: true, value: SAMPLE_ENTRY });
  });

  it('닫힌 검사: 모르는 필드·모르는 툴·대상 없는 tap·글자 없는 type·방향 틀린 scroll·스키마 다름을 거부한다', () => {
    const bad = (patch: (e: Record<string, unknown> & { actions: Array<Record<string, unknown>> }) => void): string[] => {
      const e = structuredClone(SAMPLE_ENTRY) as unknown as Record<string, unknown> & { actions: Array<Record<string, unknown>> };
      patch(e);
      const r = parseCacheEntry(e);
      return r.ok ? [] : r.errors;
    };
    expect(bad((e) => { e.extra = 1; })).toEqual([expect.stringMatching(/extra/)]);
    expect(bad((e) => { e.schema = 'rc-0'; })).toEqual([expect.stringMatching(/schema/)]);
    expect(bad((e) => { e.actions[0]!.tool = 'done'; })).toEqual([expect.stringMatching(/actions\[0\]\.tool/)]);
    expect(bad((e) => { delete e.actions[0]!.target; })).toEqual([expect.stringMatching(/actions\[0\]\.target/)]);
    expect(bad((e) => { delete e.actions[1]!.text; })).toEqual([expect.stringMatching(/actions\[1\]\.text/)]);
    expect(bad((e) => { e.actions[3]!.direction = 'left'; })).toEqual([expect.stringMatching(/actions\[3\]\.direction/)]);
    expect(bad((e) => { (e.actions[0]!.target as Record<string, unknown>).ref = '@e1'; })).toEqual([expect.stringMatching(/target\.ref/)]); // ref 는 화면마다 바뀐다: 기록하지 않는다
    expect(bad((e) => { (e.actions[0]!.target as Record<string, unknown>).role = ''; })).toEqual([expect.stringMatching(/target\.role/)]);
  });

  it('enter_secret(agent-secrets 01): 대상과 글자가 있고, 글자는 비밀값 자리표시 하나뿐이다(실제 값이 녹화에 들어가지 않게)', () => {
    const withAction = (a: Record<string, unknown>) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), actions: [a] });
    const target = { role: 'button', label: '1' };
    expect(withAction({ tool: 'enter_secret', target, text: '{{secret:SIMPLE_PIN}}', summary: 'enter_secret' })).toMatchObject({ ok: true });
    expect(withAction({ tool: 'enter_secret', target, text: '1234', summary: 'enter_secret' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/actions\[0\]\.text.*자리표시/)] });
    expect(withAction({ tool: 'enter_secret', target, text: 'pin {{secret:SIMPLE_PIN}}', summary: 'enter_secret' })).toMatchObject({ ok: false });
    expect(withAction({ tool: 'enter_secret', text: '{{secret:SIMPLE_PIN}}', summary: 'enter_secret' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/actions\[0\]\.target/)] });
  });

  it('clear(입력 칸 비우기): 대상이 있어야 하고 글자는 없다', () => {
    const withAction = (a: Record<string, unknown>) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), actions: [a] });
    expect(withAction({ tool: 'clear', target: { role: 'textbox', testId: 'coupon' }, summary: 'clear textbox' })).toMatchObject({ ok: true });
    expect(withAction({ tool: 'clear', summary: 'clear' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/target/)] });
  });

  it('scroll_to(찾아서 스크롤): 대상 없이 찾을 글자와 방향을 가진다 — 녹화할 때 대상은 아직 화면에 없다', () => {
    const withAction = (a: Record<string, unknown>) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), actions: [a] });
    const good = { tool: 'scroll_to', text: '알림', direction: 'down', summary: 'scroll_to "알림" down' };
    expect(withAction(good)).toMatchObject({ ok: true });
    expect(withAction({ ...good, text: '' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/actions\[0\]\.text/)] });
    expect(withAction({ ...good, text: 'x'.repeat(CACHE_LIMITS.label + 1) })).toMatchObject({ ok: false, errors: [expect.stringMatching(/text/)] });
    expect(withAction({ ...good, direction: 'left' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/direction/)] });
    expect(withAction({ ...good, target: { role: 'list' } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/target/)] });
    expect(actionSummary({ tool: 'scroll_to', text: '알림', direction: 'down' })).toBe('scroll_to "알림" down');
    expect(actionSummary({ tool: 'type', target: { role: 'textbox' }, text: '입력값' })).toBe('type textbox'); // 입력 글자는 넣지 않는다
  });

  it('near(같은 행의 글자): 액션 대상에만, 글자와 1 이상의 단계. 요약에 드러난다', () => {
    const near = { label: '배', up: 1 };
    const withNear = (n: unknown) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), actions: [{ tool: 'tap', target: { role: 'button', label: '담기', near: n }, summary: 'tap' }] });
    expect(withNear(near)).toMatchObject({ ok: true });
    expect(withNear({ ...near, offset: -1 })).toMatchObject({ ok: true });
    for (const bad of [{ ...near, offset: 0 }, { ...near, offset: 7 }, { label: '', up: 1 }, { label: '배' }, { label: '배', up: 0 }, { label: '배', up: 1.5 }, { label: '배', up: 99 }, { ...near, ref: '@e1' }, '배']) expect(withNear(bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect(parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), end: { anchors: [{ role: 'text', label: 'x', near }] } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/anchors\[0\]\.near/)] });
    expect(actionSummary({ tool: 'tap', target: { role: 'button', label: '담기', near } })).toBe('tap button "담기" ("배" 옆)');
  });

  it('상한: 액션 수·글자 길이·anchor 수를 넘으면 거부한다', () => {
    const many = { ...structuredClone(SAMPLE_ENTRY), actions: Array.from({ length: CACHE_LIMITS.actions + 1 }, () => ({ tool: 'back', summary: 'back' })) };
    expect(parseCacheEntry(many)).toMatchObject({ ok: false, errors: [expect.stringMatching(/actions/)] });
    const long = structuredClone(SAMPLE_ENTRY); long.actions[1]!.text = 'x'.repeat(CACHE_LIMITS.text + 1);
    expect(parseCacheEntry(long)).toMatchObject({ ok: false, errors: [expect.stringMatching(/text/)] });
    const anchors = structuredClone(SAMPLE_ENTRY); anchors.end.anchors = Array.from({ length: CACHE_LIMITS.anchors + 1 }, (_, i) => ({ role: 'text', label: `a${i}` }));
    expect(parseCacheEntry(anchors)).toMatchObject({ ok: false, errors: [expect.stringMatching(/anchors/)] });
  });

  it('키는 64자 소문자 16진수(sha256)', () => {
    expect(CACHE_KEY.test('a'.repeat(64))).toBe(true);
    expect(CACHE_KEY.test('A'.repeat(64))).toBe(false);
    expect(CACHE_KEY.test('../'.padEnd(64, 'a'))).toBe(false);
  });
});

cacheStoreContractSuite('memory', () => createMemoryCacheStore(), SAMPLE_ENTRY);

describe('parseCacheEntry · gap(recording-cache 08)', () => {
  const withGap = (patch: Record<string, unknown>) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), end: { anchors: [] }, gap: { reason: 'minted-token' }, ...patch });

  it('gap 항목: 앞 액션이 있고 끝 anchor 가 비어 있으면 통과한다(재생은 앞 액션 뒤에 이어받는다)', () => {
    expect(withGap({})).toMatchObject({ ok: true });
    for (const reason of ['whole-node', 'minted-token', 'date', 'pixels', 'visual-target']) expect(withGap({ gap: { reason } })).toMatchObject({ ok: true });
  });

  it('닫힌 검사: 모르는 이유·모르는 필드·이유 없는 gap 을 거부한다', () => {
    expect(withGap({ gap: { reason: 'whatever' } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap\.reason/)] });
    expect(withGap({ gap: {} })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap\.reason/)] });
    expect(withGap({ gap: { reason: 'date', at: 2 } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap\.at/)] });
    expect(withGap({ gap: 'date' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap/)] });
  });

  it('gap 항목에 끝 anchor 가 있거나 앞 액션이 없으면 거부한다(끝까지 가지 않으므로 anchor 는 뜻이 없고, 앞 액션 없는 gap 은 재생할 것이 없다)', () => {
    expect(withGap({ end: structuredClone(SAMPLE_ENTRY).end })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap.*anchors/)] });
    expect(withGap({ actions: [] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap.*actions/)] });
  });
});

describe('parseCacheEntry · end.gone(recording-cache 09)', () => {
  const withEnd = (end: unknown) => parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), end });
  const anchors = structuredClone(SAMPLE_ENTRY).end.anchors;

  it('end.gone: 사라져야 할 노드의 기술자 목록은 통과하고, 없어도(옛 항목) 통과한다', () => {
    expect(withEnd({ anchors, gone: [{ role: 'button', label: '삭제' }, { role: 'textbox', placeholder: '검색' }] })).toMatchObject({ ok: true });
    expect(withEnd({ anchors })).toMatchObject({ ok: true });
    expect(withEnd({ anchors: [], gone: [{ role: 'dialog', label: '확인' }] })).toMatchObject({ ok: true }); // 삭제·닫기 스텝: 새로 나타난 것이 없다
  });

  it('닫힌 검사: 배열이 아니거나 기술자가 틀리거나 상한을 넘으면 거부하고, 모르는 end 필드는 여전히 거부한다', () => {
    expect(withEnd({ anchors, gone: 'x' })).toMatchObject({ ok: false, errors: [expect.stringMatching(/end\.gone/)] });
    expect(withEnd({ anchors, gone: [{ role: '' }] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/end\.gone\[0\]\.role/)] });
    expect(withEnd({ anchors, gone: [{ role: 'button', ref: '@e1' }] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/end\.gone\[0\]\.ref/)] });
    expect(withEnd({ anchors, gone: Array.from({ length: CACHE_LIMITS.anchors + 1 }, () => ({ role: 'button', label: 'x' })) })).toMatchObject({ ok: false, errors: [expect.stringMatching(/end\.gone/)] });
    expect(withEnd({ anchors, extra: 1 })).toMatchObject({ ok: false, errors: [expect.stringMatching(/end\.extra/)] });
  });

  it('gap 항목에는 gone 도 없어야 한다(끝까지 가지 않는다)', () => {
    expect(parseCacheEntry({ ...structuredClone(SAMPLE_ENTRY), end: { anchors: [], gone: [{ role: 'button', label: '삭제' }] }, gap: { reason: 'date' } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/gap.*gone/)] });
  });
});

// 녹화 편집(recording-edit 01): 찾기 정보 about(키를 만든 값)과 손으로 고친 이력 edits. 둘 다 없어도 된다(옛 항목·노드의 새 녹화)
describe('parseCacheEntry · about·edits', () => {
  const about = { testId: '로그인', engine: 'mobile', app: 'com.app', instruction: '로그인 버튼을 누른다', callIndex: 0 };
  const edit = { at: '2026-11-29T01:00:00.000Z', by: 'qa-kim', reason: '버튼 문구가 바뀜' };
  const with_ = (patch: Record<string, unknown>) => ({ ...structuredClone(SAMPLE_ENTRY), ...patch });
  it('about·edits 가 있는 항목은 통과', () => {
    expect(parseCacheEntry(with_({ about, edits: [edit] }))).toMatchObject({ ok: true, value: { about, edits: [edit] } });
  });
  it('닫힌 검사: about 의 모르는 필드·빠진 필드·음수 callIndex, edits 의 모르는 필드·빈 사유·상한(20) 초과를 거부', () => {
    const errs = (patch: Record<string, unknown>) => { const r = parseCacheEntry(with_(patch)); return r.ok ? [] : r.errors; };
    expect(errs({ about: { ...about, extra: 1 } })).toEqual([expect.stringMatching(/about\.extra/)]);
    expect(errs({ about: { ...about, testId: undefined } })).toEqual([expect.stringMatching(/about\.testId/)]);
    expect(errs({ about: { ...about, callIndex: -1 } })).toEqual([expect.stringMatching(/about\.callIndex/)]);
    expect(errs({ edits: [{ ...edit, extra: 1 }] })).toEqual([expect.stringMatching(/edits\[0\]\.extra/)]);
    expect(errs({ edits: [{ ...edit, reason: '' }] })).toEqual([expect.stringMatching(/edits\[0\]\.reason/)]);
    expect(errs({ edits: Array.from({ length: CACHE_LIMITS.edits + 1 }, () => edit) })).toEqual([expect.stringMatching(/edits/)]);
  });
});
