// @vitest-environment node
// 같은 이름의 버튼을 행의 글자로 가르기(mobai-adoption 03)를 실제 접근성 트리로: 마크업마다 행 묶음이 남는지가 달라 페이크 트리로는 모른다.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { findNear, isNear, locateInTree } from '@sinclair/protocol';
import { createWebEngine, findBrowser } from '../src/index.ts';

const FRUIT = ['사과', '배', '귤'];
const rows = (f: (name: string) => string): string => FRUIT.map(f).join('');
const LAYOUTS: Array<[string, string]> = [
  ['ul/li', `<ul>${rows((n) => `<li><span>${n}</span><button>담기</button></li>`)}</ul>`],
  ['div(행이 트리에 남지 않는다)', rows((n) => `<div style="display:flex"><p>${n}</p><button>담기</button></div>`)],
  ['table', `<table>${rows((n) => `<tr><td>${n}</td><td><button>담기</button></td></tr>`)}</table>`],
  ['article', rows((n) => `<article><h3>${n}</h3><button>담기</button></article>`)],
];
const url = (body: string): string => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><body>${body}</body></html>`)}`;

describe.skipIf(!findBrowser(process.env))('engine-web near', () => {
  let engine: Awaited<ReturnType<typeof createWebEngine>>;
  beforeAll(async () => { engine = await createWebEngine({ startUrl: url('') }); }, 30_000);
  afterAll(async () => { await engine?.dispose(); });

  it.each(LAYOUTS)('%s: 목표에 나온 이름의 버튼 하나로 정해진다', async (_, body) => {
    await engine.session.open(url(body));
    const { root } = await engine.observe();
    const buttons = locateInTree(root, { role: 'button', name: '담기' }).map((n) => n.ref);
    expect(buttons).toHaveLength(3);
    const near = findNear(root, buttons[1]!, [buttons[0]!, buttons[2]!], { prefer: (l) => '배를 담는다'.includes(l) });
    expect(near).toMatchObject({ label: '배' });
    expect(buttons.filter((b) => isNear(root, b, near!))).toEqual([buttons[1]]);
  }, 30_000);
});
