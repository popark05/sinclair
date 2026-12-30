// 그래프 id: 내용의 해시. 테스트를 만든 노드와 그래프를 받은 서버가 서로 묻지 않고 같은 id 를 얻는다.
import { createHash } from 'node:crypto';
import type { ScreenGraph } from '@sinclair/protocol';

/** 필드 순서와 undefined 는 내용이 아니다(JSON 을 거치면 달라질 수 있다) */
const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical)
  : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, canonical(x)])) : v;

export const graphId = (graph: ScreenGraph): string => createHash('sha256').update(JSON.stringify(canonical(graph))).digest('hex').slice(0, 12);
