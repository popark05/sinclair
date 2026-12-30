// 화면 그래프 하나(/console/graphs/:id, spec 0009): 공용 그래프 화면에 이 그래프로 만든 테스트의 최근 결과를 붙인다. 고른 화면은 주소(?screen=)에 남아 링크로 나눌 수 있다.
import { useCallback, useMemo, useState } from 'react';
import type { GraphScreen } from '@sinclair/protocol';
import { ScreenGraphView, type ResultMark, type ScreenMark } from '@sinclair/ui';
import type { Api, ScreenResult } from '../api.ts';
import { Failure, Link, Stale, useLoad, usePolling } from '../components.tsx';
import { CELL_LABEL } from '../labels.ts';
import { caseHref, graphHref, href } from '../route.ts';

/** 결과를 다시 묻는 간격. 최근 Cycle 들의 이벤트를 읽는 조회라 자주 하지 않는다 */
export const RESULTS_REFRESH_MS = 30_000;
const STATE: Record<ScreenResult['verdict'], ResultMark['state']> = { passed: 'passed', 'passed-flaky': 'passed', waived: 'passed', failed: 'failed', blocked: 'none', skipped: 'none' };

/** 타깃이 여럿이면 가장 나쁜 칸으로 간다 */
export function resultMark(r: ScreenResult): ResultMark {
  const cell = r.cells.find((c) => c.verdict === r.verdict)!;
  const same = r.cells.filter((c) => c.verdict === r.verdict).map((c) => c.targetId);
  return { state: STATE[r.verdict], label: CELL_LABEL[r.verdict], detail: `${cell.build} · ${same.join(', ')}${r.cells.length > same.length ? ` (타깃 ${r.cells.length}개 중 ${same.length}개)` : ''}`, href: caseHref(cell.cycleId, r.testId, cell.targetId) };
}

export function GraphPage({ api, graphId, screen: given }: { api: Api; graphId: string; screen?: string }) {
  const load = useLoad(() => api.graph(graphId), [api, graphId]);
  const results = usePolling(() => api.graphResults(graphId), [api, graphId], RESULTS_REFRESH_MS, () => true);
  const [selected, setSelected] = useState(given);
  const select = useCallback((id: string | undefined) => { setSelected(id); window.history.replaceState({}, '', graphHref(graphId, id)); }, [graphId]);
  const found = results.state === 'ok' ? results.data : undefined;
  const marks = useMemo(() => Object.fromEntries(Object.entries(found ?? {}).map(([id, r]): [string, ScreenMark] => [id, { result: resultMark(r) }])), [found]);
  const shots = useMemo(() => new Set(load.state === 'ok' ? load.data.shots : []), [load]);
  const imageUrl = useCallback((s: GraphScreen) => (shots.has(s.id) ? api.graphShotUrl(graphId, s.id) : undefined), [api, graphId, shots]);
  if (load.state === 'loading') return <p className="muted">불러오는 중…</p>;
  if (load.state === 'error') return <Failure message={load.message} />;
  const { graph } = load.data;
  const failed = graph.screens.filter((s) => marks[s.id]?.result?.state === 'failed');
  const passed = graph.screens.filter((s) => marks[s.id]?.result?.state === 'passed').length;
  return (
    <div className="graph-page">
      <Stale message={results.state === 'ok' ? results.stale : undefined} />
      <p className="muted"><Link to={href('/graphs')}>화면 그래프</Link></p>
      <h1>{graph.app.name ?? graph.app.id ?? graphId}</h1>
      {results.state === 'error' ? <p role="alert" className="error">테스트 결과를 불러오지 못함: {results.message}</p> : null}
      {found ? (
        failed.length ? <p aria-label="실패한 화면" className="graph-failed">실패한 화면 {failed.length}개: {failed.map((s, i) => <span key={s.id}>{i ? ', ' : ''}<button type="button" className="as-link" onClick={() => select(s.id)}>{s.title || s.id}</button></span>)}</p>
          : passed ? <p className="muted">최근 테스트에서 실패한 화면이 없음(통과 {passed}개, 결과 없음 {graph.screens.length - passed}개)</p>
          : <p className="muted">아직 이 그래프로 만든 테스트의 결과가 없음 — <code>sinclair-agent graph-tests</code> 로 만든 테스트를 Cycle 에서 돌리면 화면마다 표시된다</p>
      ) : null}
      <ScreenGraphView graph={graph} imageUrl={imageUrl} marks={marks} selected={selected} onSelect={select} renderLink={(to, children) => <Link to={to}>{children}</Link>} />
    </div>
  );
}
