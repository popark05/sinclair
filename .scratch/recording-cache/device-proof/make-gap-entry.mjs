// 실제 녹화한 YouTube 항목을 '검색어 입력 앞에서 끊긴 gap 항목'으로 바꿔 저장소에 넣는다(재생 → 이어받기 경로를 실기기로 확인하려는 합성 입력). 원본은 <RUN_DIR>/original-entry.json 에 보관.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
// 사용: make-gap-entry.mjs <port> <runDir> [testId app instruction] — 생략하면 Android YouTube 항목
const [port, runDir, testId = 'YouTube 에서 검색한다', app = 'com.google.android.youtube', instruction = 'YouTube 앱에서 "florence guerin 영화" 를 검색해 검색 결과 목록을 연다'] = process.argv.slice(2);
const f = { testId, engine: 'mobile', app, instruction, callIndex: 0 };
const key = createHash('sha256').update(JSON.stringify(['rc-1', (process.env.CACHE_POLICY ?? 'exact/8'), f.testId, f.engine, f.app, f.instruction, f.callIndex])).digest('hex');
const url = `http://127.0.0.1:${port}/cache/${key}`;
const orig = await (await fetch(url)).json();
writeFileSync(`${runDir}/original-entry.json`, JSON.stringify(orig));
const gap = { ...orig, createdAt: new Date().toISOString(), actions: orig.actions.slice(0, 1), end: { anchors: [] }, gap: { reason: 'minted-token' } };
const res = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(gap) });
console.log(`PUT gap entry: HTTP ${res.status} actions=${gap.actions.length} (${gap.actions[0].summary}) gap=${JSON.stringify(gap.gap)}`);
