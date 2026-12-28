import { test } from '../../src/index.ts';

test('실패한다', async () => { throw new Error('일부러 실패'); });
test('다음 테스트', async () => {});
