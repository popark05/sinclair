// 배포 스크립트는 plain Node(타입 스트리핑만)로 돈다(pnpm dist·dist:studio·verify-install). 거기서 닿는 워크스페이스 TS 가 파라미터 프로퍼티 같은
// 변환 문법을 쓰면 import 에서 죽는다 — helper-apk.ts 가 @sinclair/device-layer 전체(rpc.ts)를 끌어와 dist:studio 가 깨졌다(2026-11-29).
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');

describe('배포 스크립트 로드', () => {
  it.each(['scripts/dist.mjs', 'scripts/dist-studio.mjs'])('%s 는 변환 플래그 없는 node 로 import 된다', (script) => {
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `await import(${JSON.stringify(path.join(root, script))})`], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  }, 30_000);
});
