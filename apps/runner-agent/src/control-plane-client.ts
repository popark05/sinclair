// control-plane 과의 얇은 HTTP 클라이언트(Run 등록). 전송 자체는 러너의 HTTP Reporter 가 한다.
import type { ExploreRunSpec } from '@sinclair/protocol';
export class ControlPlaneError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export interface RegisteredRun { runId: string; cycleId: string; targetId: string }

/** explore 를 주면 탐색 Run(spec 0003)으로 등록한다: Cycle 의 Verdict 에 들지 않고 explore 를 밝힌 에이전트만 클레임한다.
 *  agentId 를 주면 그 에이전트가 직접 도는 Run 이라 데몬이 클레임하지 않는다(run·explore 명령 — 엔진 준비 중 첫 이벤트 전에 데몬이 가져가던 것) */
export async function registerRun(controlPlane: string, cycleId: string, targetId: string, runId?: string, doFetch: typeof fetch = fetch, explore?: ExploreRunSpec, agentId?: string): Promise<RegisteredRun> {
  const base = controlPlane.replace(/\/$/, '');
  let res: Response;
  try {
    res = await doFetch(`${base}/cycles/${encodeURIComponent(cycleId)}/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetId, ...(explore ? { kind: 'explore', explore } : {}), ...(runId ? { runId } : {}), ...(agentId ? { agentId } : {}) }) });
  } catch (err) {
    throw new ControlPlaneError(`control-plane 에 연결할 수 없음(${base}): ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.status === 201) return (await res.json()) as RegisteredRun;
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  // 409 는 "끝난 Cycle" 과 "이미 있는 Run" 둘 다라 상태 코드가 아니라 code 로 가른다. 지정한 Run 이 이미 있으면 재사용(재시도·resume)
  if (res.status === 409 && body.code === 'run-exists' && runId) return { runId, cycleId, targetId };
  throw new ControlPlaneError(`Run 등록 실패 ${res.status}${body.code ? ` (${body.code})` : ''}: ${body.error ?? ''}`, res.status);
}
