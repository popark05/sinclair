// @vitest-environment node
// 러너 다리(studio-2 04): 작업 프로세스가 돌리는 사용자 테스트(리포 밖 테스트 폴더)의 '@sinclair/runner' 가 작업 프로세스의 러너와 같은 인스턴스여야
// test() 가 그 레지스트리에 등록된다. resolve 훅은 실제 Node 의 모듈 로딩에 걸리므로 별도 Node 프로세스로 시험한다.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const bridge = path.resolve(import.meta.dirname, '../src/worker/runner-bridge.ts');

describe('installRunnerBridge', () => {
  it('리포 밖 파일의 @sinclair/runner 가 넘겨준 모듈 인스턴스로 풀린다(같은 객체)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-'));
    try {
      fs.writeFileSync(path.join(tmp, 'a.sinclair.ts'), "import { test, shared } from '@sinclair/runner';\ntest('x');\nshared.seen = (shared.seen ?? 0) + 1;\n");
      const main = path.join(tmp, 'main.ts');
      fs.writeFileSync(main, `import { installRunnerBridge } from ${JSON.stringify(bridge)};
const calls: string[] = [];
const shared: { seen?: number } = {};
installRunnerBridge({ test: (n: string) => calls.push(n), shared, 'not-an-identifier': 1 });
await import(${JSON.stringify(path.join(tmp, 'a.sinclair.ts'))});
console.log(JSON.stringify({ calls, seen: shared.seen }));
`);
      const r = spawnSync(process.execPath, ['--experimental-transform-types', '--no-warnings', main], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      expect(JSON.parse(r.stdout.trim())).toEqual({ calls: ['x'], seen: 1 });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
