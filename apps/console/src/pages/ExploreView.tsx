// 탐색 상세(spec 0003 티켓 07): 목표·기기·끝·평가·사용량, 발견마다 종류·심각도·요약·기대·재현 단계·그 순간의 화면 근거.
// 발견은 버그로 확정된 것이 아니다 — 확정은 재현 테스트의 실패로(버그 배시 스킬). 끝나지 않은 탐색은 주기적으로 새로 고친다.
import type { Api, RunView } from '../api.ts';
import { Badge, Failure, Link, Stale, usePolling } from '../components.tsx';
import { EXPLORE_END_LABEL, RUN_STATE_LABEL, SEVERITY_ORDER, SEVERITY_TONE, maskDevice } from '../labels.ts';
import { cycleHref } from '../route.ts';

export const EXPLORE_REFRESH_MS = 5_000;
const DONE = new Set(['finished', 'cancelled', 'infra-failed']);
type Finding = NonNullable<RunView['findings']>[number];

/** issue 먼저, 같은 종류 안에서는 심각도 순, 그다음 보고 순 */
const ordered = (fs: Finding[]): Finding[] => fs.map((f, i) => ({ f, i })).sort((a, b) =>
  (a.f.kind === b.f.kind ? 0 : a.f.kind === 'issue' ? -1 : 1) || SEVERITY_ORDER.indexOf(a.f.severity) - SEVERITY_ORDER.indexOf(b.f.severity) || a.i - b.i).map((x) => x.f);

export function ExploreView({ api, cycleId, runId }: { api: Api; cycleId: string; runId: string }) {
  const load = usePolling(async () => {
    const [run, cycle] = await Promise.all([api.run(runId), api.cycle(cycleId)]);
    return { run, row: cycle.explores?.find((x) => x.runId === runId), build: cycle.build };
  }, [api, cycleId, runId], EXPLORE_REFRESH_MS, (d) => !DONE.has(d.run.state));
  if (load.state === 'loading') return <p className="muted">불러오는 중…</p>;
  if (load.state === 'error') return <Failure message={load.message} />;
  const { run, row, build } = load.data;
  if (run.kind !== 'explore') return <Failure message={`${runId} 는 탐색 Run 이 아님`} />;
  const findings = ordered(run.findings ?? []);
  const issues = findings.filter((f) => f.kind === 'issue').length;
  const u = run.explore?.usage;
  return (
    <>
      <Stale message={load.stale} />
      <header aria-label="탐색" className="cycle-head">
        <p className="muted"><Link to={cycleHref(cycleId)}>{build}</Link> · 탐색 {runId}</p>
        <h1>{row?.goal || runId}</h1>
        <Badge tone={run.explore ? 'neutral' : 'info'}>{run.explore ? EXPLORE_END_LABEL[run.explore.endedBy] : RUN_STATE_LABEL[run.state]}</Badge>{' '}
        <Badge tone={issues ? 'bad' : 'good'}>issue {issues}</Badge>{' '}
        <Badge tone="neutral">warning {findings.length - issues}</Badge>
        <span className="muted"> · {run.targetId ?? '—'} · 기기 {maskDevice(run.deviceId)}{run.agentId ? ` · ${run.agentId}` : ''}</span>
      </header>
      {run.explore ? (
        <section>
          <h2>평가</h2>
          <p aria-label="평가" className="assessment">{run.explore.assessment || '(평가 없음 — 예산으로 끝남)'}</p>
          {u ? <p aria-label="사용량" className="muted mono">토큰 입력 {u.inputTokens.toLocaleString('en-US')} / 출력 {u.outputTokens.toLocaleString('en-US')}{u.cacheReadTokens ? ` / 캐시 읽기 ${u.cacheReadTokens.toLocaleString('en-US')}` : ''}</p> : null}
          {run.explore.actions?.length ? (
            // 감사: 무엇을 건드렸는지(읽기 전용 탐색이 값을 바꾸지 않았는지). 길어서 접어 둔다
            <details aria-label="실행한 액션" className="explore-actions">
              <summary>실행한 액션 {run.explore.actions.length}개</summary>
              <ol className="steps-list">{run.explore.actions.map((a, i) => <li key={i}><code>{a}</code></li>)}</ol>
            </details>
          ) : null}
        </section>
      ) : null}
      <section>
        <h2>발견</h2>
        <p className="muted">발견은 탐색기가 의심한 것이다 — 버그 확정은 재현 테스트(@bugbash)의 실패로.</p>
        {findings.length === 0 ? <p className="muted">아직 발견 없음</p> : findings.map((f) => <FindingCard key={f.findingId} api={api} runId={runId} f={f} />)}
      </section>
    </>
  );
}

function FindingCard({ api, runId, f }: { api: Api; runId: string; f: Finding }) {
  return (
    <article aria-label={`발견 ${f.findingId}`} className={`finding finding-${f.kind}`}>
      <h3><Badge tone={f.kind === 'issue' ? 'bad' : 'warn'}>{f.kind}</Badge> <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge> {f.summary}</h3>
      <p aria-label="기대"><span className="muted">기대: </span>{f.expected}</p>
      {f.steps.length ? <ol aria-label="재현 단계" className="steps-list">{f.steps.map((s, i) => <li key={i}><code>{s}</code></li>)}</ol> : <p className="muted">재현 단계 없음(첫 화면에서 보임)</p>}
      {f.screen ? <p className="muted">화면: <code>{f.screen}</code></p> : null}
      {f.appCrash ? <p className="app-crash">{f.appCrash}</p> : null}
      {f.artifacts?.length ? (
        <ul aria-label="근거" className="artifacts">
          {f.artifacts.map((x) => {
            const src = api.artifactUrl(runId, x.key);
            // 케이스 상세와 같게: 그림이 깨지면 숨기고 키는 남긴다
            return (
              <li key={x.key}>
                <span className="muted">{x.kind}</span>{' '}
                {x.kind === 'screenshot'
                  ? <><code>{x.key}</code><br /><a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`발견 ${f.findingId} 의 화면`} className="shot" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /></a></>
                  : <a href={src} target="_blank" rel="noreferrer">{x.key}</a>}
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}
