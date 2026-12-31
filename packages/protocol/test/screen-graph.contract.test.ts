// 화면 그래프 형식(spec 0007): 탐색·테스트 내보내기·그래프 화면이 같은 파일을 읽는다.
import { describe, expect, it } from 'vitest';
import { GRAPH_ID, hasAnyTag, isGuess, OUTSIDE_APP, parseScreenGraph, SCREEN_GRAPH_SCHEMA, screenOfTest, screenTestTags, type ScreenGraph } from '../src/index.ts';

const graph = (): ScreenGraph => ({
  schema: SCREEN_GRAPH_SCHEMA, app: { platform: 'android', name: '예시', id: 'com.example.a' }, root: 's1', steps: 3,
  screens: [
    {
      id: 's1', title: '홈', titles: ['홈'], location: 'com.example.a.Main', size: { width: 1080, height: 2340 }, depth: 0, visits: 2, screenshot: 'screens/s1.png', fingerprints: ['aa'], selections: [['홈']], firstSeen: 1,
      elements: [{ key: 'q', role: 'textbox', testId: 'q', rect: { x: 0, y: 0, width: 10, height: 10 }, states: { secure: true }, does: ['tap', 'type'], find: { testId: 'q' } }],
      actions: [{ id: 'type:q', tool: 'type', label: '넣기', element: 'q', find: { testId: 'q' }, text: '가' }, { id: 'tap:go', tool: 'tap', label: '가기', find: { text: '가기', exact: true, nth: 1 } }, { id: 'back', tool: 'back', label: 'back' }],
      tried: ['type:q', 'back'],
    },
    { id: 's2', title: '', depth: 1, visits: 1, fingerprints: [], elements: [], actions: [], tried: [] },
  ],
  moves: [{ from: 's1', to: 's2', action: 'tap:go', count: 1 }, { from: 's1', to: OUTSIDE_APP, action: 'back', count: 1 }],
  history: [{ launch: true, reset: true, arrived: 's1' }, { from: 's1', action: 'back', arrived: OUTSIDE_APP }, { from: OUTSIDE_APP, action: 'back', arrived: '' }],
});
const errorsAfter = (edit: (g: any) => void): string[] => { const g = graph(); edit(g); const r = parseScreenGraph(g); return r.ok ? [] : r.errors; };

describe('화면 그래프 계약', () => {
  it('올바른 그래프는 JSON 을 거쳐도 그대로 읽힌다', () => {
    expect(parseScreenGraph(JSON.parse(JSON.stringify(graph())))).toEqual({ ok: true, value: graph() });
  });

  it.each<[string, (g: any) => void, RegExp]>([
    ['다른 판', (g) => { g.schema = 'sg-2'; }, /schema/],
    ['모르는 필드', (g) => { g.screens[0].note = 'x'; }, /note: 모르는 필드/],
    ['없는 시작 화면', (g) => { g.root = 's9'; }, /root: 없는 화면/],
    ['같은 화면 id 둘', (g) => { g.screens[1].id = 's1'; }, /같은 id 가 둘/],
    ['파일 이름으로 쓸 수 없는 화면 id', (g) => { g.screens[1].id = '../s2'; }, /id: 영문/],
    ['앱 밖을 뜻하는 화면 id', (g) => { g.screens[1].id = OUTSIDE_APP; }, /id: 영문/],
    ['없는 화면으로 간 이동', (g) => { g.moves[0].to = 's9'; }, /moves\[0\]\.to: 없는 화면/],
    ['없는 조작으로 간 이동', (g) => { g.moves[0].action = 'tap:x'; }, /moves\[0\]\.action: s1 에 없는 조작/],
    ['없는 조작을 해 봤다는 기록', (g) => { g.screens[0].tried = ['tap:x']; }, /tried: 없는 조작/],
    ['기록 속 없는 조작', (g) => { g.history[1].action = 'tap:x'; }, /history\[1\]\.action/],
    ['앱 밖에서 한 다른 조작', (g) => { g.history[2].action = 'tap:x'; }, /앱 밖에서는 back 뿐/],
    ['폴더 밖 스크린샷', (g) => { g.screens[0].screenshot = 'screens/../../etc/passwd'; }, /screenshot/],
    ['절대 경로 스크린샷', (g) => { g.screens[0].screenshot = '/etc/passwd'; }, /screenshot/],
    ['비밀번호 칸의 글자', (g) => { g.screens[0].elements[0].text = 'hunter2'; }, /secure 요소의 글자/],
    ['넣을 글자 없는 type', (g) => { delete g.screens[0].actions[0].text; }, /text: type 에만/],
    ['정규식 질의(JSON 에 담기지 않음)', (g) => { g.screens[0].elements[0].find = { text: {} }; }, /find\.text/],
    ['조건 없는 질의', (g) => { g.screens[0].elements[0].find = { nth: 1 }; }, /하나는 있어야 함/],
    ['ref 가 든 요소', (g) => { g.screens[0].elements[0].ref = '@1'; }, /ref: 모르는 필드/],
  ])('%s 는 거부한다', (_n, edit, want) => { expect(errorsAfter(edit).join('\n')).toMatch(want); });

  it('만난 오류와, 이어서 하는 데 쓰는 표시를 담는다', () => {
    const g = graph();
    g.screens[1]!.like = 's1';
    g.screens[0]!.outOfReach = true;
    g.problems = [
      { kind: 'crash', by: 'record', from: 's1', action: 'tap:go', summary: 'java.lang.IllegalStateException: 빈 목록', log: 'logs/p1.txt', count: 2 },
      { kind: 'anr', by: 'dialog', summary: '예시가 응답하지 않음', count: 1 },
      { kind: 'error-screen', by: 'words', from: 's1', action: 'tap:go', screen: 's2', summary: '문제가 발생했습니다', count: 1 },
      { kind: 'blank', by: 'empty', from: 's1', action: 'tap:go', screen: 's2', summary: '보이는 것이 거의 없음', count: 1 },
      { kind: 'log-error', by: 'log', from: 's1', action: 'tap:go', screen: 's2', summary: 'HTTP 500 /orders', log: 'logs/p5.txt', count: 3 },
      { kind: 'log-error', by: 'log', summary: 'java.io.IOException', count: 1 },
    ];
    expect(g.problems!.map(isGuess)).toEqual([false, false, true, true, true, true]);
    expect(parseScreenGraph(JSON.parse(JSON.stringify(g)))).toEqual({ ok: true, value: g });
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['모르는 종류', { kind: 'slow' }, /kind/], ['모르는 근거', { by: 'model' }, /by/], ['없는 화면에서', { from: 's9' }, /from: 없는 화면/], ['없는 조작', { from: 's1', action: 'tap:x' }, /없는 조작/],
    ['화면 없이 조작만', { from: undefined, action: 'tap:go' }, /없는 조작/], ['화면 없는 오류 화면', { kind: 'error-screen' }, /screen/], ['화면이 적힌 크래시', { screen: 's1' }, /screen/], ['화면 없는 빈 화면', { kind: 'blank', by: 'empty' }, /screen/], ['근거가 맞지 않는 종류', { by: 'words' }, /by: crash 의 근거가 아님/], ['없는 화면의 로그 오류', { kind: 'log-error', by: 'log', screen: 's9' }, /screen/],
    ['빈 사유', { summary: '' }, /summary/], ['폴더 밖의 기록', { log: '../../etc/passwd' }, /log/], ['0번 난 오류', { count: 0 }, /count/], ['모르는 필드', { at: 1 }, /at: 모르는 필드/],
  ])('오류 기록: %s 은 거부한다', (_n, over, want) => {
    expect(errorsAfter((g) => { g.problems = [{ kind: 'crash', by: 'record', from: 's1', action: 'tap:go', summary: '죽음', count: 1, ...over }]; }).join('\n')).toMatch(want);
  });
  it.each<[string, (g: any) => void, RegExp]>([
    ['없는 화면을 닮은 화면', (g) => { g.screens[1].like = 's9'; }, /like/], ['자기를 닮은 화면', (g) => { g.screens[1].like = 's2'; }, /like/], ['거짓인 갈 수 없음', (g) => { g.screens[1].outOfReach = false; }, /outOfReach/],
  ])('%s 은 거부한다', (_n, edit, want) => { expect(errorsAfter(edit).join('\n')).toMatch(want); });

  it.each([null, [], 'x', {}])('객체가 아니거나 빈 것은 거부한다: %j', (v) => { expect(parseScreenGraph(v).ok).toBe(false); });
});

// 만든 테스트의 결과를 그래프의 화면에 붙이는 약속: 이벤트에는 테스트 이름(testId)만 실리므로 이름의 태그가 그래프와 화면을 함께 말한다(spec 0009)
describe('화면별 테스트의 태그', () => {
  it('쓴 태그를 그대로 읽는다', () => {
    const testId = `화면 홈 ${screenTestTags('0123456789ab', 's1')}`;
    expect(screenOfTest(testId)).toEqual({ graphId: '0123456789ab', screen: 's1' });
    expect(screenOfTest(`묶음 > ${testId}`)).toEqual({ graphId: '0123456789ab', screen: 's1' });
    expect(hasAnyTag(testId, ['screen-s1'])).toBe(true);
  });

  it.each(['화면 홈', '화면 홈 @screen-s1', '화면 홈 @graph-0123456789ab', '화면 홈 @screen-s1 @graph-xyz', '화면 홈 @screen-../s1 @graph-0123456789ab', '메일 a@screen-s1 b@graph-0123456789ab'])('둘 다 없거나 모양이 다르면 화면별 테스트가 아니다: %s', (t) => { expect(screenOfTest(t)).toBeUndefined(); });

  it('그래프 id 는 폴더 이름으로 쓸 수 있는 모양뿐', () => {
    expect(GRAPH_ID.test('0123456789ab')).toBe(true);
    for (const bad of ['', '..', '0123456789AB', '0123456789abc', '0123456789a/']) expect(GRAPH_ID.test(bad), bad).toBe(false);
  });
});
