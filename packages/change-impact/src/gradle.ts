// Gradle(Android) 저장소. 빌드하지 않고 빌드 파일의 글만 읽는다.
import * as path from 'node:path';
import type { Layout } from './layout.ts';
import { nameOf, partsIn, partsOf, type Repo } from './repo.ts';
import { all, START, WORD } from './text.ts';
import { stringItems } from './xml.ts';

const BUILD_FILES = ['build.gradle.kts', 'build.gradle'];
const SETTINGS = ['settings.gradle.kts', 'settings.gradle'];
const SOURCES = new Set(['.kt', '.java']);
const SKIP = new Set(['build', '.gradle', '.git', '.idea', 'node_modules', 'build-logic', 'buildSrc']);
const TESTS = new Set(['test', 'androidTest', 'testDemo', 'testProd', 'screenshotTest', 'benchmark', 'benchmarks']);
/** 빌드가 자기 플러그인을 두는 곳 */
const PLUGIN_DIRS = ['build-logic', 'buildSrc'];

const LITERAL = /"((?:[^"\\\n]|\\[^\n]){3,80})"/gu;
const STRING_REF = new RegExp(`${START}string\\.(${WORD}+)`, 'gu');
const PROJECT_REFS = [new RegExp(`${START}projects\\.([A-Za-z][\\p{L}\\p{N}_.]*)`, 'gu'), /project\(\s*["'](:[\p{L}\p{N}_:\-.]+)["']/gu];
/** 의존을 선언한 configuration(바로 앞에 온다) */
const CONFIGURATION = new RegExp(`(${WORD}+)\\s*[(,]\\s*$`, 'u');
const REGISTER = /register\(\s*"[\p{L}\p{N}_.-]+"\s*\)\s*\{([^]*?)\}/gu;
const REGISTER_ID = new RegExp(`${START}id\\s*=\\s*(?:"([^"]+)"|libs\\.plugins\\.([\\p{L}\\p{N}_.]+?)(?:\\.asProvider\\(\\))?\\.get\\(\\))`, 'u');
const REGISTER_CLASS = /implementationClass\s*=\s*"([\p{L}\p{N}_.]+)"/u;
const APPLIED_ALIAS = /alias\(\s*libs\.plugins\.([\p{L}\p{N}_.]+)\s*\)/gu;
const APPLIED_ID = new RegExp(`(?:${START}id|apply)\\(\\s*(?:plugin\\s*=\\s*)?"([^"]+)"`, 'gu');
const TOML_PLUGIN = new RegExp(`^([\\p{L}\\p{N}_-]+)\\s*=\\s*\\{[^}]*${START}id\\s*=\\s*"([^"]+)"`, 'gmu');
const APPLICATION = new RegExp(`android[.\\p{L}\\p{N}_]*\\.application(?!${WORD})`, 'u');

/** `core.dataTest` 와 `core:data-test` 는 같은 모듈이다 */
const moduleKey = (id: string): string => id.replaceAll('.', ':').toLowerCase().replace(/[^a-z0-9:]/g, '').replace(/^:+|:+$/g, '');
/** 플러그인 id, 버전 카탈로그의 이름, 그 접근자는 구분 글자와 대소문자를 빼고 견준다 */
const pluginKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const unescape = (s: string): string => s.trim().replaceAll("\\'", "'").replaceAll('\\"', '"');
const first = (text: string, patterns: readonly RegExp[]): string[] => patterns.flatMap((p) => [...text.matchAll(p)].map((m) => m[1]!));

/** 시험용 configuration(testImplementation …)으로 선언했는가 */
const forTestsOnly = (before: string): boolean => /test/i.test(CONFIGURATION.exec(before.slice(-60).replace(/["']/g, ''))?.[1] ?? '');
const projectReferences = (text: string): Set<string> => new Set(PROJECT_REFS.flatMap((p) => [...text.matchAll(p)].filter((m) => !forTestsOnly(text.slice(Math.max(0, m.index - 60), m.index))).map((m) => m[1]!)));

export const gradleModules = (repo: Repo): Map<string, string> => {
  const modules = new Map<string, string>();
  const stack = [''];
  for (let folder = stack.pop(); folder !== undefined; folder = stack.pop()) {
    if (folder && repo.files(folder).some((f) => BUILD_FILES.includes(nameOf(f)))) modules.set(folder.replaceAll('/', ':'), folder);
    stack.push(...repo.dirs(folder).filter((d) => !SKIP.has(nameOf(d)) && !nameOf(d).startsWith('.')));
  }
  return modules;
};

/**
 * 빌드가 스스로 만든 플러그인 → 그것이 더하는 모듈(기능 모듈마다 디자인 시스템을 더하는 플러그인 등). build-logic·buildSrc 에 등록한 클래스와
 * 미리 컴파일된 스크립트를 보고, 플러그인이 적용하는 다른 플러그인도 따라간다. 이름은 pluginKey, id 로도 카탈로그 이름으로도 찾는다
 */
export function conventionPlugins(repo: Repo): Map<string, Set<string>> {
  const folders = PLUGIN_DIRS.filter((d) => repo.isDir(d));
  if (!folders.length) return new Map();
  const catalog = new Map([...(repo.read('gradle/libs.versions.toml') ?? '').matchAll(TOML_PLUGIN)].map((m) => [pluginKey(m[2]!), pluginKey(m[1]!)]));
  const key = (name: string): string => catalog.get(pluginKey(name)) ?? pluginKey(name);

  const files = folders.flatMap((folder) => [...repo.walk(folder)].map((file) => ({ file, parts: partsIn(folder, file) })));
  const classes = new Map(files.filter((f) => f.file.endsWith('.kt') && !f.parts.includes('build')).map((f) => [nameOf(f.file).slice(0, -3), f.file]));
  const sources = new Map<string, string>();
  for (const { file, parts } of files.filter((f) => f.file.endsWith('.gradle.kts'))) {
    const text = repo.read(file)!;
    if (parts.includes('src')) { sources.set(key(nameOf(file).slice(0, -'.gradle.kts'.length)), text); continue; } // 미리 컴파일된 스크립트: 파일 이름이 id
    for (const [, block] of text.matchAll(REGISTER)) {
      const id = REGISTER_ID.exec(block!), implementation = REGISTER_CLASS.exec(block!)?.[1];
      const source = implementation && classes.get(implementation.split('.').pop()!);
      if (id && source) sources.set(key(id[1] ?? id[2]!), repo.read(source)!);
    }
  }

  const resolved = new Map<string, Set<string>>();
  const resolve = (plugin: string, seen: ReadonlySet<string>): Set<string> => {
    const known = resolved.get(plugin);
    if (known) return known;
    const text = sources.get(plugin) ?? '';
    const within = all(seen, [plugin]);
    const applied = new Set(first(text, [APPLIED_ID]).map(key).filter((k) => !within.has(k)));
    const found = all(projectReferences(text), ...[...applied].map((a) => resolve(a, within)));
    resolved.set(plugin, found);
    return found;
  };
  const result = new Map([...sources.keys()].map((p) => [p, resolve(p, new Set())]));
  for (const [id, name] of catalog) if (result.has(name)) result.set(id, result.get(name)!); // alias 가 아니라 id("…") 로 적용한 것
  return result;
}

export class GradleLayout implements Layout {
  readonly modules: Map<string, string>;
  readonly deps: Map<string, Set<string>>;
  readonly apps: Set<string>;
  private readonly resources = new Map<string, string>();

  private readonly repo: Repo;
  constructor(repo: Repo) {
    this.repo = repo;
    this.modules = gradleModules(repo);
    const known = new Map([...this.modules.keys()].map((m) => [moduleKey(m), m]));
    const plugins = conventionPlugins(repo);
    const builds = new Map([...this.modules].map(([m, folder]) => [m, BUILD_FILES.map((n) => repo.read(`${folder}/${n}`)).filter((t) => t !== undefined)]));
    this.deps = new Map([...builds].map(([module, texts]) => {
      const found = texts.flatMap((t) => [...projectReferences(t), ...first(t, [APPLIED_ALIAS, APPLIED_ID]).flatMap((p) => [...(plugins.get(pluginKey(p)) ?? [])])]);
      return [module, new Set(found.map((f) => known.get(moduleKey(f))).filter((m) => m !== undefined && m !== module) as string[])];
    }));
    this.apps = new Set([...builds].filter(([, texts]) => texts.some((t) => APPLICATION.test(t))).map(([m]) => m));
    for (const folder of this.modules.values()) for (const [name, text] of this.stringResources(folder)) this.resources.set(name, text);
  }

  /** 모듈의 기본 언어 문자열 리소스: 이름 → 글자 */
  private stringResources(folder: string): Map<string, string> {
    const table = new Map<string, string>();
    for (const variant of this.repo.dirs(`${folder}/src`)) {
      if (this.isTest(partsIn(folder, variant).join('/'))) continue;
      for (const file of this.repo.files(`${variant}/res/values`)) {
        if (!file.endsWith('.xml') || nameOf(file) === '.xml') continue;
        for (const i of stringItems(this.repo.read(file)!) ?? []) { const text = unescape(i.text); if (i.name && text) table.set(i.name, text); }
      }
    }
    return table;
  }

  isBuildFile(file: string): boolean { return PLUGIN_DIRS.includes(partsOf(file)[0]!) || [...BUILD_FILES, ...SETTINGS, 'libs.versions.toml', 'gradle.properties'].includes(nameOf(file)); }
  isSource(file: string): boolean { return SOURCES.has(path.posix.extname(file)); }
  isTest(file: string): boolean { return partsOf(file).some((p) => TESTS.has(p)); }
  ships(file: string): boolean { const parts = partsOf(file); return this.isSource(file) || (path.posix.extname(file) === '.xml' && parts.includes('res')) || parts.includes('assets'); }

  textStrings(file: string, text: string): Set<string> {
    if (path.posix.extname(file) === '.xml') {
      if (!nameOf(path.posix.dirname(file)).includes('values')) return new Set();
      return new Set((stringItems(text) ?? []).filter((i) => i.name).map((i) => unescape(i.text)).filter(Boolean));
    }
    if (!this.isSource(file)) return new Set();
    return new Set([...first(text, [LITERAL]), ...first(text, [STRING_REF]).flatMap((name) => this.resources.get(name) ?? [])]);
  }

  moduleStrings(module: string, nested: readonly string[]): Set<string> {
    const folder = this.modules.get(module)!;
    const strings = new Set(this.stringResources(folder).values());
    const leave = (d: string): boolean => SKIP.has(nameOf(d)) || TESTS.has(nameOf(d)) || nested.includes(d);
    for (const file of this.repo.walk(folder, (d) => !leave(d))) if (this.isSource(file) && !this.isTest(partsIn(folder, file).join('/'))) for (const s of this.textStrings(file, this.repo.read(file)!)) strings.add(s);
    return strings;
  }
}

export const openGradle = (repo: Repo): Layout | undefined => {
  if (SETTINGS.some((n) => repo.files('').includes(n))) return new GradleLayout(repo);
  return undefined;
};
/** settings 없이 build.gradle 만 있는 저장소 */
export const openLooseGradle = (repo: Repo): Layout | undefined => { const layout = new GradleLayout(repo); return layout.modules.size ? layout : undefined; };
