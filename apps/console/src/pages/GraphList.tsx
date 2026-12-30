// 화면 그래프 목록(/console/graphs, spec 0009): 노드가 올린 그래프를 최근 것부터.
import type { Api } from '../api.ts';
import { Failure, Link, useLoad } from '../components.tsx';
import { graphHref } from '../route.ts';

const PLATFORM: Record<string, string> = { android: 'Android', ios: 'iOS', web: '웹', fake: '가짜 앱' };
const when = (iso: string): string => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });

export function GraphList({ api }: { api: Api }) {
  const load = useLoad(() => api.graphs(), [api]);
  if (load.state === 'loading') return <p className="muted">불러오는 중…</p>;
  if (load.state === 'error') return <Failure message={load.message} />;
  if (load.data.length === 0) return <p className="muted">아직 화면 그래프가 없음 — 노드에서 <code>sinclair-agent graph-upload --graph &lt;탐색 결과 폴더&gt;</code> 로 올린다</p>;
  return (
    <table className="table" aria-label="화면 그래프">
      <thead><tr><th>앱</th><th>플랫폼</th><th>화면</th><th>이동</th><th>조작</th><th>올린 시각</th><th>그래프 id</th></tr></thead>
      <tbody>
        {load.data.map((g) => (
          <tr key={g.graphId}>
            <td><Link to={graphHref(g.graphId)}>{g.app.name ?? g.app.id ?? g.graphId}</Link></td>
            <td>{PLATFORM[g.app.platform] ?? g.app.platform}</td>
            <td>{g.screens}</td><td>{g.moves}</td><td>{g.steps}</td>
            <td className="muted">{when(g.uploadedAt)}</td>
            <td><code>{g.graphId}</code></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
