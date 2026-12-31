// Monaco 자동 완성용 @sinclair/runner 공개 표면(studio-2 03). 실제 타입(packages/runner)과 어긋나지 않게 test/runner-dts.test.ts 가 이름을 맞춰 본다.
export const RUNNER_DTS = `declare module '@sinclair/runner' {
  export interface Locator {
    within(parent: Locator): Locator; nth(index: number): Locator; first(): Locator;
    count(): Promise<number>; isVisible(): Promise<boolean>; text(): Promise<string | undefined>; value(): Promise<string | undefined>;
    tap(): Promise<void>; longPress(): Promise<void>; type(text: string): Promise<void>; clear(): Promise<void>; press(key: string): Promise<void>;
    select(value: string): Promise<void>; check(): Promise<void>; uncheck(): Promise<void>;
    scrollIntoView(options?: { direction?: 'down' | 'up' | 'left' | 'right'; maxScrolls?: number; container?: Locator }): Promise<void>; describe(): string;
  }
  export interface TextOptions { exact?: boolean }
  export interface RoleOptions extends TextOptions { name?: string | RegExp; near?: { label: string; up: number; offset?: number } }
  export interface Screen {
    getByRole(role: string, options?: RoleOptions): Locator; getByText(text: string | RegExp, options?: TextOptions): Locator;
    getByTestId(testId: string): Locator; getByPlaceholder(placeholder: string): Locator; getByLabel(label: string | RegExp, options?: TextOptions): Locator;
    tapKeys(text: string): Promise<void>;
  }
  export interface LocatorAssertions {
    readonly not: LocatorAssertions;
    toBeVisible(): Promise<void>; toBeHidden(): Promise<void>; toHaveText(text: string | RegExp): Promise<void>; toContainText(text: string): Promise<void>;
    toHaveValue(value: string | RegExp): Promise<void>; toBeChecked(): Promise<void>; toBeDisabled(): Promise<void>; toHaveCount(count: number): Promise<void>;
    toHaveScreenshot(name: string, options?: ScreenshotOptions): Promise<void>;
  }
  export interface ScreenshotOptions { threshold?: number; maxDiffPixels?: number; maxDiffPixelRatio?: number; mask?: readonly Locator[]; maskRegions?: readonly { x: number; y: number; width: number; height: number }[]; timeoutMs?: number }
  export interface ScreenAssertions { toHaveScreenshot(name: string, options?: ScreenshotOptions): Promise<void> }
  export type AppPermissions = Partial<Record<'camera' | 'microphone' | 'location' | 'contacts' | 'calendar' | 'photos' | 'bluetooth' | 'notifications' | 'phone', 'allow' | 'deny' | 'ask'>>;
  export interface Fixtures {
    app: { open(target?: string): Promise<void>; back(): Promise<void>; home(): Promise<void>; restart(target?: string): Promise<void>; openUrl(url: string): Promise<void>;
      reset(target?: string, options?: { permissions?: AppPermissions }): Promise<void>; setPermissions(permissions: AppPermissions, target?: string): Promise<void> };
    screen: Screen;
    expect(screen: Screen, options?: { timeoutMs?: number }): ScreenAssertions;
    expect(locator: Locator, options?: { timeoutMs?: number }): LocatorAssertions;
    secret(name: string): string;
    agent: {
      act(goal: string): Promise<void>; assert(statement: string): Promise<void>;
      waitFor(condition: string, options?: { timeoutMs?: number; intervalMs?: number }): Promise<void>;
      extract(what: string, type: 'string' | 'number' | 'boolean' | Record<string, 'string' | 'number' | 'boolean'>): Promise<unknown>;
    };
    attemptNo: number;
  }
  type TestFn = (fixtures: Fixtures) => Promise<void> | void;
  export const test: ((title: string, fn: TestFn) => void) & { describe(title: string, body: () => void): void; skip(title: string, fn: TestFn): void };
}
`;
