// 휴대폰 흉내에서 스냅샷 좌표를 보이는 자리로 옮기는 계산. 실제 Chromium 에서는 mobile.browser.test.ts 가 본다.
import { describe, expect, it } from 'vitest';
import { buildTree, seenArea } from '../src/tree.ts';
import { mobileUserAgent } from '../src/web-engine.ts';

const metrics = (clientWidth: number, v: { pageX?: number; pageY?: number; scale?: number } = {}) => ({ cssLayoutViewport: { clientWidth }, cssVisualViewport: { pageX: 0, pageY: 0, scale: 1, ...v } });
const doc = (width: number, button: number[]) => ({ nodes: { backendNodeId: [1, 2], attributes: [[], []] }, layout: { nodeIndex: [0, 1], bounds: [[0, 0, width, 2000], button] }, scrollOffsetY: 999 });
const rectOf = (d: ReturnType<typeof doc>, m: ReturnType<typeof metrics>, scale: number) => buildTree(
  [{ nodeId: 'r', role: { value: 'RootWebArea' }, childIds: ['b'], backendDOMNodeId: 1 }, { nodeId: 'b', parentId: 'r', role: { value: 'button' }, name: { value: '담기' }, backendDOMNodeId: 2 }],
  d, [], '', { width: 390, height: 844 }, seenArea(d, m, scale)).root.children![0]!.rect;

describe('휴대폰 흉내의 자리', () => {
  it('스크롤한 만큼 옮긴다', () => expect(rectOf(doc(390, [10, 1000, 100, 40]), metrics(390, { pageY: 300 }), 1)).toEqual({ x: 10, y: 700, width: 100, height: 40 }));
  it('스냅샷이 CSS px 이든 기기 픽셀이든 같은 자리다', () => {
    expect(rectOf(doc(390, [10, 1000, 100, 40]), metrics(390, { pageY: 300 }), 3)).toEqual({ x: 10, y: 700, width: 100, height: 40 });
    expect(rectOf(doc(1170, [30, 3000, 300, 120]), metrics(390, { pageY: 300 }), 3)).toEqual({ x: 10, y: 700, width: 100, height: 40 });
  });
  it('휴대폰에 맞추지 않은 페이지는 축소돼 보이는 자리다', () => expect(rectOf(doc(980, [98, 490, 196, 98]), metrics(980, { scale: 0.5 }), 1)).toEqual({ x: 49, y: 245, width: 98, height: 49 }));
  it('사용자 에이전트는 휴대폰 Chrome 이고 버전은 앞자리만', () => expect(mobileUserAgent('158.0.7710.2')).toContain('Chrome/158.0.0.0 Mobile Safari'));
});
