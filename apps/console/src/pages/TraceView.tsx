// 트레이스(console-trace 03, 공유 링크 /console/runs/:runId/attempts/:attemptId/trace): 데몬·CLI 가 올린 시도 하나의 스텝마다 뒤 화면·트리·act 턴.
// 타임라인(실패 스텝을 먼저 고름) → 스텝 뒤 화면(조작한 노드 자리)·act 턴·화면 트리(펼치면 불러옴). trace.json 은 protocol parseTrace 로 검증한다.
import { useEffect, useState } from 'react';
import { parseTrace, traceArtifactKey, type SemanticNode, type Trace, type TraceStep } from '@sinclair/protocol';
import type { Api } from '../api.ts';
import { Badge, Failure, Link, useLoad } from '../components.tsx';
import type { Tone } from '../labels.ts';
import { href } from '../route.ts';

const RESULT: Record<string, [string, Tone]> = { passed: ['통과', 'good'], failed: ['실패', 'bad'], blocked: ['막힘', 'warn'], skipped: ['건너뜀', 'neutral'] };
const CACHE: Record<string, string> = { replayed: '녹화 재생', 'handed-off': '녹화 이어받음', live: '라이브' };

export function TraceView({ api, runId, attemptId }: { api: Api; runId: string; attemptId: string }) {
  const load = useLoad(async (): Promise<Trace> => {
    const raw = await api.artifactJson(runId, traceArtifactKey(attemptId, 'trace.json'));
    const r = parseTrace(raw);
    if (!r.ok) throw new Error(`트레이스 형식이 맞지 않음: ${r.errors.slice(0, 3).join('; ')}`);
    return r.value;
  }, [api, runId, attemptId]);
  const [picked, setPicked] = useState<number>();
  if (load.state === 'loading') return <p className="muted">불러오는 중…</p>;
  if (load.state === 'error') return <Failure message={load.message} />;
  const trace = load.data;
  // 처음 고르는 스텝: 실패한 스텝, 없으면 마지막
  const first = trace.steps.find((s) => s.error) ?? trace.steps.at(-1);
  const step = trace.steps.find((s) => s.index === (picked ?? first?.index));
  const [label, tone] = RESULT[trace.result] ?? [trace.result, 'neutral' as Tone];
  return (
    <>
      <header aria-label="트레이스" className="cycle-head">
        <p className="muted"><Link to={href(`/runs/${encodeURIComponent(runId)}`)}>Run {runId}</Link> · 시도 {trace.attemptNo}</p>
        <h1>{trace.testId}</h1> <Badge tone={tone}>{label}</Badge>{trace.errorCode ? <code className="code"> {trace.errorCode}</code> : null}
      </header>
      {trace.steps.length === 0 ? <p className="muted">스텝 없음</p> : (
        <div className="trace">
          <ol aria-label="타임라인" className="trace-timeline">
            {trace.steps.map((s) => (
              <li key={s.index}>
                <button type="button" aria-pressed={s.index === step?.index} className={`trace-step${s.error ? ' step-failed' : ''}`} onClick={() => setPicked(s.index)}>
                  <span className="muted">{s.index}</span> <code>{s.kind}</code> <span className="instruction">{s.instruction}</span>
                  {' '}<span className="muted">{(s.durationMs / 1000).toFixed(1)}초{s.modelCalls ? ` · 모델 ${s.modelCalls}` : ''}</span>
                  {s.cache && CACHE[s.cache] ? <span className={`mark mark-${s.cache}`}>{CACHE[s.cache]}</span> : null}
                </button>
              </li>
            ))}
          </ol>
          {step ? <StepDetail key={step.index} api={api} runId={runId} attemptId={attemptId} step={step} /> : null}
        </div>
      )}
    </>
  );
}

function StepDetail({ api, runId, attemptId, step }: { api: Api; runId: string; attemptId: string; step: TraceStep }) {
  // 조작한 노드 자리: 화면 픽셀 좌표 → 그림 크기 비율(그림이 로드되면 원본 크기를 안다)
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const t = step.target;
  return (
    <section aria-label={`스텝 ${step.index}`} className="trace-detail">
      <h2>스텝 {step.index} · <code>{step.kind}</code></h2>
      <p className="instruction">{step.instruction}</p>
      {step.error ? <p className="error">{step.error}</p> : null}
      {step.screenshot ? (
        <div className="trace-shot">
          <img src={api.artifactUrl(runId, traceArtifactKey(attemptId, step.screenshot))} alt={`스텝 ${step.index} 뒤 화면`} className="shot"
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          {t ? <span aria-label="조작한 노드 자리" className="trace-target" style={natural ? { left: `${(t.x / natural.w) * 100}%`, top: `${(t.y / natural.h) * 100}%`, width: `${(t.width / natural.w) * 100}%`, height: `${(t.height / natural.h) * 100}%` } : { display: 'none' }} /> : null}
        </div>
      ) : <p className="muted">스텝 뒤 화면 없음</p>}
      {step.turns?.length ? (
        <table aria-label="act 턴" className="table">
          <thead><tr><th>#</th><th>툴</th><th>대상</th><th>결과</th><th>화면 변화</th><th>안전망</th></tr></thead>
          <tbody>{step.turns.map((x, i) => (
            <tr key={i} className={x.result === 'ok' ? '' : 'step-failed'}>
              <td className="muted">{i + 1}</td><td><code>{x.tool ?? ''}</code></td><td className="mono">{x.ref ?? ''}{x.retargeted ? ` → ${x.retargeted}` : ''}</td>
              <td>{x.result}{x.detail ? <span className="muted"> {x.detail}</span> : null}</td><td>{x.change ?? ''}</td><td>{x.guard ?? ''}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : null}
      {step.tree ? <TreePanel api={api} runId={runId} attemptId={attemptId} step={step} /> : null}
    </section>
  );
}

/** 화면 트리: 펼칠 때만 받는다(실기 트리는 수백 노드) */
function TreePanel({ api, runId, attemptId, step }: { api: Api; runId: string; attemptId: string; step: TraceStep }) {
  const [open, setOpen] = useState(false);
  const [root, setRoot] = useState<SemanticNode>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || root) return;
    let alive = true;
    api.artifactJson(runId, traceArtifactKey(attemptId, step.tree!)).then(
      (v) => { const r = (v as { root?: SemanticNode } | null)?.root; if (alive) { if (r && typeof r.role === 'string') setRoot(r); else setError('화면 트리 형식이 맞지 않음'); } },
      (err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)); },
    );
    return () => { alive = false; };
  }, [open, root, api, runId, attemptId, step.tree]);
  if (!open) return <button type="button" className="button" onClick={() => setOpen(true)}>화면 트리 보기</button>;
  if (error) return <p role="alert" className="error">{error}</p>;
  if (!root) return <p className="muted">화면 트리 불러오는 중…</p>;
  return <ul role="tree" aria-label={`스텝 ${step.index} 화면 트리`} className="trace-tree"><TreeNode n={root} /></ul>;
}

function TreeNode({ n }: { n: SemanticNode }) {
  const label = n.name ?? n.text;
  return (
    <li role="treeitem" aria-selected={false}>
      <code>{n.role}</code>{label ? ` "${label}"` : ''}{n.testId ? <span className="muted"> · {n.testId}</span> : null}{n.value !== undefined ? <span className="muted"> = {n.value}</span> : null}
      {n.children?.length ? <ul role="group">{n.children.map((c) => <TreeNode key={c.ref} n={c} />)}</ul> : null}
    </li>
  );
}
