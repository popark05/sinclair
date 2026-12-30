// 화면까지 가는 길과 지금 화면 알아보기(path.ts).
import { describe, expect, it } from 'vitest';
import type { ScreenGraph, SemanticNode } from '@sinclair/protocol';
import { pathTo, placesOf, readScreenGraph, restartScreen, routeTo } from '../src/index.ts';
import { flatTree } from '../src/find.ts';
import { shopGraphText } from './shop.ts';

const read = readScreenGraph(shopGraphText());
if (!read.ok) throw new Error(read.errors.join('\n'));
const graph: ScreenGraph = read.value;
const titled = (t: string) => graph.screens.find((s) => s.title === t)!;

describe('pathTo', () => {
  it('떠나는 화면을 바꿀 수 있고, 다시 띄우면 뜨는 화면은 기록에서 안다', () => {
    expect(restartScreen(graph)).toBe(titled('오늘의 상품').id);
    expect(restartScreen({ ...graph, history: graph.history.slice(0, 1) })).toBe(graph.root);
    const steps = (from?: string) => { const r = pathTo(graph, titled('내 정보').id, from ? { from } : {}); return r.ok ? r.path.steps.map((s) => s.label) : r.reason; };
    expect(steps()).toEqual(['여행', '요리', '운동', '완료', '내 정보']);
    expect(steps(restartScreen(graph))).toEqual(['내 정보']);
  });

  it('누르지 않을 버튼은 돌아가고, 돌아갈 길이 없으면 까닭을 말한다(이름 전체, 대소문자 무시)', () => {
    const g: ScreenGraph = { ...graph, screens: graph.screens.map((s) => ({ ...s, actions: s.actions.map((a) => (a.label === '내 정보' ? { ...a, label: 'My Page' } : a)) })) };
    const orders = titled('주문 내역').id, from = restartScreen(g);
    expect(pathTo(g, orders, { from, avoid: ['my'] }).ok).toBe(true);
    expect(pathTo(g, orders, { from, avoid: [' my page '] })).toMatchObject({ ok: false, reason: expect.stringContaining('누르지 않을 버튼') });
    // 미리 해 두는 조작(고르기)도 누르는 것이다
    expect(pathTo(graph, titled('오늘의 상품').id, { avoid: ['요리'] })).toEqual({ ok: false, reason: '누르지 않을 버튼을 눌러야만 갈 수 있음: 요리' });
    expect(routeTo(graph, orders)).toHaveLength(3);
  });
});

describe('placesOf', () => {
  const places = placesOf(graph);
  it('기록된 화면은 모두 자기 자신으로 알아본다', () => {
    for (const s of graph.screens) {
      const root = flatTree(s.elements);
      expect([places.nearest(root)?.id, places.isAt(root, s.id)], s.title).toEqual([s.id, true]);
      expect(graph.screens.filter((o) => places.isAt(root, o.id)).map((o) => o.title), s.title).toEqual([s.title]);
    }
  });
  it('요소 하나가 없어도 그 화면이고, 모르는 화면은 어느 것도 아니다', () => {
    for (const s of graph.screens.filter((x) => x.elements.length > 4)) for (let i = 0; i < s.elements.length; i++) expect(places.isAt(flatTree(s.elements.filter((_, j) => j !== i)), s.id), `${s.title} - ${s.elements[i]!.key}`).toBe(true);
    const unknown: SemanticNode = { ref: 'r', role: 'root', children: [{ ref: 'a', role: 'text', text: '처음 보는 화면' }] };
    expect(places.nearest(unknown)).toBeUndefined();
    expect(places.isAt(unknown, graph.root)).toBe(false);
  });
});
