// 아주 작은 라우터: Console 은 /console/ 아래에서 서빙되고, 화면은 경로로 고른다(공유 링크가 그대로 그 화면을 연다).
import { useEffect, useState } from 'react';

export const BASE = '/console';
export const href = (path: string): string => `${BASE}${path}`;

export type Route = { page: 'cycles' } | { page: 'cycle'; cycleId: string } | { page: 'case'; cycleId: string; testId: string; targetId: string } | { page: 'fleet' } | { page: 'issues' } | { page: 'tests'; testId?: string } | { page: 'run'; runId: string } | { page: 'trace'; runId: string; attemptId: string } | { page: 'explore'; cycleId: string; runId: string } | { page: 'graphs' } | { page: 'graph'; graphId: string; screen?: string } | { page: 'not-found'; path: string };

export function parseRoute(pathname: string, search = ''): Route {
  const rest = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname;
  const parts = rest.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return { page: 'cycles' };
  if (parts[0] === 'fleet' && parts.length === 1) return { page: 'fleet' };
  if (parts[0] === 'issues' && parts.length === 1) return { page: 'issues' };
  if (parts[0] === 'tests' && parts.length === 1) { const testId = new URLSearchParams(search).get('testId'); return testId ? { page: 'tests', testId } : { page: 'tests' }; }
  if (parts[0] === 'graphs' && parts.length === 1) return { page: 'graphs' };
  if (parts[0] === 'graphs' && parts.length === 2) { const screen = new URLSearchParams(search).get('screen'); return { page: 'graph', graphId: parts[1]!, ...(screen ? { screen } : {}) }; }
  if (parts[0] === 'runs' && parts.length === 2) return { page: 'run', runId: parts[1]! };
  if (parts[0] === 'runs' && parts[2] === 'attempts' && parts[4] === 'trace' && parts.length === 5) return { page: 'trace', runId: parts[1]!, attemptId: parts[3]! };
  if (parts[0] === 'cycles' && parts.length === 1) return { page: 'cycles' };
  if (parts[0] === 'cycles' && parts.length === 2) return { page: 'cycle', cycleId: parts[1]! };
  if (parts[0] === 'cycles' && parts[2] === 'explores' && parts.length === 4) return { page: 'explore', cycleId: parts[1]!, runId: parts[3]! };
  if (parts[0] === 'cycles' && parts[2] === 'cases' && parts.length === 5) return { page: 'case', cycleId: parts[1]!, testId: parts[3]!, targetId: parts[4]! };
  return { page: 'not-found', path: rest };
}

export const cycleHref = (cycleId: string): string => href(`/cycles/${encodeURIComponent(cycleId)}`);
export const caseHref = (cycleId: string, testId: string, targetId: string): string => `${cycleHref(cycleId)}/cases/${encodeURIComponent(testId)}/${encodeURIComponent(targetId)}`;

/** 시도 하나의 트레이스(console-trace 03) */
export const traceHref = (runId: string, attemptId: string): string => href(`/runs/${encodeURIComponent(runId)}/attempts/${encodeURIComponent(attemptId)}/trace`);

export const exploreHref = (cycleId: string, runId: string): string => `${cycleHref(cycleId)}/explores/${encodeURIComponent(runId)}`;

/** 화면 그래프(spec 0009). screen 을 주면 그 화면을 고른 채로 */
export const graphHref = (graphId: string, screen?: string): string => href(`/graphs/${encodeURIComponent(graphId)}${screen ? `?screen=${encodeURIComponent(screen)}` : ''}`);

/** 링크 클릭을 가로채 새로 읽지 않고 화면만 바꾼다 */
export function navigate(to: string): void {
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname, window.location.search));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return route;
}
