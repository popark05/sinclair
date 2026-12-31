import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelConfigError, type JudgeRequest, type StepExecutor } from '@sinclair/agent';
import { EngineError, parseScreenGraph, type ScreenGraph, type SettledAction, type SettledScreen } from '@sinclair/protocol';
import { ButtonApp } from '@sinclair/explorer/testing';
import type { RunArgs } from '../src/args.ts';
import type { EngineHandle } from '../src/engines.ts';
import { graphExplore, type GraphExploreDeps } from '../src/graph-explore.ts';
import { graphTests } from '../src/graph-tests.ts';
import { main } from '../src/main.ts';

let dir: string, out: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-explore-')); out = path.join(dir, 'result'); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

const APP = ['--engine', 'fake', '--app', 'com.example.app'];
async function go(args: string[], deps: GraphExploreDeps & { app?: ButtonApp } = {}) {
  const lines: string[] = [], opened: RunArgs[] = [], dispose = vi.fn(async () => {});
  const app = deps.app ?? new ButtonApp();
  const createEngine = async (a: RunArgs): Promise<EngineHandle> => { opened.push(a); return { engine: app, dispose }; };
  const code = await graphExplore(['--out', out, ...args], {}, { createEngine, settleMs: 0, log: (l) => lines.push(l), ...deps });
  return { code, log: lines.join('\n'), opened, dispose, app };
}
const saved = (): ScreenGraph => { const r = parseScreenGraph(JSON.parse(fs.readFileSync(path.join(out, 'graph.json'), 'utf8'))); if (!r.ok) throw new Error(r.errors.join('; ')); return r.value; };
const settings = (value: unknown): string[] => { const f = path.join(dir, 'app.json'); fs.writeFileSync(f, JSON.stringify(value)); return ['--settings', f]; };

describe('sinclair-agent graph-explore', () => {
  it('앱을 다 돌고 그래프와 화면 그림을 남긴다. 그 그래프로 화면별 테스트가 나온다', async () => {
    const r = await go(APP);
    expect(r).toMatchObject({ code: 0, log: expect.stringContaining('화면 8개') });
    expect(r.opened[0]).toMatchObject({ engine: 'fake', app: 'com.example.app' });
    expect(r.dispose).toHaveBeenCalledOnce();
    expect(r.app.sessionCalls).not.toContain('reset'); // 데이터는 시켜야 지운다
    const g = saved();
    expect(g.app).toEqual({ platform: 'android', id: 'com.example.app' });
    expect(fs.readdirSync(out).sort()).toEqual(['graph.json', 'screens']);
    for (const s of g.screens) expect(fs.statSync(path.join(out, s.screenshot!)).size).toBeGreaterThan(0);
    expect(await graphTests(['--graph', out, '--out', path.join(dir, 'tests')], {}, () => {})).toBe(0);
    expect(fs.readdirSync(path.join(dir, 'tests'))).toHaveLength(8);
  });

  it('조작 수 상한과 앱 설정, 데이터 지우기', async () => {
    const r = await go([...APP, '--steps', '3', '--reset', 'on', ...settings({ name: '예시 앱', avoid: ['Settings'] })]);
    expect(r).toMatchObject({ code: 0, log: expect.stringContaining('조작 수를 다 씀') });
    const g = saved();
    expect(g.steps).toBe(3);
    expect(g.app.name).toBe('예시 앱');
    expect(g.screens.flatMap((s) => s.actions.map((a) => a.label)).join()).not.toContain('Settings');
    expect(r.app.sessionCalls[0]).toBe('reset');
  });

  it('--pace fast(기본)는 엔진의 act 를 쓰고 steady 는 쓰지 않는다. 끝에 조작 한 번의 시간을 알린다', async () => {
    class Acts extends ButtonApp {
      acts = 0;
      async act(what: SettledAction): Promise<SettledScreen> {
        this.acts++;
        const before = JSON.stringify(this.tree());
        if (what.action === 'tap') await this.perform(what.ref, 'tap'); else if (what.action === 'back') await this.session.back();
        return { ...(await this.observe({ foreground: true })), outcome: 'done', changed: JSON.stringify(this.tree()) !== before };
      }
    }
    const fast = new Acts();
    expect(await go(APP, { app: fast })).toMatchObject({ code: 0, log: expect.stringMatching(/조작 한 번에 [\d.]+초 · 앱 띄우기 \d+번 · 화면이 멎기를 더 기다린 시간 \d+초 · 한 번에 조작하고 보기 \d+번/) });
    expect(fast.acts).toBeGreaterThan(0);
    fs.rmSync(out, { recursive: true });
    const steady = new Acts();
    expect((await go([...APP, '--pace', 'steady'], { app: steady })).log).toContain('예전 방식');
    expect(steady.acts).toBe(0);
  });

  it('이미 결과가 있는 폴더는 덮어쓰지 않는다', async () => {
    await go(APP);
    const before = fs.readFileSync(path.join(out, 'graph.json'));
    await expect(go(APP)).rejects.toThrow('이미 탐색 결과가 있음');
    expect(fs.readFileSync(path.join(out, 'graph.json'))).toEqual(before);
  });

  it('--resume on: 있는 지도에 이어서 하고, 없으면 새로 만든다. 다 돌 때까지 되풀이할 수 있다', async () => {
    const app = new ButtonApp();
    const first = await go([...APP, '--resume', 'on', '--steps', '10'], { app });
    expect(first).toMatchObject({ code: 0, log: expect.stringMatching(/해 보지 않은 조작 \d+개\. --resume on 으로 이어서/) });
    expect(first.log).not.toContain('이어서 10번');
    const shots = fs.readdirSync(path.join(out, 'screens')).length;
    const second = await go([...APP, '--resume', 'on', '--steps', '10'], { app });
    expect(second.log).toMatch(/이어서 10번 함: 화면 \d → \d개, 해 보지 않은 조작 \d+ → \d+개/);
    expect(saved().steps).toBe(20);
    const last = await go([...APP, '--resume', 'on'], { app });
    expect(last.log).toContain('갈 수 있는 곳을 다 돎');
    expect(saved().screens).toHaveLength(8);
    expect(fs.readdirSync(path.join(out, 'screens')).length).toBeGreaterThan(shots);
    for (const s of saved().screens) expect(fs.existsSync(path.join(out, s.screenshot!))).toBe(true);
  });

  it('--resume on: 다른 앱의 지도나 깨진 지도면 기기를 열기 전에 멈추고 그대로 둔다', async () => {
    await go([...APP, '--steps', '3']);
    const file = path.join(out, 'graph.json'), before = fs.readFileSync(file);
    const createEngine = vi.fn();
    await expect(go(['--engine', 'fake', '--app', 'com.example.other', '--resume', 'on'], { createEngine })).rejects.toThrow('이어서 할 수 없음: 다른 앱의 화면 흐름');
    expect(fs.readFileSync(file)).toEqual(before);
    fs.writeFileSync(file, '{');
    await expect(go([...APP, '--resume', 'on'], { createEngine })).rejects.toThrow('이어서 할 지도를 읽지 못함');
    expect(createEngine).not.toHaveBeenCalled();
  });

  it('만난 오류를 버튼과 함께 알린다', async () => {
    const r = await go(APP, { app: new ButtonApp({ home: ['홈', [['주문 내역', 'broken']]], broken: ['문제가 발생했습니다', [['다시 시도', null]]] }, 'home', false) });
    expect(r.log).toContain("오류로 보이는 화면(짐작): s1 홈 에서 '주문 내역' — 문제가 발생했습니다");
  });

  it('신호를 받으면 지금 조작까지만 하고 5, 그때까지의 그래프가 남는다', async () => {
    const stop = new AbortController();
    class Stops extends ButtonApp { override tapped(n: Parameters<ButtonApp['tapped']>[0]): void { super.tapped(n); stop.abort(); } }
    const r = await go(APP, { app: new Stops(), signal: stop.signal });
    expect(r.code).toBe(5);
    expect(saved().steps).toBe(1);
    expect(r.dispose).toHaveBeenCalledOnce();
  });

  it('기기가 없으면 2, 도중에 끊기면 그때까지의 그래프를 두고 2', async () => {
    const none = await go(APP, { createEngine: async () => { throw new Error('꽂힌 기기가 없음'); } });
    expect(none).toMatchObject({ code: 2, log: expect.stringContaining('꽂힌 기기가 없음') });
    expect(fs.existsSync(out)).toBe(false);
    let taps = 0;
    class Lost extends ButtonApp { override async observe(o?: Parameters<ButtonApp['observe']>[0]) { if (taps > 1) throw new EngineError('device-unavailable', '기기가 빠짐'); return super.observe(o); } override tapped(n: Parameters<ButtonApp['tapped']>[0]): void { taps++; super.tapped(n); } }
    const lost = await go(APP, { app: new Lost() });
    expect(lost).toMatchObject({ code: 2, log: expect.stringContaining('기기가 빠짐') });
    expect(saved().steps).toBeGreaterThan(0);
    expect(lost.dispose).toHaveBeenCalledOnce();
  });

  it('--chooser model: 번호로 고르고, 개인정보를 가리고 그림 없이 묻고, 토큰을 센다', async () => {
    const asked: JudgeRequest[] = [];
    const executor: StepExecutor = {
      next: () => { throw new Error('쓰지 않음'); },
      judge: async (q) => { asked.push(q); return { answer: { action: 1, reason: '처음 것' }, usage: { inputTokens: 100, outputTokens: 5 } }; },
    };
    const app = new ButtonApp({ home: ['help@example.com', [['Next', 'two'], ['More', null]]], two: ['Two', []] });
    const r = await go([...APP, '--chooser', 'model'], { app, agent: { executor } });
    expect(r.code).toBe(0);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0]).toMatchObject({ kind: 'extract', observation: expect.stringContaining('Next') });
    expect(asked[0]!.pixels).toBeUndefined();
    expect(JSON.stringify(asked)).not.toContain('help@example.com');
    expect(r.log).toContain(`모델 ${asked.length}회 · 토큰 ${asked.length * 100}+${asked.length * 5}`);
  });

  it('--chooser model: 키가 틀리면 규칙으로 넘어가지 않고 설정 오류. 같은 폴더로 다시 돌릴 수 있다', async () => {
    const executor: StepExecutor = { next: () => { throw new Error('쓰지 않음'); }, judge: async () => { throw new ModelConfigError('키가 틀림'); } };
    await expect(go([...APP, '--chooser', 'model'], { agent: { executor } })).rejects.toThrow(ModelConfigError);
    expect((await go(APP)).code).toBe(0);
  });

  it('잘못된 옵션은 기기를 열기 전에 설정 오류(3)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = (name: string, text: string): string => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
    const bad = [
      [], ['--engine', 'mobile'], ['--app', 'a', '--ios-app', 'b'], ['--engine', 'web'], ['--engine', 'web', '--app', 'com.example.app'], ['--engine', 'web', '--app', 'http://127.0.0.1/', '--web-view', 'phone'],
      [...APP, '--steps', '0'], [...APP, '--steps', 'many'], [...APP, '--reset', 'yes'], [...APP, '--resume', 'yes'], [...APP, '--chooser', 'coin'], [...APP, '--pace', 'fastest'],
      [...APP, '--settings', path.join(dir, 'none.json')], [...APP, '--settings', file('a.json', '[]')], [...APP, '--settings', file('b.json', '{"avoids":["Pay"]}')], [...APP, '--settings', file('c.json', '{"avoid":"Pay"}')],
    ];
    for (const args of bad) expect([args, await main(['graph-explore', '--out', out, ...args], {})]).toEqual([args, 3]);
    expect(await main(['graph-explore', ...APP], {})).toBe(3); // --out 없음
    expect(error).toHaveBeenCalledTimes(bad.length + 1);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('도움말에 실제 옵션이 있다', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await main(['graph-explore', '--help'], {})).toBe(0);
    for (const o of ['--out', '--resume', '--steps', '--web-view', '--settings', '--reset']) expect(String(write.mock.calls[0]![0])).toContain(o);
  });
});
