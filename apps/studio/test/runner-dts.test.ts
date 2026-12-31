// Monaco 자동 완성용 러너 선언(RUNNER_DTS)이 실제 러너 표면과 어긋나지 않게: fixture·locator·screen·판정의 이름이 모두 선언에 있다.
// 아래 표는 satisfies 로 러너 타입의 키 전부를 요구한다 — 러너에 이름이 늘면 이 파일이 타입 검사에서 먼저 깨진다.
import { describe, it, expect } from 'vitest';
import type { Fixtures } from '@sinclair/runner';

type Screen = Fixtures['screen'];
type Locator = ReturnType<Screen['getByRole']>;
type LocatorAssertions = ReturnType<Fixtures['expect']>;
import { RUNNER_DTS } from '../src/shared/runner-dts.ts';

const fixtures = { app: 1, screen: 1, expect: 1, secret: 1, agent: 1, attemptNo: 1 } satisfies Record<keyof Fixtures, 1>;
const locator = { within: 1, nth: 1, first: 1, count: 1, isVisible: 1, probe: 0, text: 1, value: 1, tap: 1, longPress: 1, type: 1, clear: 1, press: 1, select: 1, check: 1, uncheck: 1, scrollIntoView: 1, resolve: 0, describe: 1 } satisfies Record<keyof Locator, 0 | 1>;
const app = { open: 1, back: 1, home: 1, restart: 1, openUrl: 1, reset: 1, setPermissions: 1 } satisfies Record<keyof Fixtures['app'], 1>;
const screen = { getByRole: 1, getByText: 1, getByTestId: 1, getByPlaceholder: 1, getByLabel: 1, tapKeys: 1 } satisfies Record<keyof Screen, 1>;
const assertions = { not: 1, toBeVisible: 1, toBeHidden: 1, toHaveText: 1, toContainText: 1, toHaveValue: 1, toBeChecked: 1, toBeDisabled: 1, toHaveCount: 1, toHaveScreenshot: 1 } satisfies Record<keyof LocatorAssertions, 1>;

describe('RUNNER_DTS', () => {
  it.each([['fixture', fixtures], ['app', app], ['locator', locator], ['screen', screen], ['판정', assertions]] as const)('%s 이름(내부용 0 제외)이 선언에 있다', (_, table) => {
    for (const [name, on] of Object.entries(table)) if (on) expect(RUNNER_DTS, name).toMatch(new RegExp(`\\b${name}\\b`));
  });
});
