// 앱 노트(mobai-adoption T5): 사람이 써서 테스트와 함께 관리하는 앱별 지식을 act·탐색에 참고로 싣는다. 판정에는 싣지 않는다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loginScenario } from '@sinclair/protocol/testing';
import { APP_NOTES_MAX, createAppNotes, runAct, runExplore, scriptedExecutor, SecretBox, type ToolCall } from '../src/index.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-notes-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const done: ToolCall = { name: 'done', input: { summary: 's' } };

describe('createAppNotes', () => {
  it('앱 id 또는 웹 origin 의 호스트(:포트는 _포트)로 <이름>.md 를 읽는다', async () => {
    fs.writeFileSync(path.join(dir, 'com.example.shop.md'), '# 상점\n검색은 돋보기\n');
    fs.writeFileSync(path.join(dir, 'shop.test_8080.md'), '웹 상점');
    const notes = createAppNotes(dir);
    expect(await notes('com.example.shop')).toBe('# 상점\n검색은 돋보기');
    expect(await notes('http://shop.test:8080')).toBe('웹 상점');
    expect(await notes('com.example.other')).toBeUndefined();
  });
  it('앱을 모르면(iOS 트리에는 앱 id 가 없다) 기본 앱의 노트', async () => {
    fs.writeFileSync(path.join(dir, 'com.example.ios.md'), 'iOS 노트');
    expect(await createAppNotes(dir, { defaultApp: 'com.example.ios' })(undefined)).toBe('iOS 노트');
    expect(await createAppNotes(dir)(undefined)).toBeUndefined();
  });
  it('폴더 밖을 가리키는 앱 이름은 읽지 않고, 긴 노트는 앞부분만', async () => {
    fs.writeFileSync(path.join(dir, 'secret.md'), 'x');
    const inner = path.join(dir, 'notes'); fs.mkdirSync(inner);
    expect(await createAppNotes(inner)('../secret')).toBeUndefined();
    fs.writeFileSync(path.join(inner, 'big.md'), '가'.repeat(APP_NOTES_MAX * 2));
    const big = (await createAppNotes(inner)('big'))!;
    expect(big.length).toBeLessThan(APP_NOTES_MAX + 50);
    expect(big).toMatch(/생략/);
  });
});

describe('act·탐색에 싣기', () => {
  it('매 턴 요청에 노트가 있고 비밀값은 가려진다. 한 act 에서 한 번만 읽는다', async () => {
    let reads = 0;
    const secrets = new SecretBox(); secrets.add('PW', 'hunter2-long');
    const exec = scriptedExecutor([{ name: 'type', input: { ref: '@e2', text: 'qa' } }, done]);
    await runAct(loginScenario(), 'x', { executor: exec, secrets, appNotes: async () => { reads++; return '비밀번호는 hunter2-long'; } });
    expect(reads).toBe(1);
    expect(exec.requests.map((r) => r.appNotes)).toEqual(['비밀번호는 {{secret:PW}}', '비밀번호는 {{secret:PW}}']);
  });
  it('노트를 못 읽어도 act 는 계속하고, 없으면 싣지 않는다', async () => {
    const exec = scriptedExecutor([done]);
    expect((await runAct(loginScenario(), 'x', { executor: exec, appNotes: async () => { throw new Error('읽기 실패'); } })).ok).toBe(true);
    expect(exec.requests[0]).not.toHaveProperty('appNotes');
  });
  it('탐색에도 싣는다', async () => {
    const exec = scriptedExecutor([{ name: 'end_exploration', input: { assessment: '끝' } }]);
    await runExplore(loginScenario(), 'x', { executor: exec, budget: { maxTurns: 3, timeoutMs: 5000 }, appNotes: async () => '노트' });
    expect(exec.requests[0]!.appNotes).toBe('노트');
  });
});
