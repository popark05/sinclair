import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ScreenGraph } from '@sinclair/protocol';
import { readScreenGraph } from '@sinclair/screen-graph';

/** 지어낸 상점 앱을 QA Factory 의 탐색기로 돌아 얻은 기록 */
export const oldGraph = () => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../screen-graph/test/fixtures/shop-graph.qa-factory.json'), 'utf8')) as { root: string; nodes: Array<{ id: string; depth: number; size: [number, number]; actions: Array<{ type: string; target: string }>; tried: string[] }>; edges: Array<{ source: string; target: string; action: { type: string } }> };
export function shopGraph(): ScreenGraph { const r = readScreenGraph(JSON.stringify(oldGraph())); if (!r.ok) throw new Error(r.errors.join('\n')); return r.value; }
