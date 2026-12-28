import { test } from '../../src/index.ts';

test('스텝 하나', async ({ screen, expect }) => { await expect(screen.getByRole('button').first()).toBeVisible(); });
