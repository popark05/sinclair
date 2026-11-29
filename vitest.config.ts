import { configDefaults, defineConfig } from 'vitest/config';

// 실제 브라우저(Chrome)를 띄우는 테스트는 *.browser.test.ts — 나머지가 끝난 뒤 따로 돈다(sequence.groupOrder).
// 같이 돌리면 Chrome·bin 기동이 CPU 를 차지해 프로세스 타이밍을 보는 테스트(xcodebuild 러너 정리·업데이트 교체 sh 등)가 돌아가며 기한을 넘었다.
const BROWSER = '**/*.browser.test.{ts,tsx}';
const include = ['packages/*/test/**/*.test.{ts,tsx}', 'apps/*/test/**/*.test.{ts,tsx}'];

export default defineConfig({
  // Console(React) 컴포넌트 테스트: JSX 를 React 17+ 자동 런타임으로
  esbuild: { jsx: 'automatic' },
  test: {
    projects: [
      { extends: true, test: { name: 'unit', include, exclude: [...configDefaults.exclude, BROWSER], environment: 'node', sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: 'browser', include: include.map((g) => g.replace('*.test.', '*.browser.test.')), environment: 'node', sequence: { groupOrder: 1 } } },
    ],
  },
});
