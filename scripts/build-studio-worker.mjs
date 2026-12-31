/**
 * Studio 작업 프로세스 번들(studio-packaging 01): apps/studio/src/worker/index.ts → <outDir>/worker.mjs + 지연 청크(chunk-*.mjs) ESM.
 * 설치본은 이 파일을 동봉 Node 로 변환 플래그 없이 띄운다. external: `usb`(네이티브)·`playwright-core`(웹 기기) — 옆 node_modules 에서 해석.
 * 가드: 리포 절대 경로·__dirname/__filename 이 남으면 실패(build-bundles.mjs 와 같은 목적).
 *
 * 사용: node scripts/build-studio-worker.mjs [--out <dir>]
 */
import { build } from 'esbuild';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildStudioWorker(outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const outfile = path.join(outDir, 'worker.mjs');
  // 코드 스플리팅: 지연 import(engine-web → playwright-core)가 진입 파일에 정적 import 로 올라오지 않게 청크로 나눈다 —
  // 웹 기기를 보지 않으면 playwright-core 없이도 뜬다. 설치본은 outDir 통째로 복사한다
  await build({
    // impact-thread 는 worker 가 스레드로 띄우는 파일이다(옆에 있어야 한다)
    entryPoints: { worker: path.join(root, 'apps/studio/src/worker/index.ts'), 'impact-thread': path.join(root, 'apps/studio/src/worker/impact-thread.ts') },
    outdir: outDir,
    splitting: true,
    outExtension: { '.js': '.mjs' },
    chunkNames: 'chunk-[hash]',
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    // playwright-core(웹 기기, studio-web): 자기 파일을 경로로 읽고 선택 의존성을 require 해 번들되지 않는다 — 옆 node_modules 에 그대로, 웹 기기를 볼 때만 지연 import
    external: ['usb', 'playwright-core'],
    // CJS 의존성(require)이 ESM 번들에서 돌도록
    banner: { js: "import { createRequire as __sinclairCreateRequire } from 'node:module'; const require = __sinclairCreateRequire(import.meta.url);" },
    define: { 'process.env.SINCLAIR_BUNDLED': '"1"' },
    logLevel: 'warning',
  });
  const text = readdirSync(outDir).filter((f) => f.endsWith('.mjs')).map((f) => readFileSync(path.join(outDir, f), 'utf8')).join('\n');
  const problems = [];
  if (text.includes(root)) problems.push(`리포 절대 경로(${root}) 포함`);
  if (/\b__dirname\b|\b__filename\b/.test(text)) problems.push('__dirname/__filename 사용(ESM 번들에서 ReferenceError)');
  if (problems.length) throw new Error(`작업 프로세스 번들 가드 실패: ${problems.join(', ')}`);
  return outfile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const out = path.resolve(root, i >= 0 ? process.argv[i + 1] : 'apps/studio/dist-worker');
  console.log(await buildStudioWorker(out));
}
