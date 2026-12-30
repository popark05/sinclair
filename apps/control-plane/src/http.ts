// HTTP 표면. 127.0.0.1 에만 바인딩한다. 인증은 아직 없다(티켓 범위 밖).
//   POST /ingest             RunEvent[] 배치 → IngestResponse
//   GET  /runs               run 요약 목록
//   GET  /runs/:id           RunView (projection.ts)
//   POST /cycles             { cycleId?, build, targets[](이름 | {id, platform, model?, osVersion?}), requiredTags?, suite?{tests,tags?,retries?,excludeTags?,trace?}, retryLimit? } → CycleRecord (201)
//   GET  /cycles             CycleRecord 목록
//   GET  /cycles/:id         CycleView (verdict.ts: 상태·Verdict·매트릭스)
//   GET  /cycles/summary     최신순 Cycle 요약(상태·Verdict·진행률, ?limit=) — Console 목록
//   GET  /cycles/:id/usage   모델 호출·토큰·캐시 적중률(합계·타깃별·테스트별, 대체된 Run 포함)
//   GET  /tests/history      최근 N Cycle 의 테스트별 셀·통계·flaky 비율(?limit=&testId=)
//   GET  /console/*          Console 정적 파일(--console-dir 일 때)
//   GET  /issues             최근 N Cycle 의 실패를 서명으로 묶은 Issue(발생·테스트·추천·사람 분류, ?limit=)
//   PUT  /issues/:id         { category: product|test|infra|flaky|null, note?, ticketUrl? } 사람의 분류
//   PUT  /artifacts/:runId/:key  신고된 아티팩트 바이트(201) | 400 키 | 404 run | 409 신고 안 됨 | 413
//   GET  /artifacts/:runId/:key  그 바이트(content-type 은 확장자)
//   POST /cycles/:id/runs    { targetId, runId?, kind?: tests|explore, explore?: { goal, budget } } → RunRegistration (201)
//   POST /runs/claim         { agentId, targetId?, devices?, targets?, namedDevices? } → { run(lease.deviceId), leaseTtlMs, warning? } (200) | 없음 (204)
//                            targetId 없으면 서버가 고른다: 이름 타깃은 targets 에 선언됐을 때, 조건 타깃은 맞는 빈 기기가 있을 때
//   POST /runs/:id/heartbeat { agentId } → { expiresAt } (200) | 409 not-owner·replaced | 404
//   PUT  /fleet/nodes/:agentId { devices[] } → { ttlMs } (200) | 400 — 노드의 기기 보고(통째 교체)
//   GET  /fleet              → FleetView(노드별 기기와 idle/untrusted/offline). 보고가 끊긴 지 보존 기간(nodeRetentionMs)이 지난 노드는 이때 지운다
//   GET|PUT|DELETE /cache/:key → 녹화 캐시 항목(recording-cache 05): GET 200 | 404, PUT 204 | 400(키·항목 검증), DELETE 204. 노드들이 공유한다
//   GET /cache?app=&q=&limit= → 녹화 요약(recording-edit 02), GET /cache/:key/previous → 바로 앞 모습 | 404, POST /cache/:key/restore → { outcome } | 404
//   DELETE /fleet/nodes/:agentId → 204 | 404 | 409 node-online — offline 노드 기록 삭제(다시 보고하면 새로 나타난다)
//   GET  /studio/releases/latest?arch=arm64|x64 → LatestRelease | 404 배포 없음(studio-update 02, --studio-releases-dir)
//   GET  /studio/releases/files/:name → 목록(latest-mac.json)에 적힌 zip 바이트만
//   POST /graphs             graph.json(sg-1) → { graphId, created, missing: 그림이 없는 화면 id[] } (201 처음 | 200 이미 있음) | 400 | 413 (spec 0009)
//   GET  /graphs             그래프 목록(최근에 올린 것부터, 100개까지)
//   GET  /graphs/:id         { summary, graph, shots: 그림이 있는 화면 id[] }
//   GET  /graphs/:id/results?limit= → 화면 id 마다 이 그래프로 만든 테스트의 최근 결과(최근 N Cycle 에서)
//   PUT  /graphs/:id/screens/:screen 화면 그림(PNG·JPEG, 201) | 400 그림이 아님 | 404 없는 그래프·화면 | 413
//   GET  /graphs/:id/screens/:screen 그 그림
//   GET  /health             200
import { createOpenRequestStore, parseOpenRequest } from './studio-open.ts';
import { createStudioReleases } from './studio-releases.ts';
import http from 'node:http';
import { pipeline } from 'node:stream/promises';
import * as fs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { randomUUID } from 'node:crypto';
import { ingestBatch } from './ingest.ts';
import { GRAPH_ID, KNOWN_FINDINGS_LIMITS, parseScreenGraph, SCREEN_ID, TRACE_MODES, type TraceMode } from '@sinclair/protocol';
import { projectRun, type RunView } from './projection.ts';
import type { EventStore } from './store.ts';
import { createMemoryCycleStore, type CycleStore, type RunRegistration } from './cycle-store.ts';
import { MAX_RETRY_LIMIT, type CycleView } from './verdict.ts';
import { matchesTarget, parseCycleTargets, parseNodeReport, parseCacheEntry, parseExploreRunSpec, CACHE_KEY, type ExploreRunSpec, type NodeDevice } from '@sinclair/protocol';
import { buildFleetView, createMemoryFleetStore, type FleetStore } from './fleet.ts';
import { buildCycleView, sweepAbandoned, sweepAllAbandoned } from './cycle-view.ts';
import { cycleUsage, testHistory } from './insights.ts';
import { ISSUE_ID, createMemoryIssueStore, listIssues, parseTriage, type IssueStore } from './issues.ts';
import { createMemoryRecordingLibrary, type RecordingLibrary } from './recording-library.ts';
import { createMemoryGraphStore, graphResults, imageType, type GraphStore } from './graphs.ts';
import { graphId } from '@sinclair/screen-graph';
import { ARTIFACT_KEY, ARTIFACT_MIME, DEFAULT_MAX_ARTIFACT_BYTES, createMemoryArtifactStore, type ArtifactStore } from './artifacts.ts';

export interface ControlPlaneOptions {
  port?: number;
  host?: string;
  maxBodyBytes?: number;
  /** Cycle/Run 등록 저장소. 없으면 인메모리 */
  cycles?: CycleStore;
  /** Fleet 노드 보고 저장소. 없으면 인메모리 */
  fleet?: FleetStore;
  /** 클레임 lease 수명(기본 60초). 버려진 Run 판정 유예도 같은 값이다. 에이전트는 이 값의 1/3 마다 heartbeat 한다. 한 테스트가 1분 넘게 조용할 수 있어 짧게 잡지 않는다 */
  leaseTtlMs?: number;
  /** 보고가 끊긴 노드 기록을 남겨 두는 기간(ms). 기본 7일 */
  nodeRetentionMs?: number;
  /** 테스트용 시계 */
  now?: () => number;
  /** Console 빌드 디렉터리. 있으면 /console 에서 정적으로 서빙한다(없으면 API 만) */
  consoleDir?: string;
  /** Issue 분류 저장소(없으면 메모리) */
  issues?: IssueStore;
  /** 녹화 캐시 공유 저장소(없으면 메모리) */
  recordingCache?: RecordingLibrary;
  /** 아티팩트 저장소(없으면 메모리) */
  artifacts?: ArtifactStore;
  /** 화면 그래프 저장소(없으면 메모리) */
  graphs?: GraphStore;
  /** 아티팩트·그래프·화면 그림 하나의 상한 */
  maxArtifactBytes?: number;
  /** Studio 업데이트 배포 디렉터리(zip + latest-mac.json). 없으면 /studio/releases 는 404 */
  studioReleasesDir?: string;
}

/** Cycle 목록 한 줄(Console 의 Cycle 목록). 진행률은 판정에 들어가는 Run(대체되지 않은 것) 기준 */
export interface CycleSummary {
  cycleId: string; build: string; targets: string[]; createdAt: string;
  state: CycleView['state']; verdict: CycleView['verdict'];
  runs: { total: number; finished: number };
}
const DEFAULT_SUMMARY_LIMIT = 50;
const MAX_GRAPH_LIST = 100;
/** 요약은 Cycle 마다 모든 Run 의 이벤트를 읽어 투영한다(인증 없는 서버에서 한 요청이 이벤트 루프를 오래 붙잡지 않게) */
const MAX_SUMMARY_LIMIT = 100;
/** GET 경로와 겹쳐 Cycle id 로 쓸 수 없는 이름 */
const RESERVED_CYCLE_IDS = new Set(['summary']);

/** Console 정적 파일 경로 해석: 루트 안의 절대 경로, 아니면 undefined. 역슬래시·NUL·.. 조각은 받지 않는다(Windows 구분자로 루트를 벗어나지 못하게) */
export function resolveConsoleFile(root: string, rel: string, p: typeof nodePath = nodePath): string | undefined {
  if (/[\\\0]/.test(rel) || rel.split('/').some((seg) => seg === '..')) return undefined;
  const file = p.resolve(root, `.${p.posix.normalize(`/${rel}`)}`);
  return file === p.resolve(root) || file.startsWith(p.resolve(root) + p.sep) ? file : undefined;
}
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

/** 보고가 끊긴 노드 기록의 보존 기간: 7일. 주말을 넘겨 꺼 둔 노드도 월요일에 플릿에서 보인다 */
export const DEFAULT_NODE_RETENTION_MS = 7 * 24 * 3600_000;
export const DEFAULT_LEASE_TTL_MS = 60_000;
/** 러너 MAX_RETRIES 와 같은 값. apps 는 러너를 import 하지 않으므로 숫자를 따로 둔다(apps/runner-agent/test/args.test.ts 가 같음을 확인) */
export const MAX_SUITE_RETRIES = 5;

/** /ingest 본문 상한. 인증이 없으므로 같은 호스트의 다른 프로세스가 메모리를 채우지 못하게 막는다.
 *  Reporter 배치(03)는 수백 이벤트 × 수 KB 라 1 MB 안에 든다 */
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024;
export interface ControlPlaneServer { port: number; close(): Promise<void> }

export interface RunSummary { runId: string; state: RunView['state']; cycleId?: string; targetId?: string; startedAt?: string; finishedAt?: string; attempts: number }

export function summarizeRun(view: RunView): RunSummary {
  return {
    runId: view.runId, state: view.state, ...(view.cycleId ? { cycleId: view.cycleId } : {}), ...(view.targetId ? { targetId: view.targetId } : {}),
    ...(view.startedAt ? { startedAt: view.startedAt } : {}), ...(view.finishedAt ? { finishedAt: view.finishedAt } : {}), attempts: view.attempts.length,
  };
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 생략 가능하되, 있으면 비어 있지 않은 문자열 */
const optionalId = (v: unknown): v is string | undefined => v === undefined || (typeof v === 'string' && v.length > 0);
const TERMINAL_CYCLE = new Set(['finished', 'expired', 'cancelled']);

export async function serveControlPlane(store: EventStore, opts: ControlPlaneOptions = {}): Promise<ControlPlaneServer> {
  const cycles = opts.cycles ?? createMemoryCycleStore();
  const fleet = opts.fleet ?? createMemoryFleetStore();
  // 노드 보고 TTL 은 Run lease TTL 과 같다: 같은 노드의 heartbeat 와 보고가 같은 박자로 끊기고 살아난다(노드는 TTL/3 마다 보고)
  const nodeTtlMs = (): number => opts.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  /** "ms 이상 보고하지 않음" 의 기준 시각: 저장소는 reportedAt < 기준 을 지우므로 1ms 뒤로(offline 규칙 now - reportedAt >= TTL 과 같은 경계) */
  const notReportedFor = (ms: number, nowMs = (opts.now ?? Date.now)()): string => new Date(nowMs - ms + 1).toISOString();
  /** 지금 바쁜 기기 → Run. 끝난 Run(run.finished 가 들어옴)의 기기는 lease 가 남아 있어도 풀린 것으로 본다. 바쁜 기기는 노드마다 몇 대라 Run 이벤트 조회가 싸다 */
  const busyDevices = async (nowMs: number): Promise<{ busy: Map<string, string>; finished: Set<string> }> => {
    const busy = new Map<string, string>();
    const finished = new Set<string>();
    for (const l of await cycles.deviceLeases(nowMs)) {
      if (projectRun(await store.eventsForRun(l.runId)).finishedAt !== undefined) finished.add(l.runId);
      else busy.set(l.deviceId, l.runId);
    }
    return { busy, finished };
  };
  const sweepOpts = () => ({ nowMs: (opts.now ?? Date.now)(), graceMs: opts.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS });
  /** 같은 Cycle 의 다른 탐색 Run 이 보고한 발견 요약(issue 먼저, 그 안에서 보고 순, 같은 요약은 하나, KNOWN_FINDINGS_LIMITS.count 개까지) */
  const knownFindingsFor = async (cycleId: string, exceptRunId: string): Promise<string[]> => {
    const issues = new Set<string>(), warnings = new Set<string>();
    for (const r of await cycles.runsForCycle(cycleId)) {
      if (r.kind !== 'explore' || r.runId === exceptRunId) continue;
      for (const e of await store.eventsForRun(r.runId)) if (e.type === 'finding.recorded') (e.finding.kind === 'issue' ? issues : warnings).add(e.finding.summary);
    }
    return [...new Set([...issues, ...warnings])].slice(0, KNOWN_FINDINGS_LIMITS.count);
  };
  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  /** 본문을 JSON 으로 읽는다. 상한을 넘으면 413 을 보내고 undefined, 파싱 실패면 400 을 보내고 undefined */
  const openRequests = createOpenRequestStore(opts.now ?? Date.now);
  const readJson = async (req: http.IncomingMessage, res: http.ServerResponse, limit = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES): Promise<{ body: unknown } | undefined> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > limit) {
        // 나머지 본문은 버리고 응답 뒤 연결을 닫는다(destroy 하면 클라이언트가 응답을 못 받는다)
        req.resume();
        res.writeHead(413, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify({ error: `본문이 ${limit} 바이트를 넘음` }));
        return undefined;
      }
      chunks.push(c as Buffer);
    }
    try { return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }; } catch { json(res, 400, { error: 'JSON 파싱 실패' }); return undefined; }
  };
  /** Console 정적 파일. 실제 파일이 있으면 그것(자산), 없으면 화면 경로로 보고 index.html — 점이 든 경로(app-1.2.3 같은 Cycle id)도 화면이다.
   *  assets/ 아래의 없는 파일만 404(빌드가 바뀐 뒤 옛 자산 요청). 심링크로 루트 밖을 가리키는 파일은 주지 않는다 */
  const consoleRoot = opts.consoleDir ? nodePath.resolve(opts.consoleDir) : undefined;
  const serveConsole = async (req: http.IncomingMessage, res: http.ServerResponse, rel: string): Promise<void> => {
    const root = consoleRoot!;
    const file = resolveConsoleFile(root, rel);
    if (!file) return json(res, 404, { error: '없음' });
    const isFile = await fs.stat(file).then((st) => st.isFile(), () => false);
    if (!isFile && rel.startsWith('/assets/')) return json(res, 404, { error: '없음' });
    const target = isFile ? file : nodePath.join(root, 'index.html');
    try {
      const real = await fs.realpath(target);
      const realRoot = await fs.realpath(root);
      if (real !== realRoot && !real.startsWith(realRoot + nodePath.sep)) return json(res, 404, { error: '없음' });
      const body = await fs.readFile(real);
      // 해시가 붙은 assets/ 만 오래 캐시, 그 밖(index.html 등)은 늘 새로 — 새 배포가 바로 보이게
      const immutable = rel.startsWith('/assets/') && isFile;
      res.writeHead(200, { 'content-type': MIME[nodePath.extname(target)] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      json(res, 404, { error: '없음' });
    }
  };
  const releases = opts.studioReleasesDir ? createStudioReleases(opts.studioReleasesDir) : undefined;
  const artifacts = opts.artifacts ?? createMemoryArtifactStore();
  const graphs = opts.graphs ?? createMemoryGraphStore();
  /** 그림은 한 그래프의 것이 잇달아 온다: 그때마다 큰 그래프 파일을 다시 읽지 않게. 내용이 id 라 바뀌지 않는다 */
  let lastGraph: { id: string; screens: Set<string> } | undefined;
  const issues = opts.issues ?? createMemoryIssueStore();
  const recordingCache = opts.recordingCache ?? createMemoryRecordingLibrary();
  /** 본문 바이트. 상한을 넘으면 413 을 보내고 undefined */
  const readBytes = async (req: http.IncomingMessage, res: http.ServerResponse, limit: number): Promise<Uint8Array | undefined> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > limit) { req.resume(); res.writeHead(413, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify({ error: `아티팩트가 ${limit} 바이트를 넘음` })); return undefined; }
      chunks.push(c as Buffer);
    }
    return new Uint8Array(Buffer.concat(chunks));
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (consoleRoot && (req.method === 'GET' || req.method === 'HEAD')) {
        if (url.pathname === '/') { res.writeHead(302, { location: '/console/' }).end(); return; }
        if (url.pathname === '/console' || url.pathname.startsWith('/console/')) {
          let rel: string;
          try { rel = decodeURIComponent(url.pathname.slice('/console'.length)); } catch { return json(res, 400, { error: '경로 인코딩이 잘못됨' }); }
          return serveConsole(req, res, rel);
        }
      }
      let parts: string[];
      try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { return json(res, 400, { error: '경로 인코딩이 잘못됨' }); }
      // 아티팩트: run 이 이벤트로 신고한 키만 받는다(아무 파일이나 쌓이지 않게). 키는 경로 문자 없는 파일 이름
      if (parts[0] === 'artifacts' && parts.length === 3 && (req.method === 'PUT' || req.method === 'GET')) {
        const [, runId, key] = parts as [string, string, string];
        if (!ARTIFACT_KEY.test(key)) return json(res, 400, { error: '아티팩트 키가 올바르지 않음' });
        if (req.method === 'GET') {
          const bytes = await artifacts.get(runId, key);
          if (!bytes) return json(res, 404, { error: '없는 아티팩트' });
          res.writeHead(200, { 'content-type': ARTIFACT_MIME[nodePath.extname(key).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' }).end(bytes);
          return;
        }
        const stored = await store.eventsForRun(runId);
        if (stored.length === 0) return json(res, 404, { error: '모르는 run' });
        // 신고한 키만: 테스트 시도의 실패 스냅샷(attempt.finished) 또는 탐색 발견의 근거(finding.recorded, spec 0003)
        const declared = stored.some((e) => (e.type === 'attempt.finished' && e.artifacts.some((a) => a.key === key)) || (e.type === 'finding.recorded' && (e.finding.artifacts ?? []).some((a) => a.key === key)));
        if (!declared) return json(res, 409, { error: `run ${runId} 이 신고하지 않은 아티팩트: ${key}` });
        const bytes = await readBytes(req, res, opts.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES);
        if (!bytes) return;
        await artifacts.put(runId, key, bytes);
        return json(res, 201, { runId, key, bytes: bytes.length });
      }
      // 화면 그래프(spec 0009)
      if (req.method === 'POST' && url.pathname === '/graphs') {
        const read = await readJson(req, res, opts.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES);
        if (!read) return;
        const parsed = parseScreenGraph(read.body);
        if (!parsed.ok) return json(res, 400, { error: '화면 그래프가 올바르지 않음', errors: parsed.errors.slice(0, 20) });
        const id = graphId(parsed.value);
        const known = await graphs.get(id);
        lastGraph = undefined;
        await graphs.put(id, parsed.value, new Date((opts.now ?? Date.now)()).toISOString());
        const have = new Set(await graphs.shots(id));
        return json(res, known ? 200 : 201, { graphId: id, created: !known, missing: parsed.value.screens.filter((s) => s.screenshot && !have.has(s.id)).map((s) => s.id) });
      }
      if (req.method === 'GET' && url.pathname === '/graphs') return json(res, 200, (await graphs.list()).slice(0, MAX_GRAPH_LIST));
      if (parts[0] === 'graphs' && parts.length >= 2) {
        const id = parts[1]!;
        if (!GRAPH_ID.test(id)) return json(res, 400, { error: '그래프 id 가 올바르지 않음' });
        if (parts.length === 4 && parts[2] === 'screens' && (req.method === 'PUT' || req.method === 'GET')) {
          const screen = parts[3]!;
          if (!SCREEN_ID.test(screen)) return json(res, 400, { error: '화면 id 가 올바르지 않음' });
          if (req.method === 'GET') {
            const bytes = await graphs.getShot(id, screen);
            const type = bytes && imageType(bytes);
            if (!type) return json(res, 404, { error: '없는 화면 그림' });
            res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(bytes);
            return;
          }
          // 그래프에 있는 화면만 받는다(아무 파일이나 쌓이지 않게)
          if (lastGraph?.id !== id) lastGraph = { id, screens: new Set((await graphs.get(id))?.graph.screens.map((s) => s.id)) };
          if (!lastGraph.screens.has(screen)) return json(res, 404, { error: `그래프 ${id} 에 없는 화면: ${screen}` });
          const bytes = await readBytes(req, res, opts.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES);
          if (!bytes) return;
          if (!imageType(bytes)) return json(res, 400, { error: 'PNG·JPEG 그림이 아님' });
          await graphs.putShot(id, screen, bytes);
          return json(res, 201, { graphId: id, screen, bytes: bytes.length });
        }
        if (req.method === 'GET' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'results'))) {
          const found = await graphs.get(id);
          if (!found) return json(res, 404, { error: '모르는 그래프' });
          if (parts.length === 2) return json(res, 200, { ...found, shots: await graphs.shots(id) });
          const limitText = url.searchParams.get('limit') ?? '20';
          const limit = Number(limitText);
          if (!/^\d+$/.test(limitText) || limit < 1 || limit > 50) return json(res, 400, { error: 'limit 는 1~50 정수여야 함(Cycle 마다 이벤트를 읽는다)' });
          return json(res, 200, await graphResults(store, cycles, id, limit));
        }
      }
      if (req.method === 'POST' && url.pathname === '/ingest') {
        const read = await readJson(req, res);
        if (!read) return;
        if (!Array.isArray(read.body)) return json(res, 400, { error: '본문은 RunEvent 배열이어야 함' });
        return json(res, 200, await ingestBatch(store, read.body));
      }
      if (req.method === 'POST' && url.pathname === '/cycles') {
        const read = await readJson(req, res);
        if (!read) return;
        const b = read.body;
        if (!isRecord(b) || typeof b.build !== 'string' || !b.build) return json(res, 400, { error: 'build(문자열)와 targets 가 필요함' });
        // 타깃은 이름 문자열(노드가 선언) 또는 기기 선택 조건(device-fleet 03). 같은 이름 문자열은 예전처럼 합치고, 조건이 낀 같은 id 만 거부한다
        const targets = parseCycleTargets(b.targets);
        if (!targets.ok) return json(res, 400, { error: 'targets 가 올바르지 않음', errors: targets.errors });
        if (b.requiredTags !== undefined && !isStringArray(b.requiredTags)) return json(res, 400, { error: 'requiredTags 는 문자열 배열이어야 함' });
        if (typeof b.cycleId === 'string' && RESERVED_CYCLE_IDS.has(b.cycleId)) return json(res, 400, { error: `cycleId ${b.cycleId} 는 쓸 수 없음(예약어)` });
        if (!optionalId(b.cycleId)) return json(res, 400, { error: 'cycleId 는 비어 있지 않은 문자열이어야 함' });
        if (b.suite !== undefined && (!isRecord(b.suite) || typeof b.suite.tests !== 'string' || !b.suite.tests || (b.suite.tags !== undefined && !isStringArray(b.suite.tags)))) return json(res, 400, { error: 'suite 는 { tests: 문자열, tags?: 문자열 배열, retries?: 정수 } 이어야 함' });
        if (isRecord(b.suite) && b.suite.retries !== undefined && (typeof b.suite.retries !== 'number' || !Number.isInteger(b.suite.retries) || b.suite.retries < 0 || b.suite.retries > MAX_SUITE_RETRIES)) return json(res, 400, { error: `suite.retries 는 0~${MAX_SUITE_RETRIES} 의 정수여야 함` });
        // 제외 태그(spec 0003): 이 태그의 테스트는 러너가 돌지 않는다(버그 배시 재현 테스트 @bugbash). 빈 문자열은 받지 않는다
        if (isRecord(b.suite) && b.suite.excludeTags !== undefined && (!isStringArray(b.suite.excludeTags) || b.suite.excludeTags.some((t) => !t.replace(/^@/, '').trim()))) return json(res, 400, { error: 'suite.excludeTags 는 비어 있지 않은 태그 문자열 배열이어야 함' });
        if (isRecord(b.suite) && b.suite.trace !== undefined && !(TRACE_MODES as readonly unknown[]).includes(b.suite.trace)) return json(res, 400, { error: `suite.trace 는 ${TRACE_MODES.join('|')} 중 하나여야 함` });
        if (b.retryLimit !== undefined && (typeof b.retryLimit !== 'number' || !Number.isInteger(b.retryLimit) || b.retryLimit < 0 || b.retryLimit > MAX_RETRY_LIMIT)) return json(res, 400, { error: `retryLimit 은 0~${MAX_RETRY_LIMIT} 의 정수여야 함` });
        const suite = b.suite as { tests: string; tags?: string[]; retries?: number; excludeTags?: string[]; trace?: TraceMode } | undefined;
        const cycle = {
          ...(typeof b.retryLimit === 'number' ? { retryLimit: b.retryLimit } : {}),
          cycleId: b.cycleId ?? randomUUID(), build: b.build, targets: targets.ids, ...(Object.keys(targets.selectors).length ? { targetSelectors: targets.selectors } : {}), requiredTags: (b.requiredTags as string[] | undefined) ?? [],
          ...(suite ? { suite: { tests: suite.tests, ...(suite.tags ? { tags: suite.tags } : {}), ...(suite.retries !== undefined ? { retries: suite.retries } : {}), ...(suite.excludeTags?.length ? { excludeTags: suite.excludeTags.map((t) => t.replace(/^@/, '').trim()) } : {}), ...(suite.trace ? { trace: suite.trace } : {}) } } : {}), createdAt: new Date().toISOString(),
        };
        if ((await cycles.createCycle(cycle)) === 'duplicate') return json(res, 409, { error: `Cycle ${cycle.cycleId} 가 이미 있음`, code: 'cycle-exists' });
        return json(res, 201, cycle);
      }
      if (req.method === 'GET' && url.pathname === '/cycles') return json(res, 200, await cycles.listCycles());
      // Console 의 Cycle 목록: 최신순 N 개의 상태·Verdict·진행률. Cycle 마다 이벤트를 읽으므로 limit 로 묶는다("summary" 라는 cycleId 는 쓸 수 없다)
      if (req.method === 'GET' && url.pathname === '/cycles/summary') {
        const limitText = url.searchParams.get('limit') ?? String(DEFAULT_SUMMARY_LIMIT);
        const limit = Number(limitText);
        if (!/^\d+$/.test(limitText) || limit < 1 || limit > MAX_SUMMARY_LIMIT) return json(res, 400, { error: `limit 는 1~${MAX_SUMMARY_LIMIT} 정수여야 함` });
        const all = (await cycles.listCycles()).map((c, i) => ({ c, i })).sort((a, b) => b.c.createdAt.localeCompare(a.c.createdAt) || b.i - a.i).slice(0, limit);
        const out: CycleSummary[] = [];
        for (const { c } of all) {
          const view = await buildCycleView(store, cycles, c.cycleId);
          if (!view) continue;
          const counted = view.runs.filter((r) => !r.replacedBy);
          out.push({ cycleId: c.cycleId, build: c.build, targets: c.targets, createdAt: c.createdAt, state: view.state, verdict: view.verdict,
            runs: { total: counted.length, finished: counted.filter((r) => r.state === 'finished' || r.state === 'cancelled' || r.state === 'infra-failed').length } });
        }
        return json(res, 200, out);
      }
      if (req.method === 'GET' && parts[0] === 'cycles' && parts.length === 2) {
        // 조회도 정리 시점이다: 별도 스케줄러 없이 클레임·조회에서 버려진 Run 을 닫는다
        await sweepAbandoned(store, cycles, parts[1]!, sweepOpts());
        const view = await buildCycleView(store, cycles, parts[1]!);
        return view ? json(res, 200, view) : json(res, 404, { error: '모르는 Cycle' });
      }
      if (req.method === 'GET' && parts[0] === 'cycles' && parts.length === 3 && parts[2] === 'usage') {
        const usage = await cycleUsage(store, cycles, parts[1]!);
        return usage ? json(res, 200, usage) : json(res, 404, { error: '모르는 Cycle' });
      }
      // Issue: 최근 N Cycle(기본 20, 최대 50)의 실패를 서명으로 묶은 목록과 사람이 단 분류
      // 녹화 라이브러리(recording-edit 02): 목록·앞 모습·되돌리기(Studio 녹화 탭)
      if (req.method === 'GET' && parts[0] === 'cache' && parts.length === 1) {
        const limitText = url.searchParams.get('limit') ?? '100';
        const limit = Number(limitText);
        if (!/^\d+$/.test(limitText) || limit < 1 || limit > 500) return json(res, 400, { error: 'limit 는 1~500 정수여야 함' });
        const app = url.searchParams.get('app') || undefined, q = url.searchParams.get('q') || undefined;
        return json(res, 200, await recordingCache.list({ limit, ...(app ? { app } : {}), ...(q ? { q } : {}) }));
      }
      if (parts[0] === 'cache' && parts.length === 3 && ((req.method === 'GET' && parts[2] === 'previous') || (req.method === 'POST' && parts[2] === 'restore'))) {
        const key = parts[1]!;
        if (!CACHE_KEY.test(key)) return json(res, 400, { error: '녹화 캐시 키는 64자 소문자 16진수여야 함' });
        if (parts[2] === 'previous') { const p = await recordingCache.previous(key); return p ? json(res, 200, p) : json(res, 404, { error: '앞 모습 없음', code: 'no-previous' }); }
        const outcome = await recordingCache.restore(key);
        return outcome === 'restored' ? json(res, 200, { outcome }) : json(res, 404, { error: '되돌릴 앞 모습이 없음', code: 'no-previous' });
      }
      if (parts[0] === 'cache' && parts.length === 2 && (req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE')) {
        const key = parts[1]!;
        if (!CACHE_KEY.test(key)) return json(res, 400, { error: '녹화 캐시 키는 64자 소문자 16진수여야 함' });
        if (req.method === 'GET') {
          const entry = await recordingCache.read(key);
          return entry ? json(res, 200, entry) : json(res, 404, { error: '녹화 없음', code: 'cache-miss' });
        }
        if (req.method === 'DELETE') { await recordingCache.delete(key); res.writeHead(204).end(); return; }
        const read = await readJson(req, res);
        if (!read) return;
        const parsed = parseCacheEntry(read.body);
        if (!parsed.ok) return json(res, 400, { error: '녹화 캐시 항목이 올바르지 않음', errors: parsed.errors });
        await recordingCache.write(key, parsed.value);
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/issues') {
        const limitText = url.searchParams.get('limit') ?? '20';
        const limit = Number(limitText);
        if (!/^\d+$/.test(limitText) || limit < 1 || limit > 50) return json(res, 400, { error: 'limit 는 1~50 정수여야 함' });
        return json(res, 200, await listIssues(store, cycles, issues, { limit }));
      }
      if (req.method === 'PUT' && parts[0] === 'issues' && parts.length === 2) {
        const id = parts[1]!;
        if (!ISSUE_ID.test(id)) return json(res, 400, { error: 'Issue id 가 올바르지 않음' });
        const read = await readJson(req, res);
        if (!read) return;
        const parsed = parseTriage(read.body);
        if (!parsed.ok) return json(res, 400, { error: parsed.error });
        const prev = (await issues.get(id)) ?? {};
        const { category, ...rest } = { ...prev, ...parsed.patch };
        const next = { ...rest, ...(category ? { category } : {}), updatedAt: new Date((opts.now ?? Date.now)()).toISOString() };
        await issues.set(id, next);
        return json(res, 200, { id, ...next });
      }
      // 테스트 안정성 이력: 최근 N Cycle(기본 20). Cycle 마다 이벤트를 읽으므로 상한을 둔다
      if (req.method === 'GET' && url.pathname === '/tests/history') {
        const limitText = url.searchParams.get('limit') ?? '20';
        const limit = Number(limitText);
        if (!/^\d+$/.test(limitText) || limit < 1 || limit > 50) return json(res, 400, { error: 'limit 는 1~50 정수여야 함(Cycle 마다 이벤트를 읽는다)' });
        const testId = url.searchParams.get('testId') ?? undefined;
        return json(res, 200, await testHistory(store, cycles, { limit, ...(testId ? { testId } : {}) }));
      }
      if (req.method === 'POST' && parts[0] === 'cycles' && parts.length === 3 && parts[2] === 'runs') {
        const cycle = await cycles.getCycle(parts[1]!);
        if (!cycle) return json(res, 404, { error: '모르는 Cycle', code: 'cycle-not-found' });
        const read = await readJson(req, res);
        if (!read) return;
        const b = read.body;
        if (!isRecord(b) || typeof b.targetId !== 'string' || !cycle.targets.includes(b.targetId)) return json(res, 400, { error: `targetId 는 Cycle 의 targets(${cycle.targets.join(', ')}) 중 하나여야 함` });
        if (!optionalId(b.runId)) return json(res, 400, { error: 'runId 는 비어 있지 않은 문자열이어야 함' });
        // agentId: 등록한 에이전트가 직접 돈다(run·explore 명령) — 데몬이 그 Run 을 클레임하지 않는다
        if (!optionalId(b.agentId)) return json(res, 400, { error: 'agentId 는 비어 있지 않은 문자열이어야 함' });
        // Run 종류(spec 0003): tests(기본) 또는 explore(목표·예산이 필요)
        if (b.kind !== undefined && b.kind !== 'tests' && b.kind !== 'explore') return json(res, 400, { error: 'kind 는 tests|explore 여야 함' });
        let exploreSpec: ExploreRunSpec | undefined;
        if (b.kind === 'explore') {
          const parsed = parseExploreRunSpec(b.explore);
          if (!parsed.ok) return json(res, 400, { error: '탐색 Run 의 explore 가 올바르지 않음', errors: parsed.errors });
          exploreSpec = parsed.value;
        } else if (b.explore !== undefined) return json(res, 400, { error: 'explore 는 kind explore 에만 쓴다' });
        // 끝난 Cycle 의 Verdict 는 바뀌지 않아야 하므로 Run 을 더 받지 않는다
        const current = await buildCycleView(store, cycles, cycle.cycleId);
        // 클라이언트가 상태 코드만으로 "끝난 Cycle" 과 "이미 있는 Run" 을 가를 수 없으므로 code 를 함께 준다
        if (current && TERMINAL_CYCLE.has(current.state)) return json(res, 409, { error: `Cycle ${cycle.cycleId} 은 이미 ${current.state} 라 Run 을 등록할 수 없음`, code: 'cycle-finished' });
        const run: RunRegistration = { runId: b.runId ?? randomUUID(), cycleId: cycle.cycleId, targetId: b.targetId, createdAt: new Date().toISOString(), ...(exploreSpec ? { kind: 'explore' as const, explore: exploreSpec } : {}), ...(typeof b.agentId === 'string' ? { ownedBy: b.agentId } : {}) };
        const outcome = await cycles.registerRun(run);
        if (outcome === 'duplicate') return json(res, 409, { error: `Run ${run.runId} 이 이미 등록됨`, code: 'run-exists' });
        if (outcome === 'no-cycle') return json(res, 404, { error: '모르는 Cycle', code: 'cycle-not-found' });
        return json(res, 201, run);
      }
      if (req.method === 'POST' && url.pathname === '/runs/claim') {
        const read = await readJson(req, res);
        if (!read) return;
        const b = read.body;
        if (!isRecord(b) || typeof b.agentId !== 'string' || !b.agentId) return json(res, 400, { error: 'agentId(문자열)가 필요함' });
        if (b.targetId !== undefined && (typeof b.targetId !== 'string' || !b.targetId)) return json(res, 400, { error: 'targetId 는 비어 있지 않은 문자열이어야 함' });
        if (b.devices !== undefined && !isStringArray(b.devices)) return json(res, 400, { error: 'devices 는 기기 id 문자열 배열이어야 함' });
        if (b.targets !== undefined && !isStringArray(b.targets)) return json(res, 400, { error: 'targets 는 이 노드가 맡는 이름 타깃의 문자열 배열이어야 함' });
        // namedDevices: 이름 타깃에 쓸 기기(노드가 앱 설정으로 아는 플랫폼의 기기만). 없으면 내놓은 기기 아무것이나(옛 에이전트)
        if (b.namedDevices !== undefined && (!isStringArray(b.namedDevices) || !isStringArray(b.devices) || b.namedDevices.some((d) => !(b.devices as string[]).includes(d)))) return json(res, 400, { error: 'namedDevices 는 devices 의 부분집합인 기기 id 문자열 배열이어야 함' });
        const namedDevices = b.namedDevices as string[] | undefined;
        // kinds: 이 에이전트가 돌릴 수 있는 Run 종류(spec 0003). 없으면 tests 만 — 탐색을 모르는 옛 에이전트가 탐색 Run 을 테스트로 돌리지 않게
        if (b.kinds !== undefined && (!isStringArray(b.kinds) || b.kinds.length === 0 || b.kinds.some((k) => k !== 'tests' && k !== 'explore'))) return json(res, 400, { error: 'kinds 는 tests|explore 의 비어 있지 않은 배열이어야 함' });
        const kinds = new Set((b.kinds as string[] | undefined) ?? ['tests']);
        const devices = b.devices as string[] | undefined;
        const targetId = b.targetId as string | undefined;
        // targetId 없이 클레임하면 서버가 타깃을 고른다: 그러려면 내놓을 기기가 있어야 한다
        if (targetId === undefined && !devices) return json(res, 400, { error: 'targetId 없이 클레임하려면 devices 가 필요함' });
        const declared = new Set((b.targets as string[] | undefined) ?? []);
        const ttl = opts.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
        await sweepAllAbandoned(store, cycles, sweepOpts()); // 버려진 Run 의 대체 Run 이 이 클레임에서 바로 잡히게
        const nowMs = (opts.now ?? Date.now)();
        const { finished } = devices ? await busyDevices(nowMs) : { finished: new Set<string>() };
        // 조건 타깃에 맞출 기기 속성은 Fleet 보고에서 안다(플랫폼·모델·OS 는 거의 바뀌지 않는다). 보고하지 않은 기기는 조건 타깃을 받지 못한다
        const known = new Map<string, NodeDevice>();
        // 보고가 끊긴(offline) 노드의 기록은 쓰지 않는다: 오래된 속성으로 맞추지 않게. 클레임하는 노드 자신의 기록이 있으면 그것이 우선
        if (devices) for (const n of await fleet.listNodes()) {
          if (n.agentId !== b.agentId && nowMs - Date.parse(n.reportedAt) >= nodeTtlMs()) continue;
          for (const d of n.devices) if (!known.has(d.id) || n.agentId === b.agentId) known.set(d.id, d);
        }
        const cycleCache = new Map<string, Awaited<ReturnType<typeof cycles.getCycle>>>();
        const eligible = async (reg: RunRegistration): Promise<boolean | readonly string[]> => {
          if (!kinds.has(reg.kind ?? 'tests')) return false;
          if (!cycleCache.has(reg.cycleId)) cycleCache.set(reg.cycleId, await cycles.getCycle(reg.cycleId));
          const selector = cycleCache.get(reg.cycleId)?.targetSelectors?.[reg.targetId];
          if (selector) {
            if (!devices) return false; // 기기 없이 클레임하는 구버전은 조건을 확인할 수 없다
            const fit = devices.filter((id) => { const d = known.get(id); return !!d && matchesTarget(d, selector); });
            return fit.length ? fit : false;
          }
          // 이름 타깃: targetId 로 직접 청했거나(기존 방식) 노드가 그 이름을 맡겠다고 선언했을 때. namedDevices 가 있으면 그 기기에만(다른 플랫폼 기기로 받지 않게)
          if (!(targetId !== undefined || declared.has(reg.targetId))) return false;
          if (namedDevices === undefined) return true;
          const fit = (devices ?? []).filter((id) => namedDevices.includes(id));
          return fit.length ? fit : false;
        };
        const run = await cycles.claimRun(targetId, b.agentId, nowMs, ttl, async (runId) => (store.hasEvents ? store.hasEvents(runId) : (await store.eventsForRun(runId)).length > 0), { ...(devices ? { devices, finishedRuns: finished } : {}), eligible });
        if (!run) { res.writeHead(204).end(); return; }
        const cycle = await cycles.getCycle(run.cycleId);
        // 구버전 에이전트(devices 없음)도 지금처럼 Run 을 받는다. 다만 기기 lease 가 없어 같은 기기를 다른 Run 이 동시에 쓸 수 있음을 알린다
        const warning = devices ? undefined : '기기 없이 클레임함: 기기 lease 가 없어 다른 Run 과 같은 기기를 동시에 쓸 수 있음(에이전트를 올리면 사라진다)';
        // 대체 Run: 앞 Run 에서 결과가 확정된 케이스는 건너뛴다(replacement-remaining 02)
        // 탐색 Run: 같은 Cycle 의 다른 탐색이 이미 보고한 발견(같은 요약은 하나) — 에이전트가 목표에 붙여 다시 기록하지 않게(버그 배시 후속 ⑥)
        const knownFindings = run.kind === 'explore' ? await knownFindingsFor(run.cycleId, run.runId) : [];
        return json(res, 200, { run, leaseTtlMs: ttl, ...(cycle?.suite ? { suite: cycle.suite } : {}), ...(run.settled?.length ? { skipTests: run.settled } : {}), ...(knownFindings.length ? { knownFindings } : {}), ...(warning ? { warning } : {}) });
      }
      if (req.method === 'POST' && parts[0] === 'runs' && parts.length === 3 && parts[2] === 'heartbeat') {
        const read = await readJson(req, res);
        if (!read) return;
        const b = read.body;
        if (!isRecord(b) || typeof b.agentId !== 'string' || !b.agentId) return json(res, 400, { error: 'agentId(문자열)가 필요함' });
        const result = await cycles.heartbeat(parts[1]!, b.agentId, (opts.now ?? Date.now)(), opts.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS);
        if (result.outcome === 'no-run') return json(res, 404, { error: '모르는 Run', code: 'run-not-found' });
        if (result.outcome === 'not-owner') return json(res, 409, { error: '이 에이전트의 lease 가 아님', code: 'not-owner' });
        // 에이전트는 409 를 lease 상실로 보고 러너를 취소한다(대체 Run 이 그 몫을 돌린다)
        if (result.outcome === 'replaced') return json(res, 409, { error: `버려진 Run 으로 정리돼 ${result.replacedBy} 로 대체됨`, code: 'replaced', replacedBy: result.replacedBy });
        return json(res, 200, { expiresAt: result.expiresAt });
      }
      if (req.method === 'PUT' && parts[0] === 'fleet' && parts[1] === 'nodes' && parts.length === 3) {
        const agentId = parts[2]!; // filter(Boolean) 로 빈 id 는 이 경로에 오지 않는다
        const read = await readJson(req, res);
        if (!read) return;
        const parsed = parseNodeReport(read.body);
        if (!parsed.ok) return json(res, 400, { error: '노드 보고가 올바르지 않음', errors: parsed.errors });
        await fleet.reportNode(agentId, parsed.value, (opts.now ?? Date.now)());
        return json(res, 200, { ttlMs: nodeTtlMs() });
      }
      if (req.method === 'DELETE' && parts[0] === 'fleet' && parts[1] === 'nodes' && parts.length === 3) {
        // online 노드는 다음 보고로 곧 되살아나니 지우는 의미가 없다: 노드 TTL 안에 보고한 노드는 거부한다
        const result = await fleet.deleteNode(parts[2]!, notReportedFor(nodeTtlMs()));
        if (result === 'no-node') return json(res, 404, { error: '모르는 노드', code: 'node-not-found' });
        if (result === 'recent') return json(res, 409, { error: '보고 중인(online) 노드는 지울 수 없음 — 데몬을 멈춘 뒤 지운다', code: 'node-online' });
        res.writeHead(204).end();
        return;
      }
      // Console → Studio 열기 요청(studio-console 05)
      if (req.method === 'POST' && url.pathname === '/studio/open-requests') {
        const read = await readJson(req, res);
        if (!read) return;
        const parsed = parseOpenRequest(read.body);
        if (!parsed.ok) return json(res, 400, { error: '열기 요청이 올바르지 않음', errors: parsed.errors });
        return json(res, 201, { id: openRequests.add(parsed.value).id });
      }
      if (req.method === 'GET' && url.pathname === '/studio/open-requests') {
        const devices = (url.searchParams.get('devices') ?? '').split(',').map((d) => d.trim()).filter(Boolean);
        if (!devices.length) return json(res, 400, { error: 'devices(쉼표로 구분한 기기 id)가 필요함' });
        return json(res, 200, { requests: openRequests.list(devices) });
      }
      if (req.method === 'POST' && parts[0] === 'studio' && parts[1] === 'open-requests' && parts.length === 4 && parts[3] === 'ack') {
        if (!openRequests.ack(parts[2]!)) return json(res, 404, { error: '모르는 열기 요청', code: 'open-request-not-found' });
        res.writeHead(204).end();
        return;
      }
      // Studio 업데이트(studio-update 02)
      if ((req.method === 'GET' || req.method === 'HEAD') && parts[0] === 'studio' && parts[1] === 'releases') {
        if (!releases) return json(res, 404, { error: '이 control-plane 은 Studio 배포를 하지 않음(--studio-releases-dir)', code: 'no-releases' });
        if (parts.length === 3 && parts[2] === 'latest') {
          const r = await releases.latest(url.searchParams.get('arch') ?? '');
          return r.ok ? json(res, 200, r.value) : json(res, r.status, { error: r.error, ...(r.status === 404 ? { code: 'no-releases' } : {}) });
        }
        if (parts.length === 4 && parts[2] === 'files') {
          const f = await releases.file(parts[3]!);
          if (!f) return json(res, 404, { error: '배포 목록에 없는 파일' });
          res.writeHead(200, { 'content-type': 'application/zip', 'content-length': f.size, 'cache-control': 'no-cache' });
          if (req.method === 'HEAD') { res.end(); return; }
          await pipeline(releases.stream(f.path), res);
          return;
        }
      }
      if (req.method === 'GET' && url.pathname === '/fleet') {
        const nowMs = (opts.now ?? Date.now)();
        await fleet.pruneNodes(notReportedFor(opts.nodeRetentionMs ?? DEFAULT_NODE_RETENTION_MS, nowMs));
        return json(res, 200, buildFleetView(await fleet.listNodes(), nowMs, nodeTtlMs(), (await busyDevices(nowMs)).busy));
      }
      if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true });
      if (req.method === 'GET' && parts[0] === 'runs' && parts.length === 1) {
        const ids = await store.runIds();
        return json(res, 200, await Promise.all(ids.map(async (id) => summarizeRun(projectRun(await store.eventsForRun(id))))));
      }
      if (req.method === 'GET' && parts[0] === 'runs' && parts.length === 2) {
        const events = await store.eventsForRun(parts[1]!);
        if (events.length === 0) return json(res, 404, { error: '모르는 run' });
        return json(res, 200, projectRun(events));
      }
      return json(res, 404, { error: '모르는 경로' });
    } catch (err) {
      // 내부 오류 내용은 로그에만 남긴다
      console.error('[control-plane]', err);
      return json(res, 500, { error: '내부 오류' });
    }
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', r));
  const addr = server.address();
  // keep-alive 로 남은 유휴 연결 때문에 close 가 매달리지 않도록 함께 끊는다
  return { port: typeof addr === 'object' && addr ? addr.port : 0, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
