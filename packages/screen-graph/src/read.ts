import { parseScreenGraph, type ScreenGraphParse } from '@sinclair/protocol';
import { fromQaFactoryGraph, isQaFactoryGraph } from './qa-factory.ts';

/** 그래프 파일의 내용(JSON 글)을 읽는다. QA Factory 의 옛 기록이면 옮겨서 */
export function readScreenGraph(json: string): ScreenGraphParse {
  let data: unknown;
  try { data = JSON.parse(json); } catch (err) { return { ok: false, errors: [`JSON 이 아님: ${err instanceof Error ? err.message : String(err)}`] }; }
  return isQaFactoryGraph(data) ? fromQaFactoryGraph(data) : parseScreenGraph(data);
}
