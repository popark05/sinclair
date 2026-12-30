// Swift(iOS) 저장소. 모듈은 Swift 패키지의 타깃과 Xcode 프로젝트의 소스 폴더다. 글자는 Swift 문자열과 기본 언어의 .strings·.xcstrings.
import * as path from 'node:path';
import type { Layout } from './layout.ts';
import { inside, join, nameOf, partsIn, partsOf, type Repo } from './repo.ts';
import { START, WORD } from './text.ts';

const SKIP = new Set(['build', 'Build', 'DerivedData', 'Pods', 'Carthage', '.build', '.git', '.swiftpm', 'node_modules', 'fastlane']);
const BUILD_NAMES = new Set(['Package.swift', 'Package.resolved', 'project.pbxproj', 'Podfile', 'Podfile.lock', 'Cartfile', 'Cartfile.resolved', 'Info.plist', 'project.yml', 'Project.swift']);
const BUILD_SUFFIXES = new Set(['.xcconfig', '.entitlements', '.xcscheme', '.xcworkspacedata']);
const SHIPPED = new Set(['.swift', '.strings', '.xcstrings', '.stringsdict', '.storyboard', '.xib', '.m', '.mm']);
const RESOURCES = new Set(['.strings', '.xcstrings']);
const NOT_SOURCE_FOLDERS = new Set(['.xcodeproj', '.xcworkspace', '.xcassets']);
const BASE_LANGUAGES = new Set(['en', 'Base', 'en-US', 'en-GB']);

const LITERAL = /"((?:[^"\\\n]|\\[^\n]){3,80})"/gu;
const IMPORT = new RegExp(`^\\s*(?:@testable\\s+)?import\\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\\s+)?(${WORD}+)`, 'gmu');
const APP_ENTRY = new RegExp(`@main\\s[^{]*:\\s*[^{]*${START}(?:App|UIApplicationDelegate)(?!${WORD})|@UIApplicationMain(?!${WORD})`, 'u');
const STRINGS_ENTRY = /"((?:[^"\\]|\\[^\n])+)"\s*=\s*"((?:[^"\\]|\\[^\n])*)"\s*;/gu;
const TARGET = /\.(?:target|executableTarget|macro)\(\s*name:\s*"([^"]+)"/gu;
const ANY_TARGET = new RegExp(`\\.(?:${WORD}*[tT]arget|macro|plugin)\\(`, 'u');
const TARGET_PATH = new RegExp(`${START}path:\\s*"([^"]+)"`, 'u');

const ext = (file: string): string => path.posix.extname(file);
const isTestParts = (parts: readonly string[]): boolean => parts.some((p) => /(?:Tests|TestSupport)$/.test(p) || p === 'Preview Content' || p === 'Mocks');
const unescape = (s: string): string => s.replaceAll('\\"', '"').replaceAll('\\n', '\n').replaceAll("\\'", "'");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const at = (v: unknown, key: string): unknown => (isRecord(v) && Object.hasOwn(v, key) ? v[key] : undefined);

const swiftFiles = (repo: Repo, folder: string, nested: readonly string[] = []): string[] =>
  [...repo.walk(folder, (d) => !SKIP.has(nameOf(d)) && !nameOf(d).startsWith('.') && !nested.includes(d))].filter((f) => ext(f) === '.swift');
const nestedIn = (modules: ReadonlyMap<string, string>, module: string): string[] => [...modules].filter(([m, f]) => m !== module && inside(modules.get(module)!, f)).map(([, f]) => f);

export function isSwiftProject(repo: Repo): boolean {
  return repo.files('').includes('Package.swift') || repo.dirs('').some((d) => ['.xcodeproj', '.xcworkspace'].includes(ext(d)) || repo.files(d).includes(`${d}/Package.swift`));
}

/** 패키지의 시험 아닌 타깃과 소스 폴더. Package.swift 의 글에서 읽는다 */
function packageTargets(repo: Repo, folder: string): Map<string, string> {
  const text = repo.read(join(folder, 'Package.swift'))!;
  const found = [...text.matchAll(TARGET)];
  const targets = new Map<string, string>();
  for (const m of found) {
    const rest = text.slice(m.index + m[0].length);
    const declared = TARGET_PATH.exec(rest.slice(0, ANY_TARGET.exec(rest)?.index))?.[1];
    let source = path.posix.join(folder, declared ?? `Sources/${m[1]}`).replace(/\/$/, '');
    if (source === '.') source = '';
    if (source.startsWith('..')) continue; // 저장소 밖
    if (!repo.isDir(source) && found.length === 1) source = join(folder, 'Sources');
    if (repo.isDir(source)) targets.set(m[1]!, source);
  }
  return targets;
}

export function swiftModules(repo: Repo): Map<string, string> {
  const modules = new Map<string, string>();
  const put = (name: string, folder: string): void => { if (!modules.has(name)) modules.set(name, folder); };
  const packages = [...repo.walk('', (d) => !SKIP.has(nameOf(d)))].filter((f) => nameOf(f) === 'Package.swift').map((f) => partsOf(f).slice(0, -1).join('/'));
  for (const p of packages) for (const [name, folder] of packageTargets(repo, p)) put(name, folder);
  // 패키지에 들지 않은 소스 폴더: 앱, 확장, 프로젝트 안의 프레임워크. 프로젝트가 한 겹 안에 있으면 그 폴더도 본다
  const hasProject = (d: string): boolean => repo.dirs(d).some((x) => ext(x) === '.xcodeproj');
  for (const root of hasProject('') ? [''] : ['', ...repo.dirs('').filter(hasProject)]) {
    for (const folder of repo.dirs(root)) {
      const name = nameOf(folder);
      if (SKIP.has(name) || name.startsWith('.') || NOT_SOURCE_FOLDERS.has(ext(name)) || isTestParts(partsOf(folder))) continue;
      if (packages.includes(folder) || [...modules.values()].some((m) => m === folder || inside(folder, m))) continue;
      if (swiftFiles(repo, folder).length) put(name.replaceAll(' ', '_'), folder);
    }
  }
  return modules;
}

/**
 * 앱 타깃은 아무리 커도 Swift 모듈 하나라 파일마다 모든 화면에 걸린다. 그 바로 아래 폴더(App/Orders)를 모듈로 더한다: 사람이 나눠 생각하는 단위다.
 * 돌려주는 것은 모듈 → 거기서 나온 폴더 모듈들
 */
function splitByFolder(repo: Repo, modules: Map<string, string>, names: readonly string[]): Map<string, string[]> {
  const parts = new Map<string, string[]>();
  for (const name of names) {
    const folder = modules.get(name)!;
    const inner = [...modules.values()].filter((m) => inside(folder, m));
    for (const child of repo.dirs(folder)) {
      const n = nameOf(child);
      if (SKIP.has(n) || n.startsWith('.') || ext(n) === '.xcassets' || ext(n) === '.lproj' || inner.includes(child) || isTestParts([n]) || !swiftFiles(repo, child, inner).length) continue;
      modules.set(`${name}/${n}`, child);
      parts.set(name, [...(parts.get(name) ?? []), `${name}/${n}`]);
    }
  }
  return parts;
}

/** .strings·문자열 카탈로그의 키 → 기본 언어 글자 */
export function resourceStrings(file: string, text: string): Map<string, string> {
  if (ext(file) === '.strings') {
    const folder = nameOf(path.posix.dirname(file));
    if (ext(folder) === '.lproj' && !BASE_LANGUAGES.has(folder.slice(0, -'.lproj'.length))) return new Map();
    return new Map([...text.matchAll(STRINGS_ENTRY)].filter((m) => m[2]).map((m) => [unescape(m[1]!), unescape(m[2]!)]));
  }
  if (ext(file) !== '.xcstrings') return new Map();
  let catalog: unknown;
  try { catalog = JSON.parse(text); } catch { return new Map(); }
  const language = at(catalog, 'sourceLanguage'), strings = at(catalog, 'strings');
  return new Map(Object.entries(isRecord(strings) ? strings : {}).map(([key, entry]) => {
    const value = at(at(at(at(entry, 'localizations'), typeof language === 'string' ? language : 'en'), 'stringUnit'), 'value');
    return [key, typeof value === 'string' && value ? value : key]; // 번역이 없으면 키가 곧 글자다
  }));
}

export class SwiftLayout implements Layout {
  readonly modules: Map<string, string>;
  readonly deps: Map<string, Set<string>>;
  readonly apps: Set<string>;
  private readonly resources = new Map<string, string>();

  private readonly repo: Repo;
  constructor(repo: Repo) {
    this.repo = repo;
    this.modules = swiftModules(repo);
    // 화면이 있는 앱을 띄우는 모듈만: 위젯 묶음에도 @main 이 있다
    this.apps = new Set([...this.modules].filter(([m, folder]) => swiftFiles(repo, folder, nestedIn(this.modules, m)).some((f) => APP_ENTRY.test(repo.read(f)!))).map(([m]) => m));
    // 패키지는 이미 타깃으로 나뉘어 있어 그 밖의 것만 나눈다
    const packaged = (folder: string): boolean => { const p = partsOf(folder); return p.some((_x, i) => repo.files(p.slice(0, i).join('/')).includes(join(p.slice(0, i).join('/'), 'Package.swift'))); };
    const parts = splitByFolder(repo, this.modules, [...this.modules].filter(([, folder]) => !packaged(folder)).map(([m]) => m).sort());
    this.deps = new Map([...this.modules].map(([module, folder]) => [module, new Set(swiftFiles(repo, folder, nestedIn(this.modules, module))
      .filter((f) => !isTestParts(partsIn(folder, f))).flatMap((f) => [...repo.read(f)!.matchAll(IMPORT)].map((m) => m[1]!)).filter((m) => m !== module && this.modules.has(m)))]));
    for (const [whole, folders] of parts) {
      for (const part of folders) this.deps.get(part)!.delete(whole);
      // 폴더들은 타깃과 함께 앱에 들어간다. 서로 기대는지는 소스에 적혀 있지 않아 잇지 않는다
      for (const part of folders) this.deps.get(whole)!.add(part);
    }
    for (const folder of this.modules.values()) for (const f of this.resourceFiles(folder)) for (const [k, v] of resourceStrings(f, repo.read(f)!)) this.resources.set(k, v);
  }

  private resourceFiles(folder: string, nested: readonly string[] = []): string[] {
    const found = [...this.repo.walk(folder, (d) => !SKIP.has(nameOf(d)) && !nested.includes(d))].filter((f) => RESOURCES.has(ext(f)));
    return [...found.filter((f) => ext(f) === '.strings'), ...found.filter((f) => ext(f) === '.xcstrings')];
  }

  isBuildFile(file: string): boolean { return BUILD_NAMES.has(nameOf(file)) || BUILD_SUFFIXES.has(ext(file)); }
  isSource(file: string): boolean { return ext(file) === '.swift'; }
  isTest(file: string): boolean { return isTestParts(partsOf(file)); }
  ships(file: string): boolean { return SHIPPED.has(ext(file)) || partsOf(file).some((p) => p.endsWith('.xcassets')); }

  textStrings(file: string, text: string): Set<string> {
    if (!this.isSource(file)) return new Set([...resourceStrings(file, text).values()].filter(Boolean));
    // "Order \(id)" 는 값 앞의 글자로만 견줄 수 있다: Kotlin 의 "$" 틀처럼 적는다
    const literals = [...text.matchAll(LITERAL)].map((m) => unescape(m[1]!.replace(/\\\(.*/g, '$$')));
    return new Set([...literals, ...literals.flatMap((l) => this.resources.get(l) ?? [])].filter(Boolean));
  }

  moduleStrings(module: string, nested: readonly string[]): Set<string> {
    const folder = this.modules.get(module)!;
    return new Set([...swiftFiles(this.repo, folder, nested), ...this.resourceFiles(folder, nested)].filter((f) => !isTestParts(partsIn(folder, f))).flatMap((f) => [...this.textStrings(f, this.repo.read(f)!)]));
  }
}

export const openSwift = (repo: Repo): Layout | undefined => (isSwiftProject(repo) ? new SwiftLayout(repo) : undefined);
