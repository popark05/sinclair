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

/** 저장한 것은 앱을 다시 띄워도 남고, 찾기를 열면 화면 키보드가 함께 트리에 온다 */
class TipsApp extends FakeEngine {
  at = 's1';
  constructor(readonly app: { saved?: boolean; save?: string; dictate?: string } = {}) {
    super({ root: { ref: '@', role: 'root' }, onTap: (n) => { this.at = n.name === OPEN.name ? 's2' : n.name === SEARCH.name ? 's3' : this.at; return this.tree(); } });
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
async function failed(app: ConstructorParameters<typeof TipsApp>[0]): Promise<string[]> {
  const files = screenTests(recorded()).tests.map((t) => { const f = path.join(dir, t.file); fs.writeFileSync(f, t.code); return f; });
  const report = await runTests(files, { engine: new TipsApp(app), timeoutMs: 200 });
  expect(report.tests).toHaveLength(3);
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

  it('Android 와, 입력칸이 없는 iOS 화면의 확인은 그대로다', () => {
    const of = (g: ScreenGraph, id: string): string => screenTests(g, { screens: [id] }).tests[0]!.code;
    expect(of(recorded('android'), 's3')).not.toContain('toHaveCount');
    expect(of(recorded(), 's2')).toContain("expect(screen.getByRole('button', { name: '공유', exact: true })).toBeVisible()");
    expect(of(recorded(), 's3')).toContain("expect(screen.getByTestId('Dictate')).toBeVisible()");
  });
});
