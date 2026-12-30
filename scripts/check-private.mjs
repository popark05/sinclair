#!/usr/bin/env node
// 공개 리포에 올라가면 안 되는 것 찾기: 사내 이름, 기기 번호, 사내 주소, 메일, 비밀 키.
//   node scripts/check-private.mjs                       작업 폴더(커밋 대상 파일 모두)
//   node scripts/check-private.mjs --commits A..B        올릴 커밋: 더한 줄, 파일 이름, 커밋 메시지
// 사내 이름은 이 리포에 적지 않는다(적으면 그 자체가 새는 것이다). 한 줄에 하나씩 적은 목록을 리포 밖에서 준다:
//   SINCLAIR_PRIVATE_TERMS=<파일>  또는  .private-terms(.gitignore 에 있음)
// 찾은 값은 출력하지 않는다. CI 로그도 공개다 — 자리와 종류만 알린다.
// 종료 코드: 0 없음, 1 찾음, 2 검사하지 못함
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/** 자리표시로 쓰는 값: 실제 기기·사람의 것이 아니다 */
const PLACEHOLDERS = new Set(['00008110-001A2B3C4D5E6F70', 'kim@corp.com']);

const RULES = [
  { kind: 'iPhone 기기 번호', re: /\b[0-9A-F]{8}-[0-9A-F]{16}\b/gi, ok: (v) => /0{10}/.test(v) },
  { kind: 'Android 기기 번호', re: /\bR[0-9][0-9A-Z]{9}\b/g, ok: (v) => !/\d/.test(v.slice(2)) || /(.)\1{4}/.test(v) },
  // 10.0.0.x 와 192.168.0.x 는 예시로 쓴다
  { kind: '사설망 주소', re: /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d.])/g, ok: (v) => /^(10\.0\.0|192\.168\.0)\./.test(v) },
  { kind: '사내 호스트', re: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|intranet|corp|lan)\b(?![.(])/gi, ok: (v) => /^[a-z]\.internal$/.test(v) },
  { kind: '메일 주소', re: /\b[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, ok: (v) => /@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)$|noreply|@(?:github\.com|\dx?\.png)$/i.test(v) },
  { kind: '비밀 키', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ghp|gho|ghs)_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}|\bsk-ant-[\w-]{30,}|\bA[K]IA[0-9A-Z]{16}\b/g, ok: () => false },
];
/** 테스트용으로 만든 키가 든 파일 */
const TEST_KEYS = new Set(['packages/device-layer/test/adb/key-pair.test.ts']);
/** 남의 메일 주소가 원래 들어 있는 파일 */
const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|LICENSE[^/]*|NOTICE[^/]*)$/;

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) fail(`git ${args[0]} 실패: ${r.stderr.trim()}`);
  return r.stdout;
}
function fail(message) { console.error(`check-private: ${message}`); process.exit(2); }

const args = process.argv.slice(2);
let range;
if (args.length) {
  if (args.length !== 2 || args[0] !== '--commits' || !args[1] || args[1].startsWith('-')) fail('사용법: check-private.mjs [--commits A..B]');
  range = args[1];
}

const top = git(['rev-parse', '--show-toplevel']).trim();
process.chdir(top);
const listed = process.env.SINCLAIR_PRIVATE_TERMS || (existsSync('.private-terms') ? '.private-terms' : undefined);
if (listed && !existsSync(listed)) fail('SINCLAIR_PRIVATE_TERMS 의 파일이 없음');
const terms = listed ? readFileSync(listed, 'utf8').split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')) : [];

const found = [];
/** 한 줄에서 찾은 종류들. 이름은 띄어쓰기·대소문자와 상관없이 견준다 */
function look(line, where, file = '') {
  const low = line.toLowerCase();
  if (terms.some((t) => low.includes(t))) found.push(`${where}: 사내 이름`);
  for (const r of RULES) {
    if (r.kind === '메일 주소' && LOCKFILE.test(file)) continue;
    if (r.kind === '비밀 키' && TEST_KEYS.has(file)) continue;
    if ([...line.matchAll(r.re)].some(([v]) => !PLACEHOLDERS.has(v) && !r.ok(v))) found.push(`${where}: ${r.kind}`);
  }
}
/** 파일 이름에 이름이 들어 있으면 자리를 알리는 것만으로 샌다 */
const shown = (file) => (terms.some((t) => file.toLowerCase().includes(t)) ? '(이름에 사내 이름이 든 파일)' : file);
const lookName = (file, where) => { if (shown(file) !== file) found.push(`${where}: 파일 이름에 사내 이름`); };

let scanned;
if (range) {
  const commits = git(['rev-list', '--reverse', range, '--']).split('\n').filter(Boolean);
  for (const c of commits) {
    const at = c.slice(0, 8);
    git(['log', '-1', '--format=%B', c]).split('\n').forEach((l, i) => look(l, `${at} 커밋 메시지 ${i + 1}째 줄`));
    let file = '', n = 0, left = 0; // left: 이 덩어리에 남은 더한 줄 수('++ ' 로 시작하는 내용을 파일 이름으로 읽지 않게)
    // -m: 병합 커밋이 더한 줄도. --text: 이진 파일에 든 글자도
    for (const l of git(['-c', 'core.quotePath=false', 'show', '--format=', '--no-color', '--no-ext-diff', '--no-renames', '--unified=0', '--text', '-m', c]).split('\n')) {
      if (!left && l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, '').replace(/\t$/, ''); if (file !== '/dev/null') lookName(file, at); continue; }
      const h = left ? null : /^@@+ .*?\+(\d+)(?:,(\d+))? @@/.exec(l);
      if (h) { n = Number(h[1]); left = Number(h[2] ?? 1); continue; }
      if (left && l.startsWith('+') && left--) look(l.slice(1), `${at} ${shown(file)}:${n++}`, file);
    }
  }
  scanned = `커밋 ${commits.length}개`;
} else {
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  for (const f of new Set(files)) {
    lookName(f, '작업 폴더');
    let text;
    try { text = readFileSync(f, 'latin1').includes('\0') ? readFileSync(f, 'latin1') : readFileSync(f, 'utf8'); } catch { continue; } // 지운 파일·서브모듈
    text.split('\n').forEach((l, i) => look(l, `${shown(f)}:${i + 1}`, f));
  }
  scanned = `파일 ${files.length}개`;
}

const unique = [...new Set(found)];
for (const f of unique) console.error(`  ${f}`);
const names = terms.length ? `이름 ${terms.length}개와 일반 규칙` : '일반 규칙만(사내 이름 목록이 없음: SINCLAIR_PRIVATE_TERMS 또는 .private-terms)';
console.log(`check-private: ${scanned}, ${names} — ${unique.length ? `${unique.length}곳에서 찾음. 값은 보이지 않는다` : '없음'}`);
process.exit(unique.length ? 1 : 0);
