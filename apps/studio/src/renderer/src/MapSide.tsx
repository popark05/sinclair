// 지도 옆 칸의 내용들: 요약(남은 버튼·오류 또는 약한 곳), 고른 화면, 오류 하나, 탐색 진행. 늘 '다음에 할 일' 이 위에 온다.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { isGuess, OUTSIDE_APP, type GraphAction, type GraphProblem, type GraphScreen, type ScreenGraph } from '@sinclair/protocol';
import { actionLabel, cameBy, firstPath, GUESSED_FROM, leftOn, MapMark, movesOf, OUTSIDE_NAME, PROBLEM_TEXT, problemsOn, saysNothing, ScreenShot, shownName, shownNames, untried, type TestState, type WeakKind, type WeakSpot } from '@sinclair/ui';
import { endText, eventText, flowTo, goingText, labelOf, tapsTo } from './map-model.ts';
import type { ExplorationState } from './useExploration.ts';

const styles: Record<string, CSSProperties> = {
  shot: { width: 'calc(var(--spacing-10) * 3.6)', flexShrink: 0 },
  tall: { width: 'calc(var(--spacing-10) * 4)', flexShrink: 0 },
  crumb: { minWidth: 0, maxWidth: '100%' },
  baseline: { alignItems: 'baseline' },
  half: { flex: '1 1 0', minWidth: 0 },
  excerpt: { background: 'var(--color-neutral)', borderRadius: 'var(--radius-element)', font: '12px/1.5 ui-monospace, "SF Mono", Monaco, Consolas, monospace', overflowWrap: 'anywhere' },
};
/** 시작 화면에서 눌러 가는 길이 없는 화면은 어떻게 나왔나 */
const CAME = { root: '시작 화면', after: '앞 화면 다음에 나왔지만 누른 버튼은 기록에 없어요', launch: '앱을 켰을 때 바로 나왔어요', outside: '앱 밖에 나갔다가 돌아왔을 때 나왔어요', unknown: '어떻게 왔는지 기록이 없어요' } as const;
type Urls = Readonly<Record<string, string>>;

export function PanelHead({ title, sub, onClose, leading }: { title: string; sub?: string | undefined; onClose?: (() => void) | undefined; leading?: ReactNode }) {
  return (
    <Stack direction="vertical" gap={0}>
      <Stack direction="horizontal" gap={2} vAlign="center">
        {leading}
        <StackItem size="fill"><Heading level={2}>{title}</Heading></StackItem>
        {onClose ? <IconButton label="닫기" tooltip="닫기" size="sm" variant="ghost" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} /> : null}
      </Stack>
      {sub ? <Text type="supporting" color="secondary">{sub}</Text> : null}
    </Stack>
  );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <Stack as="section" aria-label={title} direction="vertical" gap={1}><Text as="h3" weight="semibold">{title}</Text>{children}</Stack>;
const Big = ({ n, of }: { n: string | number; of: string }) => <Stack direction="horizontal" gap={2} style={styles.baseline}><Heading level={1} accessibilityLevel={2}>{String(n)}</Heading><Text>{of}</Text></Stack>;

export function ProblemRow({ graph, index, onOpen }: { graph: ScreenGraph; index: number; onOpen: (i: number) => void }) {
  const p = graph.problems![index]!, from = graph.screens.find((s) => s.id === p.from);
  const where = !from ? (p.screen ? '앱을 켰을 때' : '어느 버튼에서 났는지 몰라요') : p.action ? `${shownName(graph, from.id)}에서 ‘${labelOf(graph, from.id, p.action)}’` : `${shownName(graph, from.id)}에 있을 때`;
  return <ListItem label={PROBLEM_TEXT[p.kind]} description={`${where}${p.count > 1 ? ` · ${p.count}번` : ''}`} onClick={() => onOpen(index)} endContent={<ProblemMark problem={p} />} />;
}
const ProblemMark = ({ problem: p }: { problem: GraphProblem }) => <MapMark tone={isGuess(p) ? 'guess' : 'sure'} sign={isGuess(p) ? '?' : '!'} title={isGuess(p) ? '추측' : '확실한 오류'} />;

const sure = (p: GraphProblem): number => (isGuess(p) ? 1 : 0);
/** 확실한 것부터 */
const problemOrder = (graph: ScreenGraph, from = 0): number[] => (graph.problems ?? []).map((_, i) => i).filter((i) => i >= from).sort((a, b) => sure(graph.problems![a]!) - sure(graph.problems![b]!) || a - b);
/** 있는 것만 이어 한 줄로 */
const describe = (...parts: Array<string | false | undefined>): { description?: string } => { const said = parts.filter(Boolean); return said.length ? { description: said.join(' · ') } : {}; };
const ScreensLeft = ({ graph, max, onSelect }: { graph: ScreenGraph; max: number; onSelect: (screen: string) => void }) => {
  const names = shownNames(graph), left = graph.screens.map((s) => ({ s, n: leftOn(graph, s.id).own.length })).filter((x) => x.n).sort((a, b) => Number(!!a.s.outOfReach) - Number(!!b.s.outOfReach) || b.n - a.n);
  return left.length ? <Part title="버튼이 남은 화면"><List density="compact">{left.slice(0, max).map(({ s, n }) => <ListItem key={s.id} label={names.get(s.id)!.name} {...describe(names.get(s.id)!.from, s.outOfReach && '지금은 누를 수 없어요')} onClick={() => onSelect(s.id)} endContent={<MapMark tone="untried" sign={String(n)} title={`안 눌러 본 버튼 ${n}개`} />} />)}</List></Part> : null;
};

export function Overview({ graph, onSelect, onProblem }: { graph: ScreenGraph; onSelect: (screen: string) => void; onProblem: (i: number) => void }) {
  const all = graph.screens.reduce((n, s) => n + s.actions.length, 0), left = graph.screens.reduce((n, s) => n + untried(s).length, 0), shared = graph.screens.reduce((n, s) => n + leftOn(graph, s.id).shared.length, 0);
  return (
    <>
      <Stack direction="vertical" gap={2}>
        <Big n={left} of="안 눌러 본 버튼" />
        <ProgressBar label="눌러 본 버튼" isLabelHidden value={all - left} max={Math.max(1, all)} />
        <Text type="supporting" color="secondary">화면 {graph.screens.length}개 · 버튼 {all}개 가운데 {all - left}개를 눌러 봤어요{shared ? `. 남은 것 가운데 ${shared}개는 메뉴나 뒤로처럼 여러 화면에 똑같이 있어요` : ''}</Text>
      </Stack>
      <ScreensLeft graph={graph} max={5} onSelect={onSelect} />
      {graph.problems?.length ? <Part title="확인할 오류"><List density="compact">{problemOrder(graph).map((i) => <ProblemRow key={i} graph={graph} index={i} onOpen={onProblem} />)}</List></Part> : null}
    </>
  );
}

const FILTERS = [['all', '전체'], ['problem', '오류 난 곳'], ['test', '검증 안 된 곳'], ['untried', '덜 탐색된 곳']] as const;
export type WeakFilter = 'all' | WeakKind;
export const weakIn = (weak: readonly WeakSpot[], filter: WeakFilter): WeakSpot[] => weak.filter((w) => filter === 'all' || w.reasons.some((r) => r.kind === filter));
export function WeakOverview({ graph, weak, filter, onFilter, onPick, hasTests }: { graph: ScreenGraph; weak: readonly WeakSpot[]; filter: WeakFilter; onFilter: (f: WeakFilter) => void; onPick: (node: string) => void; /** 이 지도로 만든 테스트가 테스트 폴더에 있는가 */ hasTests: boolean }) {
  const shown = weakIn(weak, filter);
  return (
    <>
      <Stack direction="vertical" gap={2}>
        <Big n={weak.length} of="약한 곳" />
        <Text type="supporting" color="secondary">화면 {graph.screens.length}개, 이동 {graph.moves.length}개를 살펴봤어요. 하나를 고르면 거기까지의 순서만 보여요</Text>
      </Stack>
      {[FILTERS.slice(0, 2), FILTERS.slice(2)].map((row, i) => (
        <SegmentedControl key={i} label={i ? '약한 곳 더 고르기' : '약한 곳 고르기'} size="sm" layout="fill" value={row.some(([f]) => f === filter) ? filter : ''} onChange={(f) => onFilter(f as WeakFilter)}>
          {row.map(([f, name]) => <SegmentedControlItem key={f} value={f} label={`${name} ${weakIn(weak, f).length}`} />)}
        </SegmentedControl>
      ))}
      {shown.length ? <List density="compact" aria-label="약한 곳">{shown.map((w) => <ListItem key={w.node} label={w.title} {...describe(w.from, ...w.reasons.map((r) => r.text))} onClick={() => onPick(w.node)} endContent={<MapMark tone={w.tone} sign={w.sign} isQuiet={!w.most} />} />)}</List> : <Text color="secondary">여기에 드는 곳이 없어요</Text>}
      <Collapsible defaultIsOpen={false} trigger={<Text type="supporting">약한 곳을 고르는 기준</Text>}>
        <Text type="supporting" color="secondary">오류가 났거나, 테스트가 실패했거나 없거나, 그 화면에만 있는 안 눌러 본 버튼이 4개 이상인 화면이에요. 노란색은 가장 많이 남은 다섯 곳이에요{hasTests ? '' : '. 이 화면 흐름으로 만든 테스트가 테스트 폴더에 없어서 지금은 테스트를 따지지 않아요'}</Text>
      </Collapsible>
    </>
  );
}

/** 한 번에 보일 버튼 수 */
const OWN_ROWS = 8;
/** 시작 화면부터 바로 앞 화면까지. 누르면 그 화면으로 */
const Way = ({ graph, way, onSelect }: { graph: ScreenGraph; way: ReturnType<typeof firstPath>; onSelect: (screen: string) => void }) => (
  <Stack as="nav" aria-label="온 길" direction="horizontal" gap={0} wrap="wrap" vAlign="center">
    {way[0]!.from === graph.root ? null : <Text type="supporting" color="secondary">여기까지 오는 길은 기록에 없어요 ›</Text>}
    {way.map(({ from }, i) => <Stack key={from} direction="horizontal" gap={0} vAlign="center" style={styles.crumb}>{i ? <Text type="supporting" color="secondary">{way[i - 1]!.outside ? '› 앱 밖 ›' : <span aria-hidden="true">›</span>}</Text> : null}<Button label={shownName(graph, from)} size="sm" variant="ghost" onClick={() => onSelect(from)} /></Stack>)}
  </Stack>
);

export interface ScreenDetailProps {
  graph: ScreenGraph; screen: GraphScreen; image: string | undefined; onClose: () => void; onSelect: (screen: string) => void; onProblem: (i: number) => void;
  /** 다른 일이 기기를 쓰는 중 */ isBusy: boolean;
  onSession: () => void; /** 이 화면까지 갈 수 없는 까닭. 여기서 세션도 탐색도 시작할 수 없다 */ noSession?: string | undefined;
  /** 여기부터 탐색. 할 수 없으면 없다 */ onExplore?: (() => void) | undefined;
  /** 여기까지의 순서만 보기. 이미 보고 있으면 없다 */ onFlow?: (() => void) | undefined;
  test?: TestState | undefined; onTrace?: (() => void) | undefined;
}
export function ScreenDetail({ graph, screen: s, image, onClose, onSelect, onProblem, isBusy, onSession, noSession, onExplore, onFlow, test, onTrace }: ScreenDetailProps) {
  const [pointed, setPointed] = useState<string>();
  const left = untried(s), taps = tapsTo(graph, s.id), came = s.id === graph.root ? undefined : cameBy(graph, s.id), moves = movesOf(graph), problems = problemsOn(graph, s.id).map((p) => graph.problems!.indexOf(p));
  const names = shownNames(graph), { name, from } = names.get(s.id)!, named = (id: string): string => (id === OUTSIDE_APP ? OUTSIDE_NAME : shownName(graph, id));
  const { own, shared } = leftOn(graph, s.id), way = firstPath(graph, s.id), [isAll, setAll] = useState(false);
  // 화면 전체를 미는 조작을 두르면 그림이 통째로 칠해진다
  const outline = own.filter((a) => a.tool !== 'scroll').map((a) => a.id), isTall = !!s.size && s.size.height > s.size.width * 1.4;
  const row = (a: GraphAction): ReactNode => <ListItem key={a.id} label={actionLabel(a)} onMouseEnter={() => setPointed(a.id)} onMouseLeave={() => setPointed(undefined)} />;
  const around = [...moves.filter((m) => m.move.from === s.id && m.move.to !== s.id).map((m) => ({ m, sign: '→', other: m.move.to })), ...moves.filter((m) => m.move.to === s.id && m.move.from !== s.id).map((m) => ({ m, sign: '←', other: m.move.from }))];
  const others = (s.titles ?? []).filter((t) => !saysNothing(t) && t !== name && !name.startsWith(`${t} 외 `));
  return (
    <>
      <PanelHead title={name} sub={[from, `방문 ${s.visits}번`, came && (came === 'after' || !taps) ? CAME[came] : taps ? `시작에서 ${taps}번 ${noSession && way.some((m) => m.outside) ? '누르고 앱 밖을 거쳐 나왔어요' : '누르면 나와요'}` : s.id === graph.root ? CAME.root : undefined].filter(Boolean).join(' · ')} onClose={onClose} />
      {way.length ? <Way graph={graph} way={way} onSelect={onSelect} /> : null}
      <Stack direction="vertical" gap={2}>
        <Button label="여기서 세션 시작" size="sm" variant="primary" width="100%" isDisabled={isBusy || !!noSession} onClick={onSession} />
        {noSession ? <Text type="supporting" color="secondary">여기서는 시작할 수 없어요: {noSession}</Text> : null}
        <Stack direction="horizontal" gap={2} wrap="wrap">
          {left.length && onExplore ? <StackItem size="fill"><Button label="여기부터 탐색" size="sm" variant="secondary" width="100%" isDisabled={isBusy || !!noSession} onClick={onExplore} /></StackItem> : null}
          {onFlow ? <StackItem size="fill"><Button label="여기까지 순서만 보기" size="sm" variant="secondary" width="100%" onClick={onFlow} /></StackItem> : null}
        </Stack>
      </Stack>
      {test === 'failed' || test === 'none' ? (
        <Stack direction="horizontal" gap={2} vAlign="center">
          <MapMark tone={test === 'failed' ? 'failed' : 'untested'} sign={test === 'failed' ? '×' : '–'} />
          <StackItem size="fill"><Text>{test === 'failed' ? '이 화면의 테스트가 실패했어요' : '이 화면의 테스트가 없어요'}</Text></StackItem>
          {onTrace ? <Button label="트레이스 보기" size="sm" variant="secondary" onClick={onTrace} /> : null}
        </Stack>
      ) : null}
      {problems.length ? <List density="compact" aria-label="만난 오류">{problems.map((i) => <ProblemRow key={i} graph={graph} index={i} onOpen={onProblem} />)}</List> : null}
      {/* 가로로 넓은 화면은 칸 너비로, 길쭉한 폰 화면은 목록 옆에 */}
      <Stack direction={isTall ? 'horizontal' : 'vertical'} gap={3} {...(isTall ? { vAlign: 'start' as const } : {})}>
        <StackItem size="static" style={isTall ? styles.tall : undefined}><ScreenShot screen={s} name={name} image={image} outline={outline} pointed={pointed} /></StackItem>
        <StackItem size={isTall ? 'fill' : 'static'}>
          <Part title={own.length ? `이 화면에서 안 눌러 본 버튼 ${own.length}개` : '이 화면의 버튼은 다 눌러 봤어요'}>
            {left.length && s.outOfReach ? <Text type="supporting" color="secondary">지난번에는 여기로 갈 길이 없거나 버튼이 보이지 않아 누르지 못했어요</Text> : null}
            {own.length ? <List density="compact" aria-label="안 눌러 본 버튼">{(isAll ? own : own.slice(0, OWN_ROWS)).map(row)}</List> : null}
            {!isAll && own.length > OWN_ROWS ? <Button label={`${own.length - OWN_ROWS}개 더 보기`} size="sm" variant="ghost" onClick={() => setAll(true)} /> : null}
          </Part>
        </StackItem>
      </Stack>
      {shared.length ? (
        <Collapsible defaultIsOpen={false} trigger={<Text type="supporting">{`다른 화면에도 있는 버튼 ${shared.length}개`}</Text>}>
          <List density="compact" aria-label="다른 화면에도 있는 버튼">{shared.map(row)}</List>
        </Collapsible>
      ) : null}
      {others.length ? <Text type="supporting" color="secondary">같은 종류의 화면: {others.join(', ')}</Text> : null}
      <Collapsible key={s.id} defaultIsOpen={false} trigger={<Text type="supporting">{`이동 ${around.length}개`}</Text>}>
        <List density="compact" aria-label="이 화면의 이동">
          {around.map(({ m, sign, other }, i) => <ListItem key={i} label={`${actionLabel(m.action)} ${sign} ${named(other)}`} {...(other === OUTSIDE_APP ? {} : { onClick: () => onSelect(other) })} />)}
        </List>
      </Collapsible>
    </>
  );
}

const WHY = { ...GUESSED_FROM, record: '기기에 기록이 남았어요', dialog: '기기가 오류 창을 띄웠어요' };
/** 오류 하나: 확실한지, 어디서 무엇을 눌렀는지, 기록 */
export function ProblemDetail({ graph, index, urls, onClose, onSelect, isLogOpen, onLog }: { graph: ScreenGraph; index: number; urls: Urls; onClose: () => void; onSelect: (screen: string) => void; isLogOpen: boolean; onLog: () => void }) {
  const p = graph.problems![index]!, from = graph.screens.find((s) => s.id === p.from), shown = graph.screens.find((s) => s.id === p.screen);
  const both = from && shown && shown.id !== from.id, at = from ?? shown;
  const order = at ? flowTo(graph, at.id).steps.flatMap((s) => s.acts.map((a) => ({ label: a.label, screen: graph.screens.find((x) => x.id === s.node)! }))) : [];
  if (from && p.action) order.push({ label: labelOf(graph, from.id, p.action), screen: from });
  return (
    <>
      <PanelHead title={PROBLEM_TEXT[p.kind]} onClose={onClose} />
      <Stack direction="horizontal" gap={2} vAlign="center"><ProblemMark problem={p} /><StackItem size="fill"><Text>{isGuess(p) ? '추측' : '확실한 오류'} · {WHY[p.by]}{p.count > 1 ? ` · ${p.count}번` : ''}</Text></StackItem></Stack>
      {at ? (
        <Stack direction="horizontal" gap={3} vAlign="start">
          <StackItem size="static" style={both ? styles.half : styles.shot}><ScreenShot screen={at} name={shownName(graph, at.id)} image={urls[at.id]} tone="bad" outline={from && p.action ? [p.action] : []} /></StackItem>
          {both ? <StackItem size="static" style={styles.half}><ScreenShot screen={shown} name={shownName(graph, shown.id)} image={urls[shown.id]} /></StackItem> : null}
        </Stack>
      ) : null}
      <Part title={from && p.action ? `‘${labelOf(graph, from.id, p.action)}’ 누른 순간` : '그 순간'}>
        <Stack padding={2} style={styles.excerpt}>{p.summary}</Stack>
        {p.log ? <Button label={isLogOpen ? '로그 닫기' : '로그 전체 보기'} size="sm" variant="secondary" width="100%" aria-expanded={isLogOpen} onClick={onLog} /> : null}
      </Part>
      {order.length ? (
        <Part title="여기까지 누른 순서">
          <List density="compact" listStyle="decimal">{order.map((o, i) => <ListItem key={i} label={o.label} description={shownName(graph, o.screen.id)} />)}</List>
        </Part>
      ) : null}
      {at ? <Button label={`${shownName(graph, at.id)} 화면 보기`} size="sm" variant="secondary" width="100%" onClick={() => onSelect(at.id)} /> : null}
    </>
  );
}

const DID_LINES = 7;
export function Exploring({ state, graph, start, only, isNew, avoid, onClose, onSelect, onProblem }: { state: ExplorationState; graph: ScreenGraph | undefined; /** 시작할 때 이미 있던 것 */ start: { screens: number; events: number; problems: number }; /** 이 화면의 남은 버튼만 탐색한다 */ only: string | undefined; /** 새 지도를 만드는 중 */ isNew: boolean; avoid: number; onClose: () => void; onSelect: (screen: string) => void; onProblem: (i: number) => void }) {
  const chosen = only === undefined ? undefined : graph?.screens.find((s) => s.id === only), isLost = state.done?.endedBy === 'unreached';
  const did = graph?.history.slice(start.events).slice(-DID_LINES).toReversed() ?? [], found = graph ? problemOrder(graph, start.problems) : [];
  return (
    <>
      {state.running ? <PanelHead title={state.stopping ? '중지하고 있어요' : state.going ? '고른 화면으로 가고 있어요' : state.steps || chosen ? '탐색하고 있어요' : '앱을 켜고 있어요'} sub={state.going ? `${chosen ? `‘${shownName(graph!, chosen.id)}’까지 · ` : ''}${goingText(state.going)}` : chosen && `‘${shownName(graph!, chosen.id)}’에서 안 눌러 본 버튼을 눌러요`} leading={<Spinner size="sm" aria-label="탐색하는 중" />} />
        : <PanelHead title={state.error ? '탐색이 멈췄어요' : state.done?.endedBy === 'stopped' ? '탐색을 멈췄어요' : isLost ? '고른 화면에 가지 못했어요' : '탐색이 끝났어요'} sub={endText(state, chosen && untried(chosen).length)} onClose={onClose} />}
      {chosen && isLost ? <Text color="secondary">{graph!.app.platform === 'web' ? '‘이어서 탐색’을 하면 다른 길을 찾을 수도 있어요' : '기기에서 그 화면을 직접 열어 두고 ‘여기부터 탐색’을 다시 누르면, 거기서 바로 시작해요'}</Text> : null}
      {chosen && isLost ? <Button label={`${shownName(graph!, chosen.id)} 화면 보기`} size="sm" variant="secondary" width="100%" onClick={() => onSelect(chosen.id)} /> : null}
      <Stack direction="vertical" gap={1}>
        <ProgressBar label="누른 횟수" isLabelHidden value={state.done && state.done.endedBy !== 'stopped' && !isLost ? state.max : state.steps} max={Math.max(1, state.max)} />
        <Text type="supporting" color="secondary" hasTabularNumbers>버튼 {state.steps}번 눌렀어요 · 최대 {state.max}번 · 누르지 않는 버튼 {avoid}개</Text>
      </Stack>
      <Stack direction="horizontal" gap={6}>
        {([[isNew ? String(state.screens) : `+${Math.max(0, state.screens - start.screens)}`, isNew ? '찾은 화면' : '새 화면'], [String(state.steps || !graph ? state.untried : graph.screens.reduce((n, s) => n + untried(s).length, 0)), '안 눌러 본 버튼']] as const).map(([n, of]) => (
          <Stack key={of} direction="vertical" gap={0}><Heading level={1} accessibilityLevel={3}>{n}</Heading><Text type="supporting" color="secondary">{of}</Text></Stack>
        ))}
      </Stack>
      {graph && found.length ? <Part title="새로 찾은 오류"><List density="compact">{found.map((i) => <ProblemRow key={i} graph={graph} index={i} onOpen={onProblem} />)}</List></Part> : null}
      {graph && !state.running ? <ScreensLeft graph={graph} max={5} onSelect={onSelect} /> : null}
      {graph && did.length ? <Part title="방금 한 일"><List density="compact" aria-label="방금 한 일">{did.map((e, i) => { const { did: what, after } = eventText(graph, e); return <ListItem key={graph.history.length - i} label={what} {...(after ? { description: after } : {})} />; })}</List></Part> : null}
    </>
  );
}
