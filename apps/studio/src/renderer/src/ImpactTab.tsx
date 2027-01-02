// 변경 영향 탭(spec 0010): 앱의 코드가 바뀌면 어느 화면을 다시 봐야 하는지 고르고, 그 화면의 테스트만 만들어 이 기기에서 돌린다.
// 화면 흐름은 목록의 것을, 앱 저장소는 앱마다 한 번 고른 폴더를 쓴다. 계산은 작업 프로세스가 하고(기기도 AI 도 쓰지 않는다), 저장소는 읽기만 한다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { List, ListItem } from '@astryxdesign/core/List';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { screenOfTest } from '@sinclair/protocol';
import { shownNames } from '@sinclair/ui';
import type { GraphLoad, GraphSummaryView, ImpactRepoView, ImpactView, StudioApi, TestRunResultView } from '../../shared/studio-ipc.ts';
import { OutcomeIcon, type Activity, type ActivityState } from './activity.tsx';
import { avoidList, remembered } from './explore-prefs.ts';
import { ImpactScenes, type SceneShots } from './ImpactScenes.tsx';
import { baseOptions, byScreen, firstBase, GROUPS, headline, needsLook, reasonsOf, recheckLines, recheckSummary, repoKey, summaryText, TYPED, VERDICTS } from './impact-model.ts';
import { RESULT_LABEL, whenText } from './labels.ts';
import { latestFor, mapLabel } from './map-model.ts';
import { ProblemBanner, type Problem } from './problem.tsx';
import { outcomeOf, statusText } from './RunPanel.tsx';
import { useCommands } from './useCommands.ts';
import { liveOf, useTestRun, type LiveResult } from './useTestRun.ts';

const styles: Record<string, CSSProperties> = {
  page: { height: '100%', overflow: 'auto' },
  grow: { minWidth: 0 },
  /** 버튼은 줄이지 않는다: 창이 좁으면 옆의 글이 줄을 바꾼다. 줄이면 버튼의 글자가 잘린다 */
  keep: { flexShrink: 0 },
  /** 바로 아래에 연 화면이 있으면 그 사이에 줄을 긋지 않는다 */
  opened: { borderBlockEnd: 'none' },
  wide: { width: '100%', maxWidth: 'calc(var(--spacing-10) * 24)' },
};
/** 까닭과 파일을 이만큼만 펼친다: 앱 모듈의 변경은 수백 개가 되기도 한다 */
const SHOWN = 100;
/** 중지해서 돌지 않은 것은 결과가 아니다 */
const ranIn = (tests: readonly TestRunResultView[]): TestRunResultView[] => tests.filter((t) => t.errorCode !== 'cancelled' && t.errorCode !== 'stopped');

export interface ImpactTabProps {
  api: StudioApi; active: boolean; deviceId: string; deviceLabel: string; appId: string;
  /** 다른 일이 이 기기를 쓰는 중 */ isDeviceBusy: boolean;
  onBusyChange: (busy: boolean) => void; onActivity: (a: Activity | undefined) => void;
  /** 끝난 테스트들(화면 흐름의 약한 곳이 쓴다) */ onResults: (runId: string | undefined, tests: TestRunResultView[]) => void;
  onShowOnMap: (graphId: string, screen: string) => void; onOpenTrace: (runId: string) => void; onOpenSettings: () => void;
}

export function ImpactTab({ api, active, deviceId, deviceLabel, appId, isDeviceBusy, onBusyChange, onActivity, onResults, onShowOnMap, onOpenTrace, onOpenSettings }: ImpactTabProps) {
  const impactApi = api.impact!;
  const [items, setItems] = useState<GraphSummaryView[]>();
  const [picked, setPicked] = useState<string>();
  const [problem, setProblem] = useState<Problem>();
  /** 고른 앱의 저장소. undefined 는 읽는 중, null 은 아직 고르지 않음 */
  const [repo, setRepo] = useState<ImpactRepoView | null>();
  const [base, setBase] = useState('');
  const [typed, setTyped] = useState('');
  const [view, setView] = useState<ImpactView & { of: string }>();
  const [isAnalyzing, setAnalyzing] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [results, setResults] = useState<ReadonlyMap<string, TestRunResultView & { runId?: string | undefined }>>(new Map());
  /** 화면으로 열어 본 줄. 한 번에 하나 */
  const [opened, setOpened] = useState<string>();
  const [kept, setKept] = useState<readonly string[]>([]);
  const run = useTestRun(api), { running } = run.state;

  useEffect(() => {
    if (active) void api.graphs!.list().then(setItems, (e: unknown) => { setItems((l) => l ?? []); setProblem({ title: '탐색한 화면 흐름의 목록을 읽지 못했어요', error: e }); });
  }, [api, active]);
  // 고르지 않았으면 위에서 고른 앱의 것, 그것도 없으면 가장 최근 것(목록은 최근 것부터)
  const map = items?.find((g) => g.id === picked) ?? (items && (latestFor(items, appId.trim()) ?? items[0]));
  const mapId = map?.id, isWeb = map?.platform === 'web', key = map && repoKey(map);

  /** 늦게 온 앞의 답이 나중에 고른 것을 덮지 않게 */
  const turn = useRef(0);
  const applyRepo = (r: ImpactRepoView | null): void => { setRepo(r); if (r) { setBase(firstBase(r)); setTyped(''); } };
  const clear = (): void => { setView(undefined); setResults(new Map()); setKept([]); setOpened(undefined); };
  useEffect(() => {
    if (!map) return;
    const mine = ++turn.current;
    setProblem(undefined); setRepo(undefined); setAnalyzing(false); clear();
    if (isWeb) return;
    impactApi.repo(repoKey(map), map.at).then((r) => { if (mine === turn.current) applyRepo(r); }, (e: unknown) => { if (mine === turn.current) { setRepo(null); setProblem({ title: '앱 저장소를 읽지 못했어요', error: e }); } });
  }, [impactApi, mapId]); // eslint-disable-line react-hooks/exhaustive-deps
  // 다시 이 탭을 보면 그 사이 받은 커밋도 보이게 다시 읽는다. 고른 커밋은 그대로 둔다
  useEffect(() => {
    if (!active || !map || isWeb || !repo) return;
    const mine = turn.current;
    void impactApi.repo(key!, map.at).then((r) => { if (r && mine === turn.current) setRepo(r); }, () => { /* 있던 것을 둔다. 계산할 때 까닭이 나온다 */ });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseRepo = async (): Promise<void> => {
    if (!map) return;
    setProblem(undefined);
    const mine = turn.current;
    try { const r = await impactApi.chooseRepo(repoKey(map), map.at); if (r && mine === turn.current) { clear(); applyRepo(r); } } catch (e) { if (mine === turn.current) setProblem({ title: '이 폴더는 쓸 수 없어요', error: e }); }
  };
  const from = base === TYPED ? typed.trim() : base;
  const avoid = useCallback((): string[] => avoidList(remembered(map?.resume?.appId ?? appId.trim())), [map, appId]);
  const canAnalyze = !!map && !!repo && !!from && !isAnalyzing && !running;
  const analyze = async (): Promise<void> => {
    if (!canAnalyze) return;
    const mine = ++turn.current;
    setProblem(undefined); clear(); setAnalyzing(true); setPicked(map.id); // 그 사이 새로 탐색한 것이 생겨도 고른 것을 바꾸지 않는다
    try {
      const v = await impactApi.analyze({ app: key!, graph: map.id, base: from, avoid: avoid() });
      if (mine !== turn.current) return;
      setView({ ...v, of: map.id });
      setChosen(new Set(v.check.filter((c) => !c.noTest).map((c) => c.id)));
    } catch (e) { if (mine === turn.current) setProblem({ title: '확인할 화면을 고르지 못했어요', error: e }); }
    finally { if (mine === turn.current) setAnalyzing(false); }
  };

  // 고른 화면의 테스트. 화면은 확인할 순서대로 준다
  const toRun = view?.check.filter((c) => chosen.has(c.id) && !c.noTest).map((c) => c.id) ?? [];
  const cannotRun = !deviceId ? '위에서 기기를 고르면 테스트할 수 있어요' : isDeviceBusy ? '다른 일이 이 기기를 쓰고 있어요' : !toRun.length ? '테스트할 화면을 골라 주세요' : '';
  const start = async (): Promise<void> => {
    if (!view || cannotRun || running) return;
    setResults((r) => new Map([...r].filter(([id]) => !toRun.includes(id)))); setKept([]); setOpened((o) => (o && toRun.includes(o) ? undefined : o));
    await run.start(async () => { const r = await impactApi.run({ deviceId, graph: view.of, screens: toRun, avoid: avoid() }); setKept(r.kept); return r; });
  };
  const { done } = run.state;
  /** 줄로 옮긴 실행. 옮기기 전에도 그 결과로 그려, 열어 둔 화면이 닫혔다 열리며 그림을 다시 받지 않는다 */
  const [moved, setMoved] = useState<typeof done>();
  const leaving = done && done !== moved ? byScreen(ranIn(done.tests)) : undefined;
  // 그리기 전에 옮긴다(useLayoutEffect): 실행이 끝나면 도는 동안의 결과가 사라져, 뒤에 옮기면 줄이 잠깐 비어 보인다
  useLayoutEffect(() => {
    if (!done) return;
    const ran = ranIn(done.tests);
    setMoved(done);
    onResults(done.traceDir ? run.state.runId : undefined, ran);
    const now = byScreen(ran), { runId } = run.state;
    setResults((r) => new Map([...r, ...[...now].map(([id, t]) => [id, { ...t, runId }] as const)]));
    // 봐야 할 첫 화면을 펼쳐 둔다. 그 사이 연 것이 있으면 그대로
    setOpened((o) => o ?? view?.check.find((c) => { const t = now.get(c.id); return t && needsLook(t); })?.id);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onBusyChange(running); }, [running, onBusyChange]);
  const ended = done && !done.cancelled ? recheckSummary(done.tests) : undefined;
  const text = running || done || run.state.error ? ended ?? statusText(run.state) : isAnalyzing ? '확인할 화면을 고르고 있어요' : '';
  const state: ActivityState | undefined = running || isAnalyzing ? 'running' : run.state.error || done?.summary.failed || done?.summary.blocked || done?.tests.some((t) => t.recheck && t.recheck.verdict !== 'same') ? 'fail' : done ? 'ok' : undefined;
  useEffect(() => { onActivity(state && text ? { state, text } : undefined); }, [state, text, onActivity]);
  useCommands(api, active, { run: () => { if (view && toRun.length) void start(); else void analyze(); }, stop: () => { if (running) void run.stop(); } });

  const live = liveOf(run.state), liveAt = live.at === undefined ? undefined : screenOfTest(live.at)?.screen;
  const liveAll = [...live.ended].flatMap(([name, r]) => { const at = screenOfTest(name); return at ? [[at.screen, r] as const] : []; });
  // 판정이 올 때까지(0.1초 안팎)는 아직 도는 것으로 둔다: 러너의 '실패' 가 스치고 나서 '같아요' 로 바뀌었다(실기 iPhone, 2027-01-02)
  const liveEnded = new Map(liveAll.filter(([, r]) => r.judged)), judging = new Set(liveAll.flatMap(([id, r]) => (r.judged ? [] : [id])));
  const openRun = opened ? (liveEnded.has(opened) || leaving?.has(opened) ? run.state.runId : results.get(opened)?.runId) : undefined, of = view?.of;
  const shots = useMemo((): SceneShots => {
    let load: Promise<GraphLoad> | undefined;
    const ask = async (screen: string) => api.graphs!.shot((await (load ??= api.graphs!.load(of!))).handle, screen);
    return {
      // 손잡이는 다른 화면 흐름을 여럿 열면 놓인다: 그때는 한 번 다시 연다
      expected: (screen) => ask(screen).catch(() => { load = undefined; return ask(screen); }),
      actual: async (attemptId, step) => (openRun && api.trace ? api.trace.shot(openRun, attemptId, step) : null),
    };
  }, [api, of, openRun]);
  const names = useMemo(() => (view ? shownNames(view.graph) : undefined), [view]);
  const impacted = new Map(view?.impact.screens.map((s) => [s.id, s]));
  const options = useMemo(() => (repo ? baseOptions(repo) : []), [repo]);

  const row = ({ id, noTest }: ImpactView['check'][number]) => {
    const { name = id, from: via } = names?.get(id) ?? {}, s = impacted.get(id), reasons = reasonsOf(s), now = liveEnded.get(id) ?? leaving?.get(id), r: LiveResult & Pick<TestRunResultView, 'error'> | undefined = now ?? results.get(id), judged = r?.recheck, scenes = r?.scenes;
    const nameOf = (at: string): string => names?.get(at)?.name ?? at, isOpen = opened === id && !!scenes, isRunning = running && (liveAt === id || judging.has(id));
    const outcome = isRunning ? 'running' as const : judged ? VERDICTS[judged.verdict].outcome : r ? outcomeOf(r.result) : undefined;
    const said = isRunning ? '테스트 중' : judged ? VERDICTS[judged.verdict].label : r ? RESULT_LABEL[r.result] ?? r.result : undefined;
    const bad = !judged && r && (r.result === 'failed' || r.result === 'blocked');
    const line = (
      <ListItem key={id} align="start" {...(isOpen ? { style: styles.opened } : {})}
        startContent={<CheckboxInput label={`${name} 테스트하기`} isLabelHidden size="sm" value={chosen.has(id) && !noTest} isDisabled={!!noTest || running} onChange={(on) => setChosen((c) => { const next = new Set(c); if (on) next.add(id); else next.delete(id); return next; })} />}
        label={via ? `${name} (${via})` : name}
        description={
          <Stack direction="vertical" gap={1}>
            {judged && judged.verdict !== 'same' ? (scenes ? [headline(r!, nameOf)] : recheckLines(judged, nameOf)).map((l) => <Text key={l} weight="semibold" wordBreak="break-word">{l}</Text>) : null}
            {bad ? <Text weight="semibold" wordBreak="break-word">{headline(r, nameOf)}</Text> : null}
            {scenes ? <Stack direction="horizontal"><Button label={`${name}: ${isOpen ? '화면 닫기' : '화면으로 보기'}`} style={styles.keep} size="sm" variant="secondary" aria-expanded={isOpen} onClick={() => setOpened(isOpen ? undefined : id)}>{isOpen ? '화면 닫기' : '화면으로 보기'}</Button></Stack> : null}
            {reasons[0] ? <Text type="supporting" color="secondary" wordBreak="break-word">{reasons[0].text}</Text> : null}
            {s?.path.length && !scenes ? <Text type="supporting" color="secondary" wordBreak="break-word">{`가는 길: ${s.path.join(' → ')}`}</Text> : null}
            {noTest ? <Text type="supporting" color="secondary">{`직접 봐 주세요. 테스트를 만들 수 없어요: ${noTest}`}</Text> : null}
            {kept.includes(id) ? <Text type="supporting" color="secondary">고쳐 쓴 테스트가 있어서 그대로 돌렸어요</Text> : null}
            {reasons.length ? (
              <Collapsible defaultIsOpen={false} trigger={<Text type="supporting" color="secondary">{`바뀐 파일 ${reasons.length}개`}</Text>}>
                <List density="compact" aria-label={`${name} 화면의 까닭`}>{reasons.slice(0, SHOWN).map((x, i) => <ListItem key={i} label={<Text type="supporting" wordBreak="break-word">{x.file}</Text>} description={x.text} />)}</List>
              </Collapsible>
            ) : null}
          </Stack>
        }
        endContent={
          <Stack direction="horizontal" gap={2} vAlign="center" style={styles.keep}>
            {outcome ? <><OutcomeIcon outcome={outcome} /><Text type="supporting" color="secondary">{said}</Text></> : null}
            <Button label={`${name}: 화면 흐름에서 보기`} style={styles.keep} size="sm" variant="ghost" onClick={() => onShowOnMap(view!.graphId, id)}>화면 흐름에서 보기</Button>
          </Stack>
        } />
    );
    return isOpen ? [line, <ImpactScenes key={`${id}:${scenes.attemptId}`} name={name} result={{ ...r!, scenes }} shots={shots} graph={view!.graph} nameOf={nameOf} impacted={impacted} />] : line;
  };
  const files = (title: string, list: readonly string[]) => (list.length ? (
    <Collapsible defaultIsOpen={false} trigger={<Text>{title}</Text>}>
      <List density="compact" aria-label={title}>{list.slice(0, SHOWN).map((f) => <ListItem key={f} label={<Text type="supporting" wordBreak="break-word">{f}</Text>} />)}{list.length > SHOWN ? <ListItem label={`그 밖에 ${list.length - SHOWN}개`} /> : null}</List>
    </Collapsible>
  ) : null);

  if (items && !items.length) return <EmptyState title="아직 화면 흐름이 없어요" description="화면 흐름 탭에서 앱을 먼저 탐색하면, 코드가 바뀔 때 어느 화면을 봐야 하는지 여기서 골라 드려요" />;
  return (
    <Stack as="section" aria-label="변경 영향" direction="vertical" gap={4} padding={4} style={styles.page}>
      <Stack direction="vertical" gap={3} style={styles.wide}>
        <Selector label="화면 흐름" size="sm" options={(items ?? []).map((g) => ({ value: g.id, label: mapLabel(g) }))} value={mapId ?? ''} onChange={(v) => { if (v) setPicked(v); }} isDisabled={running || !items} />
        {isWeb ? null : (
          <Stack direction="horizontal" gap={2} vAlign="center">
            <StackItem size="fill" style={styles.grow}>
              <Text type="label">앱 코드</Text>
              <Text type="supporting" color="secondary" wordBreak="break-word" aria-label="앱 저장소">{repo === undefined ? '읽고 있어요' : repo === null ? '앱의 git 저장소 폴더를 한 번만 골라 주세요. 읽기만 하고 고치지 않아요' : `${repo.dir} · 지금 ${repo.branch ?? '커밋'}: ${repo.head.subject} (${whenText(repo.head.at)})`}</Text>
            </StackItem>
            <Button label={repo ? '다른 폴더' : '폴더 고르기'} style={styles.keep} size="sm" variant={repo === null ? 'primary' : 'secondary'} isDisabled={repo === undefined || running || isAnalyzing} onClick={() => void chooseRepo()} />
          </Stack>
        )}
        {repo ? (
          <>
            <Selector label="어디부터 바뀐 것을 볼까요" size="sm" hasSearch searchPlaceholder="커밋 제목 찾기" description="탐색한 앱을 빌드한 커밋을 고르면 가장 정확해요" options={options} value={base} onChange={(v) => { if (v) setBase(v); }} isDisabled={running || isAnalyzing} />
            {base === TYPED ? <TextInput label="브랜치, 태그나 커밋 이름" size="sm" placeholder="예: release/1.2" value={typed} onChange={setTyped} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void analyze(); } }} /> : null}
            {repo.dirty ? <Text type="supporting" color="secondary">커밋하지 않은 변경이 있어요. 그 변경은 계산에 들어가지 않아요</Text> : null}
            <Stack direction="horizontal" gap={2}><Button label={isAnalyzing ? '고르고 있어요' : '확인할 화면 고르기'} size="sm" variant={view ? 'secondary' : 'primary'} isLoading={isAnalyzing} isDisabled={!canAnalyze} onClick={() => void analyze()} /></Stack>
          </>
        ) : null}
        {problem ? <ProblemBanner problem={problem} onOpenSettings={onOpenSettings} onDismiss={() => setProblem(undefined)} /> : null}
      </Stack>

      {isWeb ? <EmptyState title="웹 화면은 아직 안 돼요" description="Android와 iPhone 앱의 화면 흐름을 골라 주세요" /> : null}
      {view ? (
        <Stack as="section" aria-label="확인할 화면" direction="vertical" gap={4} style={styles.wide}>
          <Heading level={2}>{summaryText(view)}</Heading>
          {view.impact.wholeApp.length ? <Banner status="warning" title="빌드 설정이 바뀌어 모든 화면을 확인해요" description={view.impact.wholeApp.slice(0, 5).join(', ')} /> : null}
          {view.check.length && api.testRun ? (
            <Stack direction="vertical" gap={1}>
              <Stack direction="horizontal" gap={2} vAlign="center" wrap="wrap">
                {running ? <Button label="중지" style={styles.keep} size="sm" variant="destructive" onClick={() => void run.stop()} /> : <Button label={`고른 화면 ${toRun.length}개 테스트`} style={styles.keep} size="sm" variant="primary" isDisabled={!!cannotRun} onClick={() => void start()} />}
                {done?.traceDir && run.state.runId ? <Button label="트레이스 보기" style={styles.keep} size="sm" variant="secondary" onClick={() => onOpenTrace(run.state.runId!)} /> : null}
              </Stack>
              <Text role="status" aria-label="테스트 상태" type="supporting" color="secondary">{running || done ? text : cannotRun || `${deviceLabel || '고른 기기'}에서 화면마다 앱을 다시 켜고 버튼을 눌러 찾아가요. 앱 데이터는 지우지 않아요`}</Text>
              {run.state.error ? <ProblemBanner problem={{ title: '테스트를 실행하지 못했어요', error: run.state.error }} onOpenSettings={onOpenSettings} /> : null}
            </Stack>
          ) : null}
          {GROUPS.map((g) => {
            const list = view.check.filter((c) => (c.level ?? 'rest') === g.id);
            return list.length ? (
              <Stack key={g.id} direction="vertical" gap={1}>
                <Heading level={3}>{`${g.title} ${list.length}개`}</Heading>
                <Text type="supporting" color="secondary">{g.why}</Text>
                <List hasDividers aria-label={g.title}>{list.map(row)}</List>
              </Stack>
            ) : null;
          })}
          {files(`화면을 찾지 못한 코드 ${view.impact.unmapped.length}개. 직접 봐 주세요`, view.impact.unmapped)}
          {files(`앱에 들어가지 않아 뺀 파일 ${view.impact.ignored.length}개`, view.impact.ignored)}
          <Text type="supporting" color="secondary">앱을 빌드하지 않고 코드와 화면의 글자를 맞춰 고른 짐작이에요. 글자가 없는 변경은 놓칠 수 있어요</Text>
        </Stack>
      ) : null}
    </Stack>
  );
}
