// @vitest-environment node
// 화면 그래프 읽기(studio-graph 02): 최근 것부터 목록, 형식 검사, 손잡이로 연 그래프에 적힌 그림만.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createGraphReader, GRAPH_HANDLES } from '../src/worker/graph-reader.ts';
import { shopGraphText } from '../../../packages/screen-graph/test/shop.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('그림')]);
let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-graph-read-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
function put(id: string, text = shopGraphText()): string { const dir = path.join(root, id); fs.mkdirSync(path.join(dir, 'screens'), { recursive: true }); fs.writeFileSync(path.join(dir, 'graph.json'), text); return dir; }

describe('createGraphReader', () => {
  it('목록: 최근 것부터, 깨진 것과 다른 폴더는 건너뛴다. 폴더가 없으면 빈 목록', async () => {
    put('20260101-000000-aaaaaa'); put('20260102-000000-bbbbbb'); put('20260103-000000-cccccc', '{'); fs.mkdirSync(path.join(root, '.숨김'));
    const list = await createGraphReader().list(root);
    expect(list.map((g) => g.id)).toEqual(['20260102-000000-bbbbbb', '20260101-000000-aaaaaa']);
    expect(list[0]).toMatchObject({ platform: 'android', screens: 10 });
    expect(await createGraphReader().list(path.join(root, '없음'))).toEqual([]);
  });

  it('연 그래프의 그림을 화면 id 로. 없거나 그림이 아니면 null', async () => {
    const dir = put('g'), r = createGraphReader();
    const { handle, graph } = await r.load(dir);
    expect(r.graph(handle)).toBe(graph);
    expect(() => r.graph('없는-손잡이')).toThrow('열린 그래프가 아님');
    const [a, b, c] = graph.screens.filter((s) => s.screenshot);
    fs.writeFileSync(path.join(dir, a!.screenshot!), PNG);
    fs.writeFileSync(path.join(dir, b!.screenshot!), '글자');
    expect(await r.shot(handle, a!.id)).toEqual({ type: 'image/png', data: PNG.toString('base64') });
    expect(await r.shot(handle, b!.id)).toBeNull();
    expect(await r.shot(handle, c!.id)).toBeNull();
    expect(await r.shot(handle, '없는-화면')).toBeNull();
  });

  it('링크로 그래프 폴더 밖을 가리키는 그림은 읽지 않는다', async () => {
    const dir = put('g'), r = createGraphReader();
    fs.writeFileSync(path.join(root, 'secret.png'), PNG);
    const { handle, graph } = await r.load(dir);
    const s = graph.screens.find((x) => x.screenshot)!;
    fs.symlinkSync(path.join(root, 'secret.png'), path.join(dir, s.screenshot!));
    await expect(r.shot(handle, s.id)).rejects.toThrow('폴더 밖');
  });

  it('그래프가 없거나 형식이 다르면 사유, 모르는 손잡이·오래된 손잡이는 거절', async () => {
    const r = createGraphReader();
    await expect(r.load(path.join(root, '없음'))).rejects.toThrow('그래프가 없음');
    await expect(r.load(put('bad', '{"schema":"sg-1"}'))).rejects.toThrow('그래프를 읽지 못함');
    const { handle } = await r.load(put('g'));
    for (let i = 0; i < GRAPH_HANDLES; i++) await r.load(path.join(root, 'g'));
    await expect(r.shot(handle, 's1')).rejects.toThrow('열린 그래프가 아님');
  });
});
