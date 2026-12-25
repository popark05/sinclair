// @vitest-environment node
// 이름 없는 컨트롤 점검(mobai-adoption 06)의 전제: 실제 접근성 트리에서 아이콘 버튼은 이름이 비고, aria-label·title·alt·label 은 이름으로 온다.
import { describe, it, expect } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { createWebEngine, findBrowser } from '../src/index.ts';

const url = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="ko"><body>
<button><svg width="20" height="20"></svg></button><button aria-label="검색"><svg width="20" height="20"></svg></button><button title="설정"><svg width="20" height="20"></svg></button>
<a href="#"><img alt="홈" src="data:,"></a><label><input type="checkbox"> 동의</label><input type="checkbox"></body></html>`)}`;

describe.skipIf(!findBrowser(process.env))('engine-web 컨트롤 이름', () => {
  it('이름 없는 것은 아이콘 버튼과 라벨 없는 체크박스뿐', async () => {
    const engine = await createWebEngine({ startUrl: url });
    try {
      await engine.session.open(url);
      const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];
      const controls = all((await engine.observe()).root).filter((n) => ['button', 'link', 'checkbox'].includes(n.role));
      const named = (n: SemanticNode): boolean => !!(n.name || n.text) || (n.children ?? []).some(named);
      expect(controls.map((n) => `${n.role}:${named(n)}`)).toEqual(['button:false', 'button:true', 'button:true', 'link:true', 'checkbox:true', 'checkbox:false']);
    } finally { await engine.dispose(); }
  }, 30_000);
});
