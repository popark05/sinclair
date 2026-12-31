// 고른 화면의 상세: 만난 오류, 테스트 결과, 재검증, 그림(이동·조작의 대상 표시), 변경 영향, 나가고 들어오는 이동, 아직 해 보지 않은 조작.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { isGuess, OUTSIDE_APP, type GraphAction, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { actionLabel, IMPACT_LABEL, movesOf, otherTitles, OUTSIDE_NAME, GUESSED_FROM, problemCause, problemLabel, problemsOn, untried, type ScreenMark } from './model.ts';

interface Props {
  graph: ScreenGraph; screen: GraphScreen; mark: ScreenMark | undefined; image: string | undefined;
  onSelect(screen: string | undefined): void; onClose(): void; renderLink(href: string, children: ReactNode): ReactNode; actions?: ReactNode; loadLog?: ((problem: number) => Promise<string | null>) | undefined;
}

export function ScreenPanel({ graph, screen: s, mark, image, onSelect, onClose, renderLink, actions, loadLog }: Props) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  /** 이동 목록에서 옮겨 왔으면 누른 버튼이 사라진다: 초점을 새 화면의 제목으로 */
  const followed = useRef(false);
  const [pointed, setPointed] = useState<GraphAction>();
  const [now, setNow] = useState(false);
  const compare = mark?.compare;
  useEffect(() => {
    setPointed(undefined);
    setNow(compare?.now !== undefined && compare.tone !== 'good'); // 달라졌으면 지금 모습부터
    if (followed.current) { followed.current = false; heading.current?.focus(); }
  }, [s.id, compare?.now, compare?.tone]);

  const name = (id: string): string => (id === OUTSIDE_APP ? OUTSIDE_NAME : graph.screens.find((x) => x.id === id)?.title || id);
  const moves = movesOf(graph);
  const point = (a: GraphAction) => ({ onMouseEnter: () => setPointed(a), onMouseLeave: () => setPointed(undefined), onFocus: () => setPointed(a), onBlur: () => setPointed(undefined) });
  const go = (id: string): void => { followed.current = true; onSelect(id); };
  const row = (key: number, action: GraphAction, other: string, sign: string, pointing: boolean) => {
    const text = <>{actionLabel(action)} <span className="sg-muted">{sign} {name(other)}</span></>;
    return <li key={key}>{other === OUTSIDE_APP ? <span className="sg-row">{text}</span> : <button type="button" className="sg-row" onClick={() => go(other)} {...(pointing ? point(action) : {})}>{text}</button>}</li>;
  };
  const rest = untried(s), others = otherTitles(s), problems = problemsOn(graph, s.id);
  const shown = now && compare?.now ? compare.now : image;
  return (
    <aside className="sg-panel" aria-labelledby={title}>
      <button type="button" className="sg-close" onClick={onClose} aria-label="상세 닫기">×</button>
      <h2 id={title} ref={heading} tabIndex={-1}>{s.title || s.id}</h2>
      <p className="sg-muted sg-meta">{[s.id, s.location, `방문 ${s.visits}회`, `시작에서 ${s.depth}단계`, others.length ? `같은 종류의 화면: ${others.join(', ')}` : ''].filter(Boolean).join(' · ')}</p>
      {actions ? <div className="sg-actions">{actions}</div> : null}
      {problems.length ? (
        <Section name="만난 오류">
          <ul>{problems.map((p) => (
            <li key={graph.problems!.indexOf(p)} className="sg-problem" {...(p.from === s.id && p.action ? point(s.actions.find((a) => a.id === p.action)!) : {})}>
              <span className={`sg-pill ${isGuess(p) ? 'sg-pill-guess' : 'sg-pill-bad'}`}>{problemLabel(p)}</span> {problemCause(graph, p)}{p.count > 1 ? <span className="sg-muted"> {p.count}번</span> : null}
              <p>{p.summary}{GUESSED_FROM[p.by] ? <span className="sg-muted"> {GUESSED_FROM[p.by]}</span> : null}</p>
              {p.log && loadLog ? <Log load={() => loadLog(graph.problems!.indexOf(p))} /> : null}
            </li>
          ))}</ul>
        </Section>
      ) : null}
      {mark?.result ? (
        <Section name="최근 테스트">
          <p><span className={`sg-pill sg-pill-${mark.result.state}`}>{mark.result.label}</span> {mark.result.detail ? <span className="sg-muted">{mark.result.detail} </span> : null}{mark.result.href ? renderLink(mark.result.href, '결과 보기') : null}</p>
        </Section>
      ) : null}
      {compare ? (
        <Section name="재검증">
          <p><span className={`sg-pill sg-pill-${compare.tone}`}>{compare.label}</span> {compare.detail}</p>
          {compare.differences?.some((d) => d.items.length) ? <ul>{compare.differences.filter((d) => d.items.length).map((d) => <li key={d.name}>{d.name} <span className="sg-muted">{d.items.join(' / ')}</span></li>)}</ul> : null}
          <div className="sg-tabs" role="group" aria-label="보여 줄 그림">
            <button type="button" aria-pressed={!now} onClick={() => setNow(false)}>기록</button>
            <button type="button" aria-pressed={now} disabled={!compare.now} onClick={() => setNow(true)}>지금</button>
          </div>
        </Section>
      ) : null}
      {shown ? <div className="sg-panel-shot"><img key={shown} src={shown} alt={`${s.title || s.id} 화면${now ? '(지금)' : ''}`} onError={(e) => { e.currentTarget.style.display = 'none'; }} />{now ? null : <Outline screen={s} action={pointed} />}</div> : null}
      {mark?.impact ? (
        <Section name={`변경 영향 ${IMPACT_LABEL[mark.impact.level]}`}>
          {mark.impact.route ? <p>가는 길: {mark.impact.route}</p> : null}
          <ul>{mark.impact.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </Section>
      ) : null}
      <List name="이 화면에서 나가는 이동" none="없음">{moves.map((m, i) => (m.move.from === s.id ? row(i, m.action, m.move.to, '→', true) : null)).filter(Boolean)}</List>
      <List name="이 화면으로 들어오는 이동" none="없음">{moves.map((m, i) => (m.move.to === s.id ? row(i, m.action, m.move.from, '←', false) : null)).filter(Boolean)}</List>
      <List name="아직 해 보지 않은 조작" none="없음. 이 화면의 조작을 모두 해 봤습니다.">
        {[...(rest.length && s.outOfReach ? [<li key="why"><span className="sg-row sg-muted">지난번에는 여기로 갈 길이 없거나 버튼이 보이지 않아 누르지 못했어요</span></li>] : []), ...rest.map((a) => <li key={a.id} {...point(a)}><span className="sg-row">{actionLabel(a)}</span></li>)]}
      </List>
    </aside>
  );
}

/** 펼칠 때 읽는 기록 */
function Log({ load }: { load: () => Promise<string | null> }) {
  const [text, setText] = useState<string>();
  const open = (): void => { if (text === undefined) load().then((t) => setText(t ?? '기록 파일이 없어요'), (e: unknown) => setText(`기록을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}`)); };
  return <details onToggle={(e) => { if (e.currentTarget.open) open(); }}><summary>그때의 기록</summary><pre>{text ?? '읽는 중'}</pre></details>;
}

const Section = ({ name, children }: { name: string; children: ReactNode }) => <section aria-label={name}><h3>{name}</h3>{children}</section>;
const List = ({ name, none, children }: { name: string; none: string; children: ReactNode[] }) => <Section name={name}>{children.length ? <ul>{children}</ul> : <p className="sg-muted">{none}</p>}</Section>;

/** 조작의 대상을 그림 위에 두른다. 처음 본 화면에 없던 대상(스크롤 뒤에 나타남)은 자리를 모른다 */
function Outline({ screen: s, action }: { screen: GraphScreen; action: GraphAction | undefined }) {
  const r = action?.element === undefined ? undefined : s.elements.find((e) => e.key === action.element)?.rect;
  if (!r || !s.size?.width || !s.size.height) return null;
  const pct = (v: number, of: number): string => `${(v / of) * 100}%`;
  return <div className="sg-target" data-testid="sg-target" style={{ left: pct(r.x, s.size.width), top: pct(r.y, s.size.height), width: pct(r.width, s.size.width), height: pct(r.height, s.size.height) }} />;
}
