// @vitest-environment node
// 화면 그래프를 처음부터 끝까지(spec 0009 의 끝난 것으로 보는 기준): 노드가 올리고, 만든 테스트를 바뀐 앱에서 돌리고, Console 화면에 그 화면만 실패로 표시되는지.
// 러너는 테스트 파일을 Node 로 불러오므로 jsdom 환경에서 돌 수 없다: Node 환경에 화면만 손으로 얹는다.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
// @ts-expect-error jsdom 은 타입을 싣지 않는다(쓰는 곳이 여기뿐이라 @types 를 더하지 않는다)
import { JSDOM } from 'jsdom';
import { startControlPlane } from '@sinclair/control-plane';
import { EXIT, graphTests, graphUpload, runOnce } from '@sinclair/runner-agent';
import { readScreenGraph } from '@sinclair/screen-graph';
import { change, shop, ShopEngine, shopGraphText, type Shop } from '../../../packages/screen-graph/test/shop.ts';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://127.0.0.1/console/' }) as { window: Window & typeof globalThis };
for (const k of ['document', 'HTMLElement', 'HTMLIFrameElement', 'Element', 'Node', 'Event', 'PopStateEvent', 'MouseEvent', 'MutationObserver', 'getComputedStyle'] as const) vi.stubGlobal(k, window[k as keyof typeof window]);
vi.stubGlobal('window', window);
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const { cleanup, fireEvent, render, screen, within } = await import('@testing-library/react');
const { App } = await import('../src/App.tsx');
const { createApi } = await import('../src/api.ts');

const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('\n'));
const graph = read.value, orders = graph.screens.find((s) => s.title === '주문 내역')!.id;
const failedCards = () => [...document.querySelectorAll('.sg-result-failed')].map((c) => c.getAttribute('data-screen'));

it('올리기부터 화면까지: 문구 하나가 바뀐 앱에서 돌리면 그 화면만 실패로 표시되고, 고친 뒤 다시 돌리면 사라진다', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'unused' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinclair-graph-console-'));
  try {
    const url = `http://127.0.0.1:${cp.server.port}`, tests = path.join(dir, 'tests'), quiet = () => {};
    fs.mkdirSync(path.join(dir, 'screens'));
    fs.writeFileSync(path.join(dir, 'graph.json'), shopGraphText());
    for (const s of graph.screens) fs.writeFileSync(path.join(dir, s.screenshot!), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABXvMqOgAAAABJRU5ErkJggg==', 'base64'));
    // 사용자의 테스트 폴더처럼 리포 밖에 두고, `@sinclair/runner` 는 node_modules 링크로 준다
    fs.mkdirSync(path.join(dir, 'node_modules/@sinclair'), { recursive: true });
    fs.symlinkSync(path.resolve(import.meta.dirname, '../../../packages/runner'), path.join(dir, 'node_modules/@sinclair/runner'), 'dir');
    expect(await graphUpload(['--control-plane', url, '--graph', dir], {}, quiet)).toBe(EXIT.ok);
    expect(await graphTests(['--graph', dir, '--out', tests], {}, quiet)).toBe(EXIT.ok);
    const play = async (cycle: string, app: Shop): Promise<number> => {
      await fetch(`${url}/cycles`, { method: 'POST', body: JSON.stringify({ cycleId: cycle, build: cycle, targets: ['android'] }) });
      return runOnce({ controlPlane: url, cycle, target: 'android', tests, engine: 'fake', timeoutMs: 300, cache: 'off', trace: 'off', spool: path.join(dir, 'spool'), helperCache: path.join(dir, 'helper') }, { log: quiet, createEngine: async () => ({ engine: new ShopEngine(app), dispose: async () => {} }) });
    };
    const show = async (): Promise<void> => { cleanup(); window.history.replaceState({}, '', '/console/graphs'); render(<App api={createApi(url)} />); fireEvent.click(within(await screen.findByRole('table', { name: '화면 그래프' })).getByRole('link')); await screen.findByRole('toolbar'); };

    expect(await play('changed', change(shop(), 'orders', (n) => { if (n.text === '최근 주문이 없어요') n.text = '주문한 상품이 없어요'; }))).toBe(EXIT.testsFailed);
    await show();
    expect((await screen.findByLabelText('실패한 화면')).textContent).toBe('실패한 화면 1개: 주문 내역');
    expect(failedCards()).toEqual([orders]);
    expect(document.querySelectorAll('.sg-result-passed')).toHaveLength(9);
    expect(document.querySelectorAll('.sg-card img')).toHaveLength(10);

    expect(await play('fixed', shop())).toBe(EXIT.ok);
    await show();
    expect(await screen.findByText(/실패한 화면이 없음\(통과 10개/)).toBeTruthy();
    expect(failedCards()).toEqual([]);
  } finally { cleanup(); await cp.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
