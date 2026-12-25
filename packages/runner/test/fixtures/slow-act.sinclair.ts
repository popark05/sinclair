import { test } from '../../src/index.ts';

test('느린 act', async ({ agent }) => { await agent.act('로그인'); });
