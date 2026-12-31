// iPhone 에서 만든 테스트가 틀린 까닭 둘(실기 iOS 27, Apple 의 팁 앱): 화면 키보드에도 있는 이름, 누르면 이름이 바뀌는 버튼. 화면은 지어낸 것이다.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runTests } from '@sinclair/runner';
import { screenOfTest, type GraphElement, type GraphScreen, type ScreenGraph, type SemanticNode } from '@sinclair/protocol';
import { FakeEngine } from '@sinclair/protocol/testing';
import { renamedOf } from '../src/path.ts';
import { screenTests } from '../src/index.ts';

const el = (role: string, name: string, testId = ''): GraphElement => ({ key: `${testId}|${role}|${name}`, role, name, ...(testId ? { testId } : {}), does: [role === 'textbox' ? 'type' : 'tap'], find: testId ? { testId } : { role, name, exact: true } });
const tap = (e: GraphElement) => ({ id: `tap:${e.key}`, tool: 'tap' as const, label: e.name!, element: e.key, find: e.find! });
const SAVE = el('button', '저장', 'tip.save'), SAVED = el('button', '저장 취소', 'tip.save');
const SEARCH = el('button', '찾아보기'), OPEN = el('button', '첫 번째 도움말'), SHARE = el('button', '공유', 'tip.share');
const FIELD = el('textbox', '검색'), DICTATE = el('button', '받아쓰기', 'Dictate'), CLOSE = el('button', '닫기');
const scr = (id: string, title: string, elements: GraphElement[], more: GraphElement[] = []): GraphScreen => ({
  id, title, depth: 0, visits: 1, fingerprints: [id], elements: elements.map((e, i) => ({ ...e, rect: { x: 0, y: i * 60, width: 90, height: 40 } })), actions: [...elements, ...more].filter((e) => e.role === 'button').map(tap), tried: [],
});
/** 도움말의 저장을 누르고(이름이 바뀐다) 다시 눌러 본 기록 */
const recorded = (platform: 'ios' | 'android' = 'ios'): ScreenGraph => ({
  schema: 'sg-1', app: { platform, id: 'com.example.tips' }, root: 's1', steps: 4,
  screens: [scr('s1', '홈', [OPEN, SEARCH]), scr('s2', '도움말', [SHARE, SAVE], [SAVED]), scr('s3', '찾기', [FIELD, DICTATE, CLOSE])],
  moves: [{ from: 's1', to: 's2', action: tap(OPEN).id, count: 1 }, { from: 's1', to: 's3', action: tap(SEARCH).id, count: 1 }],
  history: [{ launch: true, reset: false, arrived: 's1' }, { from: 's1', action: tap(OPEN).id, arrived: 's2' }, { from: 's2', action: tap(SAVE).id, arrived: 's2' }, { from: 's2', action: tap(SAVED).id, arrived: 's2' }],
});

/** 저장을 눌렀더니 다른 화면(s4)으로 기록된 것. 실기에서는 도움말 여럿이 한 화면으로 묶여 그렇게 됐다 */
const savedElsewhere = (): ScreenGraph => {
  const g = recorded();
  g.screens.push(scr('s4', '도움말 모음', [SHARE, SAVE], [SAVED]));
  g.moves.push({ from: 's2', to: 's4', action: tap(SAVE).id, count: 1 });
  g.history.push({ from: 's2', action: tap(SAVE).id, arrived: 's4' });
  return g;
};

/** 저장한 것은 앱을 다시 띄워도 남고, 찾기를 열면 화면 키보드가 함께 트리에 온다 */
class TipsApp extends FakeEngine {
  at = 's1';
  presses = 0;
  constructor(readonly app: { saved?: boolean; save?: string; dictate?: string; /** 저장이 고장 난 앱 */ stuck?: boolean } = {}) {
    super({ root: { ref: '@', role: 'root' }, onTap: (n) => {
      if (n.testId === SAVE.testId) { this.presses++; if (!app.stuck) app.saved = !app.saved; }
      this.at = n.name === OPEN.name ? 's2' : n.name === SEARCH.name ? 's3' : this.at;
      return this.tree();
    } });
    Object.assign(this.session, { restart: async () => { this.at = 's1'; this.setRoot(this.tree()); } });
  }
  tree(): SemanticNode {
    const { saved, save = SAVE.name, dictate = DICTATE.name } = this.app;
    const node = (e: GraphElement, name = e.name): SemanticNode => ({ ref: e.key, role: e.role, name: name!, ...(e.testId ? { testId: e.testId } : {}) });
    const keyboard: SemanticNode = { ref: 'kb', role: 'group', children: [...'ㅂㅈㄷㄱㅅ', '받아쓰기'].map((name, i) => ({ ref: `k${i}`, role: 'button', name, ...(name === '받아쓰기' ? { testId: 'dictation' } : {}) })) };
    return { ref: '@', role: 'root', children: this.at === 's1' ? [OPEN, SEARCH].map((e) => node(e)) : this.at === 's2' ? [node(SHARE), ...(save ? [node(SAVE, saved ? SAVED.name : save)] : [])] : [node(FIELD), ...(dictate ? [node(DICTATE, dictate)] : []), node(CLOSE), keyboard] };
  }
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-ios-names-'));
  fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
  fs.symlinkSync(fileURLToPath(new URL('../../runner', import.meta.url)), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
/** 만든 테스트를 돌려 실패한 화면들 */
async function failed(app: ConstructorParameters<typeof TipsApp>[0] | TipsApp, graph = recorded()): Promise<string[]> {
  const files = screenTests(graph).tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
  const report = await runTests(files, { engine: app instanceof TipsApp ? app : new TipsApp(app), timeoutMs: 200 });
  expect(report.tests).toHaveLength(graph.screens.length);
  return report.tests.filter((t) => t.result !== 'passed').map((t) => screenOfTest(t.name)!.screen);
}

describe('iPhone 에서 만든 화면별 테스트', () => {
  it('화면 키보드에 같은 이름의 키가 떠 있어도, 앞서 저장을 눌러 둔 뒤에도 통과한다', async () => {
    expect(await failed({})).toEqual([]);
    expect(await failed({ saved: true })).toEqual([]);
  });

  it('버튼이 없어진 것은 키보드에 같은 이름이 있어도 실패로 잡는다', async () => {
    expect(await failed({ dictate: '' })).toEqual(['s3']);
    expect(await failed({ save: '' })).toEqual(['s2']);
  });

  it('이름이 바뀌는 버튼은 눌러 본 기록으로만 안다: 한 화면에 하나뿐인 id 가 그 자리에서 다른 이름이 됐을 때', () => {
    expect([...renamedOf(recorded())].map(([k, v]) => [k, [...v]])).toEqual([['tip.save|button', ['저장', '저장 취소']]]);
    // 눌러 보지 않았거나, 같은 id 의 줄이 여럿인 목록이면 아니다
    const seen = recorded();
    expect(renamedOf({ ...seen, history: seen.history.slice(0, 2) }).size).toBe(0);
    seen.screens[1]!.elements.push(el('button', '다른 줄', 'tip.save'));
    expect(renamedOf(seen).size).toBe(0);
  });

  it('저장을 눌러 가는 화면은 저장된 채로 끝난다: 몇 번을 돌려도 도로 풀지 않는다', async () => {
    const app = new TipsApp();
    for (let i = 0; i < 3; i++) {
      expect(await failed(app, savedElsewhere())).toEqual([]);
      expect([app.app.saved, app.presses]).toEqual([true, 1]);
    }
  });

  it('저장을 눌러도 저장되지 않으면 실패로 잡는다', async () => {
    expect(await failed({ stuck: true }, savedElsewhere())).toEqual(['s4']);
    expect(await failed({ save: '보관' }, savedElsewhere())).toEqual(['s4']);
  });

  it('켜고 끄는 버튼으로 보지 않으면 그냥 누른다: 한쪽 이름만 눌러 봤거나, 간 화면에 그 버튼이 없을 때', () => {
    const code = (g: ScreenGraph): string => screenTests(g, { screens: ['s4'] }).tests[0]!.code;
    expect(code(savedElsewhere())).toContain('.count()) await');
    const once = savedElsewhere();
    once.history = once.history.filter((e) => 'launch' in e || e.action !== tap(SAVED).id);
    expect(code(once)).not.toContain('.count()');
    const gone = savedElsewhere();
    gone.screens[3] = scr('s4', '도움말 모음', [SHARE, CLOSE]);
    expect(code(gone)).not.toContain('.count()');
  });

  it('Android 와, 입력칸이 없는 iOS 화면의 확인은 그대로다', () => {
    const of = (g: ScreenGraph, id: string): string => screenTests(g, { screens: [id] }).tests[0]!.code;
    expect(of(recorded('android'), 's3')).not.toContain('toHaveCount');
    expect(of(recorded(), 's2')).toContain("expect(screen.getByRole('button', { name: '공유', exact: true })).toBeVisible()");
    expect(of(recorded(), 's3')).toContain("expect(screen.getByTestId('Dictate')).toBeVisible()");
  });
});
