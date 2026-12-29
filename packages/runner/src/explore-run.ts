// 탐색 실행(spec 0003 티켓 03): 테스트 파일 대신 목표 하나로 Run 하나를 돈다.
// run.started(kind explore) → 앱을 처음 화면에서 → runExplore. 발견마다 그 순간의 화면 트리·스크린샷을 남기고 곧바로 finding.recorded,
// 끝나면 explore.finished → run.finished. 기기·설정 오류는 던지지 않고 run.finished infra-failed 로 닫는다(Cycle 에 blocked 로 드러나게)
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { monotonicClock } from './clock.ts';
import { APP_CRASH_MAX, EngineError, type AttemptArtifact, type Engine, type RunEvent } from '@sinclair/protocol';
import { runExplore, type AgentSetup, type ExploreBudget, type ExploreResult } from '@sinclair/agent';
import { crashLine, formatDeviceLog, readDeviceLog } from './device-log.ts';
import type { Reporter } from './runner.ts';

/** 크래시 기록 읽기의 상한: 탐색 예산을 오래 쓰지 않는다. iOS 는 앱이 죽고 약 4초 뒤에 기록이 생긴다 */
const CRASH_READ_MS = 10_000;

export interface ExploreRunOptions {
  engine: Engine;
  goal: string;
  budget: ExploreBudget;
  agent: AgentSetup;
  reporter?: Reporter;
  runId?: string;
  cycleId?: string;
  targetId: string;
  agentId?: string;
  deviceId?: string;
  /** 주면 탐색 전에 그 앱을 다시 띄운다(앞 실행이 남긴 화면 위에서 탐색하지 않게). true 면 엔진의 세션 앱(기기 플랫폼에 맞게 엔진이 고른 것) */
  app?: string | true;
  /** 발견의 화면 근거(screen-tree·screenshot)를 쓸 디렉터리. 없으면 근거를 남기지 않는다 */
  artifactsDir?: string;
  signal?: AbortSignal;
}

export interface ExploreRunReport {
  runId: string;
  events: RunEvent[];
  /** 탐색이 끝까지 돌았을 때 */
  result?: ExploreResult;
  issues: number;
  warnings: number;
  /** 기기·설정 오류로 탐색을 못 했을 때의 사유(run.finished infra-failed) */
  infraError?: string;
  /** Reporter 가 알린 문제(거부된 이벤트 등) */
  reporterWarnings: string[];
}

export async function runExploreRun(opts: ExploreRunOptions): Promise<ExploreRunReport> {
  const runId = opts.runId ?? randomUUID();
  const events: RunEvent[] = [];
  const pending: Array<Promise<void>> = [];
  const clock = monotonicClock(); // run 안에서 늘 증가하는 시각(같은 밀리초 이벤트의 순서를 잃지 않게)
  const base = () => ({ schema: 1 as const, eventId: randomUUID(), runId, at: clock() });
  const emit = (ev: RunEvent): void => {
    events.push(ev);
    if (opts.reporter) pending.push(Promise.resolve().then(() => opts.reporter!.onEvent(ev)).catch(() => undefined));
  };
  const pii = opts.agent.pii;
  emit({ ...base(), type: 'run.started', ...(opts.cycleId ? { cycleId: opts.cycleId } : {}), targetId: opts.targetId, ...(opts.deviceId ? { deviceId: opts.deviceId } : {}), ...(opts.agentId ? { agentId: opts.agentId } : {}), kind: 'explore' });

  /** 발견의 근거: 그 순간의 화면 트리(개인정보 가림)와 스크린샷(픽셀은 가릴 수 없다 — 아티팩트 디렉터리는 비밀로 다룬다) */
  const capture = async (): Promise<AttemptArtifact[]> => {
    if (!opts.artifactsDir) return [];
    const obs = await opts.engine.observe({ pixels: true });
    await fs.mkdir(opts.artifactsDir, { recursive: true });
    const id = randomUUID();
    const out: AttemptArtifact[] = [];
    const treeKey = `${id}.screen-tree.json`;
    await fs.writeFile(path.join(opts.artifactsDir, treeKey), JSON.stringify({ root: pii ? pii.redactDeep(obs.root) : obs.root, atomic: obs.atomic ?? null }, null, 2));
    out.push({ kind: 'screen-tree', key: treeKey });
    if (obs.pixels) {
      const shotKey = `${id}.screenshot.png`;
      await fs.writeFile(path.join(opts.artifactsDir, shotKey), obs.pixels);
      out.push({ kind: 'screenshot', key: shotKey });
    }
    return out;
  };

  const started = Date.now();
  const hide = (t: string): string => (pii ? pii.redact(t) : t);
  /** 이미 알린 크래시. 같은 자리에서 거듭 죽어도 한 번만 */
  const seenCrashes = new Set<string>();
  /** 크래시 한 줄 → 그 기록 전체. 그 크래시를 실은 발견의 아티팩트가 된다 */
  const crashLogs = new Map<string, string>();
  const crashCheck = async (): Promise<string | undefined> => {
    const log = await readDeviceLog(opts.engine, Date.now() - started, CRASH_READ_MS);
    const crashes = log?.crashes.filter((c) => !seenCrashes.has(`${c.kind}|${c.summary}`)) ?? [];
    if (!log || !crashes.length) return undefined;
    for (const c of crashes) seenCrashes.add(`${c.kind}|${c.summary}`);
    const fresh = { ...log, crashes };
    const line = hide(crashLine(fresh)!).slice(0, APP_CRASH_MAX);
    crashLogs.set(line, hide(formatDeviceLog(fresh)!));
    return line;
  };
  const saveCrashLog = async (line: string | undefined): Promise<AttemptArtifact[]> => {
    const text = line && crashLogs.get(line);
    if (!text || !opts.artifactsDir) return [];
    const key = `${randomUUID()}.device-log.txt`;
    await fs.mkdir(opts.artifactsDir, { recursive: true });
    await fs.writeFile(path.join(opts.artifactsDir, key), text);
    return [{ kind: 'device-log', key }];
  };

  let result: ExploreResult | undefined;
  let infraError: string | undefined;
  try {
    if (opts.app && opts.engine.session) {
      const target = opts.app === true ? undefined : opts.app;
      await opts.engine.session.restart(target).catch((err: unknown) => {
        // appId 없는 엔진은 restart 가 unsupported-action: 처음 화면을 다시 여는 것으로 대신한다(러너의 app.restart 와 같다)
        if (err instanceof EngineError && err.code === 'unsupported-action') return opts.engine.session!.open(target);
        throw err;
      });
    }
    result = await runExplore(opts.engine, opts.goal, {
      executor: opts.agent.executor, budget: opts.budget, ...(opts.agent.appNotes ? { appNotes: opts.agent.appNotes } : {}),
      ...(pii ? { pii } : {}), ...(opts.agent.incidents ? { incidents: opts.agent.incidents } : {}), ...(opts.agent.vision ? { vision: opts.agent.vision } : {}), ...(opts.agent.safetyNet ? { safetyNet: opts.agent.safetyNet } : {}), ...(opts.signal ? { signal: opts.signal } : {}),
      onFinding: async (f) => {
        const artifacts = [...await capture().catch(() => []), ...await saveCrashLog(f.appCrash).catch(() => [])];
        emit({ ...base(), type: 'finding.recorded', finding: { ...f, ...(artifacts.length ? { artifacts } : {}) } });
        return artifacts;
      },
      onCrashCheck: crashCheck,
    });
    emit({ ...base(), type: 'explore.finished', endedBy: result.endedBy, assessment: result.assessment, ...(result.usage ? { usage: result.usage } : {}), ...(result.actions.length ? { actions: result.actions } : {}) });
    emit({ ...base(), type: 'run.finished', state: result.endedBy === 'cancelled' ? 'cancelled' : 'finished' });
  } catch (err) {
    // 기기 없음·엔진 종료·모델 설정 오류: 탐색 탓이 아니므로 결과 없이 infra-failed 로 닫는다
    infraError = err instanceof Error ? err.message : String(err);
    emit({ ...base(), type: 'run.finished', state: 'infra-failed' });
  }
  await Promise.all(pending);
  if (opts.reporter) {
    await opts.reporter.flush?.().catch(() => undefined);
    await opts.reporter.close?.().catch(() => undefined);
  }
  const findings = result?.findings ?? [];
  return {
    runId, events, ...(result ? { result } : {}), ...(infraError ? { infraError } : {}),
    issues: findings.filter((f) => f.kind === 'issue').length, warnings: findings.filter((f) => f.kind === 'warning').length,
    reporterWarnings: [...(opts.reporter?.warnings ?? [])],
  };
}
