// 변경 영향 계산의 스레드: git 과 파일을 동기로 읽어 큰 저장소에서는 수십 초가 걸린다. 작업 프로세스에서 바로 하면 그동안 기기 화면이 멈춘다.
import { parentPort, workerData } from 'node:worker_threads';
import { analyzeImpact, repoSummary, screensToCheck } from '@sinclair/change-impact';
import type { ImpactAnswer, ImpactJob } from './impact.ts';

const job = workerData as ImpactJob;
let answer: ImpactAnswer;
try {
  if (job.kind === 'repo') answer = { ok: true, value: repoSummary(job.dir, job.since ? { since: new Date(job.since) } : {}) };
  else {
    const impact = analyzeImpact(job.graph, job.dir, job.base, 'HEAD');
    answer = { ok: true, value: { impact, check: screensToCheck(job.graph, impact) } };
  }
} catch (err) { answer = { ok: false, error: err instanceof Error ? err.message : String(err) }; }
parentPort!.postMessage(answer);
