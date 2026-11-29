// 화면 위 노드 하이라이트(기기 패널의 선택 노드·트레이스의 조작한 노드) — 한 모양을 두 곳이 같이 쓴다. 굵기는 토큰(--border-width)의 두 배.
import type { CSSProperties } from 'react';

export const HIGHLIGHT_BOX: CSSProperties = {
  position: 'absolute', pointerEvents: 'none',
  border: 'calc(var(--border-width) * 2) solid var(--color-accent)',
  // 반투명: 테마의 muted 색은 다크에서 불투명이라 큰 노드가 화면을 가린다
  background: 'color-mix(in srgb, var(--color-accent) 12%, transparent)',
  borderRadius: 'var(--radius-1)',
};
