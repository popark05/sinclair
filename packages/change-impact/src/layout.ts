// 저장소의 짜임: 어떤 모듈이 있고, 무엇이 앱에 들어가고, 화면에 보일 글자가 어디 있는가. Gradle(Android)과 Swift 가 각각 구현한다.
import type { Repo } from './repo.ts';

export interface Layout {
  /** 모듈 이름 → 폴더. 순서는 정해져 있다(같은 이름의 문자열은 뒤의 것이 이긴다) */
  readonly modules: ReadonlyMap<string, string>;
  /** 모듈 → 시험 밖에서 기대는 모듈들 */
  readonly deps: ReadonlyMap<string, ReadonlySet<string>>;
  /** 앱을 띄우는 모듈 */
  readonly apps: ReadonlySet<string>;
  isBuildFile(file: string): boolean;
  isSource(file: string): boolean;
  isTest(file: string): boolean;
  /** 앱에 들어가는 종류의 파일인가 */
  ships(file: string): boolean;
  /** 이 내용의 파일이 화면에 보일 수 있는 글자 */
  textStrings(file: string, text: string): Set<string>;
  /** 모듈이 앱에 싣는 소스의 글자 전부. nested(안에 든 다른 모듈의 폴더)는 뺀다 */
  moduleStrings(module: string, nested: readonly string[]): Set<string>;
}
export type OpenLayout = (repo: Repo) => Layout | undefined;
