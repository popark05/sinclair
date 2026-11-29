// 러너 다리(studio-2 04): 사용자 테스트 파일의 '@sinclair/runner' 를 작업 프로세스가 쓰는 러너 인스턴스로 넘긴다.
// test() 레지스트리가 하나여야 runTests 가 그 파일의 테스트를 본다. 테스트 폴더는 리포 밖일 수 있고(설정), 설치본 작업 프로세스는 러너를 안에 묶은 단일 번들이라
// 패키지 이름으로는 같은 인스턴스를 찾을 수 없다 — 전역에 둔 모듈 객체를 다시 내보내는 data: 모듈로 푼다(runner-agent hooks.mjs 와 같은 생각, 번들 위치에 기대지 않음).
import { register } from 'node:module';

const GLOBAL = '__sinclairStudioRunner';
const IDENT = /^[A-Za-z_$][\w$]*$/;

export function installRunnerBridge(runner: Record<string, unknown>): void {
  (globalThis as Record<string, unknown>)[GLOBAL] = runner;
  const names = Object.keys(runner).filter((k) => IDENT.test(k) && k !== 'default');
  const bridge = `const r = globalThis[${JSON.stringify(GLOBAL)}];\n${names.map((n) => `export const ${n} = r[${JSON.stringify(n)}];`).join('\n')}\n`;
  const url = `data:text/javascript,${encodeURIComponent(bridge)}`;
  const hook = `export async function resolve(specifier, context, next) {
  if (specifier === '@sinclair/runner') return { url: ${JSON.stringify(url)}, shortCircuit: true };
  return next(specifier, context);
}`;
  register(`data:text/javascript,${encodeURIComponent(hook)}`);
}
