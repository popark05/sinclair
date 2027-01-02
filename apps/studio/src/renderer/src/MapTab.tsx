// 지도 탭: 탐색한 지도가 가운데 있고, 옆의 한 칸이 지금 하는 일에 따라 바뀐다(요약, 고른 화면, 오류 하나, 탐색 진행, 세션).
// 탐색과 세션이 따로 탭이던 것을 여기로 합쳤다. 탐색하는 동안 지도가 그 자리에서 자란다.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Layout, LayoutContent, LayoutPanel, Stack, StackItem } from '@astryxdesign/core/Layout';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { ButtonGroup } from '@astryxdesign/core/ButtonGroup';
import { ContextMenu, type ContextMenuItemData, type ContextMenuOption } from '@astryxdesign/core/ContextMenu';
import { DropdownMenu, DropdownMenuDivider, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Icon } from '@astryxdesign/core/Icon';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Popover } from '@astryxdesign/core/Popover';
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import type { GraphScreen } from '@sinclair/protocol';
import { crashNode, isBigMap, nodeOfProblem, PROBLEM_TEXT, problemOf, problemsOn, ScreenMap, shownName, untried, weakSpots } from '@sinclair/ui';
import '@sinclair/ui/screen-map.css';
import './map-tab.css';
import { isStartApp, MAX_EXPLORE_STEPS, type SessionMapView, type StudioApi } from '../../shared/studio-ipc.ts';
import type { Activity } from './activity.tsx';
import { avoidList, DEFAULT_AVOID, remember, remembered } from './explore-prefs.ts';
import { explorationText, flowTo, latestFor, mapLabel, sessionFlow, sessionStart, type SessionStart } from './map-model.ts';
import { LogSheet } from './LogSheet.tsx';
import { Exploring, Overview, PanelHead, ProblemDetail, ScreenDetail, WeakOverview, type WeakFilter } from './MapSide.tsx';
import { ProblemBanner } from './problem.tsx';
import { SessionPanel, type SessionPanelProps } from './SessionPanel.tsx';
import { useCommands } from './useCommands.ts';
import { useExploration } from './useExploration.ts';
import { useMaps, useScreenTests, useShots, type TestResults } from './useMaps.ts';

const DEFAULT_STEPS = 60;
const styles: Record<string, CSSProperties> = {
  bar: { borderBottom: '1px solid var(--color-border)', flexShrink: 0 },
  fill: { height: '100%', minHeight: 0 },
  map: { minHeight: 0, position: 'relative' },
  scroll: { height: '100%', overflow: 'auto' },
  hidden: { display: 'none' },
  keep: { flexShrink: 0 },
};
/** 옆 칸의 바닥. 화면이나 오류를 고르면 그 위에 상세가 오고, 닫으면 바닥으로 돌아온다 */
type Base = 'home' | 'session' | 'explore';

export interface MapTabProps {
  api: StudioApi; active: boolean; deviceId: string; deviceLabel: string; appId: string;
  /** 데몬의 Run 이 이 기기를 쓰는 중 */ deviceInUse: boolean;
  /** 테스트나 녹화 재생이 이 기기를 쓰는 중 */ isDeviceBusy: boolean;
  onExploreBusy: (busy: boolean) => void; onExploreActivity: (a: Activity | undefined) => void;
  onOpenSettings: () => void; onOpenTrace: (runId: string) => void;
  /** 화면별 테스트의 마지막 결과 */ results: TestResults;
  /** 테스트 탭의 '화면 흐름에서 보기'. nonce 가 바뀔 때마다 */ openRequest?: { graphId: string; screen: string; nonce: number } | undefined;
  session: Pick<SessionPanelProps, 'onBusyChange' | 'onActivity' | 'onOpenTest' | 'onTurn' | 'target' | 'goalRequest'>;
  isSessionRunning: boolean;
  /** 세션 칸이 보이고 '지금 화면 확인하기' 가 열려 있는가 */ onChecking: (checking: boolean) => void;
}

export function MapTab({ api, active, deviceId, deviceLabel, appId, deviceInUse, isDeviceBusy, onExploreBusy, onExploreActivity, onOpenSettings, onOpenTrace, results, openRequest, session, isSessionRunning, onChecking }: MapTabProps) {
  const maps = useMaps(api, active), { open, items } = maps, graph = open?.graph;
  const { state, start: startExploring, stop } = useExploration(api);
  const { urls, small } = useShots(api, open);
  const [base, setBase] = useState<Base>(api.graphs ? 'home' : 'session');
  /** 고른 자리: 화면 id 나 오류(`!번째`) */
  const [selected, setSelected] = useState<string>();
  /** 여기까지의 순서만 본다. 자리의 이름이거나, 세션이 간 토막(기록의 몇 번째부터 몇 번째 앞까지) */
  const [flow, setFlow] = useState<string | { from: number; to: number }>();
  const [filter, setFilter] = useState<WeakFilter>('all');
  const [log, setLog] = useState<number>();
  const side = useResizable({ defaultSize: 336, minSize: 300, maxSize: 560, collapsible: true, collapsedSize: 40 });
  const { isCollapsed: isSideShut, expand: openSide } = side;
  /** 옆 칸에 무엇을 보인다. 칸이 접혀 있으면 편다: 눌렀는데 아무것도 안 보이면 안 된다 */
  const front = useCallback((what: Base): void => { setSelected(undefined); setLog(undefined); setBase(what); openSide(); }, [openSide]);
  const select = useCallback((node: string | undefined): void => { setSelected(node); setLog(undefined); if (node !== undefined) openSide(); }, [openSide]);

  // 어느 앱을, 어느 지도에
  const summary = items.find((g) => g.id === open?.id);
  const app = appId.trim() || summary?.resume?.appId || '';
  const [avoid, setAvoid] = useState('');
  useEffect(() => { setAvoid(remembered(app)); }, [app]);
  const changeAvoid = (text: string): void => { setAvoid(text); remember(app, text); };
  const [steps, setSteps] = useState(DEFAULT_STEPS);
  const missing = !deviceId ? '위에서 기기를 고르면 시작할 수 있어요' : !app ? '위에 앱 id(웹은 시작 주소)를 넣으면 시작할 수 있어요' : !isStartApp(app) ? '위에 넣은 앱 id나 시작 주소가 올바르지 않아요'
    : deviceInUse ? '다른 테스트 실행이 이 기기를 쓰고 있어요' : isSessionRunning ? '세션이 이 기기를 쓰고 있어요' : isDeviceBusy ? '테스트나 재생이 이 기기를 쓰고 있어요' : '';
  const resume = summary?.resume?.appId === app ? summary : latestFor(items, app);

  // 앱이 정해지거나 바뀌면 그 앱의 지도를 연다. 처음에 그 앱의 것이 없으면 가장 최근 지도
  const autoFor = useRef<string>(undefined);
  useEffect(() => {
    const wanted = appId.trim();
    if (!maps.listed || state.running || autoFor.current === wanted) return;
    const isFirst = autoFor.current === undefined;
    autoFor.current = wanted;
    const target = latestFor(items, wanted) ?? (isFirst ? items.reduce<(typeof items)[number] | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined) : undefined);
    if (target && target.id !== open?.id) void openMap(target.id);
  }, [maps.listed, items, appId, state.running]); // eslint-disable-line react-hooks/exhaustive-deps
  const settle = (): void => { select(undefined); setFlow(undefined); setFilter('all'); };
  const openMap = async (id: string) => { settle(); setBase((b) => (b === 'explore' ? 'home' : b)); return maps.show(id); };
  const openFolder = (): void => { settle(); setBase((b) => (b === 'explore' ? 'home' : b)); void maps.openDir(); };

  /** 묶은 사본을 만들어 연다. 보던 것은 목록에 그대로 남는다 */
  const groupCopies = async (id: string): Promise<void> => { try { const made = await api.graphs!.group(id); await maps.refresh(); await openMap(made.id); } catch (e) { maps.report({ title: '비슷한 화면을 묶지 못했어요', error: e }); } };

  // 탐색
  /** 시작할 때 이미 있던 것: 새로 찾은 것을 가려낸다 */
  const [before, setBefore] = useState<{ ids: ReadonlySet<string>; events: number; problems: number; only: string | undefined; isNew: boolean; back?: string | undefined }>({ ids: new Set(), events: 0, problems: 0, only: undefined, isNew: true });
  const [options, setOptions] = useState(false);
  /** 누르지 않을 버튼이 비어 있어 한 번 더 묻는 시작 */
  const [confirming, setConfirming] = useState<{ fresh?: boolean; only?: string }>();
  const begin = async (how: { fresh?: boolean; only?: string }): Promise<void> => {
    setConfirming(undefined); setOptions(false);
    const id = how.fresh ? undefined : resume?.id, back = open?.id;
    const map = id === undefined ? undefined : id === open?.id ? open : await openMap(id);
    if (id !== undefined && !map) return; // 지도를 열지 못했다. 까닭은 maps.problem 이 말한다
    if (!map) maps.clear();
    settle(); front('explore');
    setBefore({ ids: new Set(map?.graph.screens.map((s) => s.id)), events: map?.graph.history.length ?? 0, problems: map?.graph.problems?.length ?? 0, only: how.only, isNew: !map, back });
    await startExploring({ deviceId, app, steps, avoid: avoidList(avoid), ...(id !== undefined ? { resume: id } : {}), ...(how.only !== undefined ? { only: how.only } : {}) });
  };
  const pressStart = (how: { fresh?: boolean; only?: string } = {}): void => { if (missing || state.running) return; if (avoidList(avoid).length) void begin(how); else setConfirming(how); };
  const { follow, refresh, show } = maps;
  // 한 번 누를 때마다, 그리고 끝났을 때 지도를 따라 그린다
  useEffect(() => { if (state.id && (state.running ? state.steps : state.done || state.error?.saved)) void follow(state.id); }, [follow, state.id, state.running, state.steps, state.done, state.error]);
  useEffect(() => { if (!state.running && (state.done || state.error)) void refresh(); }, [refresh, state.running, state.done, state.error]);
  // 아무것도 남기지 못하고 끝났으면 보던 지도로 돌아간다
  useEffect(() => { if (state.error && !state.error.saved && !open && before.back) void show(before.back); }, [state.error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onExploreBusy(state.running); }, [state.running, onExploreBusy]);
  const text = explorationText(state);
  useEffect(() => { onExploreActivity(state.running ? { state: 'running', text } : state.error || state.done?.endedBy === 'unreached' ? { state: 'fail', text } : state.done ? { state: 'ok', text } : undefined); }, [text, state.running, state.error, state.done, onExploreActivity]);
  useCommands(api, active, { stop: () => { if (state.running) void stop(); }, run: () => { if (base !== 'session') pressStart(); } });

  // 세션: 같은 지도를 다시 읽으면 손잡이가 바뀌므로(작업 프로세스는 몇 개만 쥐고 있다) 시작할 자리도 새 손잡이로
  const [startAt, setStartAt] = useState<{ map: string; start: SessionStart }>();
  useEffect(() => { if (open?.id) setStartAt((s) => (s?.map === open.id && s.start.handle !== open.handle ? { ...s, start: { ...s.start, handle: open.handle } } : s)); }, [open]);
  /** 세션이 지나간 화면을 지도에 이었다: 보던 지도면 자란 것을 보인다. 지도가 없던 앱이면 새로 만든 것을 연다 */
  const latest = useRef(open);
  latest.current = open;
  const onMapped = useCallback((m: SessionMapView): void => { void refresh(); if (m.isNew || latest.current?.id === m.graph) void show(m.graph); }, [refresh, show]);
  const showPath = async (m: SessionMapView): Promise<void> => {
    if (open?.id === m.graph || await maps.show(m.graph)) setFlow({ from: m.path[0], to: m.path[1] });
  };
  const avoiding = useMemo(() => avoidList(remembered(graph?.app.id ?? '')), [graph?.app.id, avoid]); // eslint-disable-line react-hooks/exhaustive-deps
  const { goalRequest } = session;
  useEffect(() => { if (goalRequest) { setStartAt(undefined); front('session'); } }, [goalRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // 테스트와 약한 곳
  const tests = useScreenTests(api, active && !state.running, open, results);
  const isBig = !!graph && isBigMap(graph);
  const weak = useMemo(() => (graph && isBig ? weakSpots(graph, tests?.states) : []), [graph, isBig, tests?.states]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!openRequest || !maps.listed) return;
    const { graphId, screen } = openRequest;
    const go = async (): Promise<void> => {
      const map = open?.graphId === graphId ? open : await openMap(items.find((g) => g.graphId === graphId)?.id ?? '');
      if (map?.graph.screens.some((s) => s.id === screen)) { setFlow(screen); front('home'); setSelected(screen); }
    };
    if (open?.graphId === graphId || items.some((g) => g.graphId === graphId)) void go();
    else maps.report({ title: '이 테스트를 만든 화면 흐름을 찾지 못했어요. 이 컴퓨터에 없거나, 그 뒤에 이어서 탐색해 달라졌어요' });
  }, [openRequest?.nonce, maps.listed]); // eslint-disable-line react-hooks/exhaustive-deps

  // 고른 것
  const problem = selected === undefined ? undefined : problemOf(selected);
  const screen = graph?.screens.find((s) => s.id === selected);
  const hasProblem = problem !== undefined && !!graph?.problems?.[problem];
  const isSessionFront = base === 'session' && !screen && !hasProblem;
  const [checkOpen, setCheckOpen] = useState(false);
  const isChecking = checkOpen && isSessionFront && !(api.graphs && isSideShut);
  useEffect(() => { onChecking(isChecking); }, [isChecking, onChecking]);
  const flowing = useMemo(() => (graph && typeof flow === 'object' ? sessionFlow(graph, flow.from, flow.to) : graph && typeof flow === 'string' && (graph.screens.some((s) => s.id === flow) || graph.problems?.[problemOf(flow) ?? -1]) ? flowTo(graph, flow) : undefined), [graph, flow]);
  const fresh = useMemo(() => (base !== 'explore' || before.isNew || !graph ? undefined : new Set(graph.screens.filter((s) => !before.ids.has(s.id)).map((s) => s.id))), [base, before, graph]);
  // 고른 화면에 막 도착했으면 거기가 지금 자리다. 가는 중에는 자리를 모른다
  const last = !state.running || state.going ? undefined : !state.steps && before.only ? { arrived: before.only } : graph?.history.at(-1);
  const imageUrl = useCallback((s: GraphScreen) => small[s.id], [small]);
  const sharpUrl = useCallback((s: GraphScreen) => urls[s.id], [urls]);
  const showFlow = (node: string): void => { setFlow(node); select(node); };
  const pickProblem = (i: number): void => select(crashNode(i));
  const loadLog = useCallback((): Promise<string | null> => (open && log !== undefined ? api.graphs!.log(open.handle, log) : Promise.resolve(null)), [api, open?.id, log]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = screen && open ? sessionStart(open, screen.id, avoiding) : undefined;
  const isBusy = state.running || isSessionRunning;

  const sessionFrom = (at: typeof from): void => { if (at?.ok) { setStartAt({ map: open!.id, start: at.start }); front('session'); } };
  const canExplore = summary?.resume?.appId === app && !missing;
  const openTrace = (id: string): (() => void) | undefined => (tests?.failedRun[id] ? () => onOpenTrace(tests.failedRun[id]!) : undefined);

  // 오른쪽 버튼 메뉴: 오른쪽 칸과 도구 막대에 있는 일만 그 자리에서. 할 수 없는 것은 까닭과 함께 흐리게
  const fitRef = useRef<(() => void) | null>(null);
  const [menuFor, setMenuFor] = useState<string>();
  const openMenu = (e: MouseEvent<HTMLElement>): void => { const node = (e.target as Element).closest<HTMLElement>('[data-screen]')?.dataset.screen; setMenuFor(node); if (node !== undefined && node !== selected) select(node); };
  /** Mac 의 Chromium 은 Shift+F10 으로 메뉴를 열지 않는다. 고른 자리의 가운데를 오른쪽 버튼으로 누른 것으로 바꾼다 */
  const menuKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    const at = e.target as HTMLElement, r = at.getBoundingClientRect();
    at.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, detail: 1, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  };
  const menuItems = (): ContextMenuOption[] => {
    const item = (label: string, onClick: () => void, no = ''): ContextMenuItemData => ({ label, onClick, ...(no ? { isDisabled: true, description: no } : {}) });
    const whole = (): void => { setFlow(undefined); select(undefined); };
    const target = menuFor === undefined ? undefined : problemOf(menuFor), p = target === undefined ? undefined : graph?.problems?.[target], s = graph?.screens.find((x) => x.id === menuFor);
    if (!graph || (!s && !p)) {
      return [...(flowing ? [item('전체 흐름으로', whole)] : []), item(isSessionRunning ? '세션 보기' : '새 세션', () => { if (!isSessionRunning) setStartAt(undefined); front('session'); }),
        state.running ? item('탐색 중지', () => void stop(), !state.id || state.stopping ? '지금 누르는 것까지만 하고 중지해요' : '') : item(resume ? '이어서 탐색' : '탐색 시작', () => pressStart(), missing), item('전체 보기', () => fitRef.current?.())];
    }
    const node = menuFor!, logOf = (i: number): ContextMenuItemData[] => (graph.problems?.[i]?.log ? [item('로그 보기', () => { select(crashNode(i)); setLog(i); })] : []);
    const flowTo_ = item('여기까지 순서만 보기', () => showFlow(node), flow === node ? '이미 보고 있어요' : node === graph.root ? '시작 화면이에요' : '');
    if (p) return [{ type: 'section', title: PROBLEM_TEXT[p.kind], items: [...logOf(target!), flowTo_, ...(p.from ? [item(`${shownName(graph, p.from)} 화면 보기`, () => select(p.from))] : [])] }];
    const at = sessionStart(open!, node, avoiding), lost = at.ok ? '' : at.reason, busy = state.running ? '탐색이 돌고 있어요' : isSessionRunning ? '세션이 돌고 있어요' : '';
    const trace = openTrace(node), logs = problemsOn(graph, node).flatMap((x) => logOf(graph.problems!.indexOf(x))).slice(0, 1);
    return [
      { type: 'section', title: shownName(graph, node), items: [
        item('여기서 세션 시작', () => sessionFrom(at), busy || lost),
        item('여기부터 탐색', () => pressStart({ only: node }), busy || (untried(s!).length ? missing || (canExplore ? lost : '위에 고른 앱의 화면 흐름이 아니에요') : '남은 버튼이 없어요')),
        flowTo_,
      ] },
      ...(trace || logs.length ? [{ type: 'divider' as const }, ...(trace ? [item('트레이스 보기', trace)] : []), ...logs] : []),
    ];
  };

  const sessionPanel = (
    <Stack direction="vertical" gap={4} style={isSessionFront ? undefined : styles.hidden}>
      <PanelHead title="세션" onClose={api.graphs ? () => front(state.running ? 'explore' : 'home') : undefined} />
      <SessionPanel api={api} deviceId={deviceId} appId={appId} active={active} isFront={isSessionFront} deviceInUse={deviceInUse} isExploring={state.running} onOpenSettings={onOpenSettings} onCheckOpen={setCheckOpen} {...session} {...(api.graphs ? { onMapped, onShowPath: (m: SessionMapView) => void showPath(m) } : {})} {...(deviceLabel ? { deviceLabel } : {})} {...(startAt ? { startFrom: startAt.start, onClearStart: () => setStartAt(undefined) } : {})} />
    </Stack>
  );
  if (!api.graphs) return <Stack padding={4} style={styles.scroll}>{sessionPanel}</Stack>;

  const explorePopover = (
    <Stack direction="vertical" gap={3}>
      <Text type="supporting" color="secondary" aria-label="탐색 대상">{missing || `${deviceLabel} · ${app}`}</Text>
      <NumberInput label="누를 횟수" size="sm" min={1} max={MAX_EXPLORE_STEPS} step={10} isIntegerOnly isWheelEnabled={false} description="이만큼 누르면 멈춰요. 나중에 이어서 할 수 있어요" value={steps} onChange={setSteps} />
      <TextArea label="누르지 않을 버튼" size="sm" rows={6} description="한 줄에 하나씩 적어 주세요. 이름이 똑같은 버튼만 건너뛰어요" value={avoid} onChange={changeAvoid} />
      {avoidList(avoid).length ? null : <Button label="흔한 위험 버튼 넣기" size="sm" variant="ghost" onClick={() => changeAvoid(DEFAULT_AVOID)} />}
      <Text type="supporting" color="secondary">보이는 버튼은 무엇이든 눌러요. 테스트용 계정으로 해 주세요. 화면 그림은 이 컴퓨터에만 저장해요</Text>
      {resume ? <Button label="처음부터 새로 탐색" size="sm" variant="secondary" isDisabled={!!missing} onClick={() => pressStart({ fresh: true })} /> : null}
    </Stack>
  );
  const toolbar = (
    <Stack as="section" aria-label="화면 흐름 도구" direction="horizontal" gap={2} paddingInline={3} paddingBlock={2} vAlign="center" style={styles.bar}>
      <StackItem size="fill">
        {flowing ? (
          <Stack direction="horizontal" gap={2} vAlign="center">
            <Button label="← 전체 흐름으로" size="sm" variant="secondary" onClick={() => { setFlow(undefined); select(undefined); }} />
            <StackItem size="fill"><Text weight="semibold" maxLines={1}>{flowing.title}</Text></StackItem>
          </Stack>
        ) : (
          <DropdownMenu button={{ label: summary ? mapLabel(summary) : graph ? `${graph.app.name ?? graph.app.id ?? '이름 없는 앱'}` : items.length ? '화면 흐름 고르기' : '화면 흐름 열기', size: 'sm', variant: 'ghost', isDisabled: state.running }} menuWidth={320} menuMaxHeight={420}>
            {items.map((g) => <DropdownMenuItem key={g.id} label={mapLabel(g)} description={`화면 ${g.screens}개 · 이동 ${g.moves}개${g.resume?.untried ? ` · 안 눌러 본 버튼 ${g.resume.untried}개` : ''}`} onClick={() => void openMap(g.id)} />)}
            {items.length ? <DropdownMenuDivider /> : null}
            {summary?.grouped ? <DropdownMenuItem label="비슷한 화면 묶기" description={`화면 ${summary.screens}개를 ${summary.grouped}개로 묶은 사본을 만들어요. 지금 것은 그대로 남아요`} onClick={() => void groupCopies(summary.id)} /> : null}
            <DropdownMenuItem label="폴더 열기" description="다른 곳에서 탐색한 결과" onClick={openFolder} />
          </DropdownMenu>
        )}
      </StackItem>
      <Button label={isSessionRunning ? '세션 보기' : '새 세션'} style={styles.keep} size="sm" variant="secondary" isDisabled={isSessionFront && !isSideShut} onClick={() => { if (!isSessionRunning) setStartAt(undefined); front('session'); }} />
      {state.running ? <Button label="탐색 중지" size="sm" variant="secondary" isDisabled={!state.id || state.stopping} onClick={() => void stop()} /> : (
        <ButtonGroup label="탐색">
          <Button label={resume ? '이어서 탐색' : '탐색 시작'} size="sm" variant="primary" isDisabled={!!missing} onClick={() => pressStart()} />
          <Popover label="탐색 설정" content={explorePopover} isOpen={options} onOpenChange={setOptions} alignment="end" width={320}>
            <Button label="탐색 설정" size="sm" variant="primary" isIconOnly icon={<Icon icon={ChevronDownIcon} size="sm" />} />
          </Popover>
        </ButtonGroup>
      )}
    </Stack>
  );
  const nothing = state.running ? <EmptyState title="앱을 켜고 있어요" description="첫 화면을 찾으면 여기에 화면 흐름이 자라요" />
    : items.length ? <EmptyState title="화면 흐름을 골라 주세요" description="왼쪽 위에서 탐색한 앱을 고르거나 폴더를 열 수 있어요" />
      : <EmptyState title="아직 화면 흐름이 없어요" description={missing || '탐색을 시작하면 앱을 돌며 찾은 화면이 여기에 차례로 이어져요'} />;

  return (
    <Layout height="fill"
      content={
        <LayoutContent padding={0}>
          <Stack as="section" aria-label="화면 흐름" direction="vertical" style={styles.fill}>
            {toolbar}
            {maps.problem ? <ProblemBanner problem={maps.problem} onDismiss={maps.dismiss} /> : null}
            <StackItem size="fill" className="studio-map" style={styles.map}>
              {graph && (maps.listed || open) ? (
                // 지도가 바뀌면 처음부터 다시 맞춘다. 자라는 동안은 그대로 둔다
                <ContextMenu label="화면 흐름 메뉴" size="sm" className="studio-map-menu" menuWidth={240} items={menuItems()} onContextMenu={openMenu} onKeyDown={menuKey} data-map-menu="">
                <ScreenMap key={open.id || open.handle} fitRef={fitRef} graph={graph} imageUrl={imageUrl} sharpUrl={sharpUrl} selected={problem === undefined ? selected : nodeOfProblem(graph, problem)} onSelect={select} onSelectProblem={pickProblem} weak={weak}
                  {...(last && 'arrived' in last && last.arrived ? { here: last.arrived } : {})} {...(fresh ? { fresh } : {})} {...(flowing ? { flow: flowing.steps } : {})} />
                </ContextMenu>
              ) : nothing}
            </StackItem>
            {log !== undefined && graph?.problems?.[log] ? <LogSheet title={`${PROBLEM_TEXT[graph.problems[log]!.kind]} · 그 순간의 로그`} app={graph.app.id ?? ''} load={loadLog} onClose={() => setLog(undefined)} /> : null}
            <AlertDialog isOpen={confirming !== undefined} onOpenChange={(o) => { if (!o) setConfirming(undefined); }} title="누르지 않을 버튼이 비어 있어요" description="이대로 시작하면 로그아웃이나 결제 버튼도 누를 수 있어요."
              cancelLabel="돌아가서 채우기" actionLabel="그래도 시작" onAction={() => { if (confirming) void begin(confirming); }} />
          </Stack>
        </LayoutContent>
      }
      end={
        <>
          <ResizeHandle direction="horizontal" hasDivider isReversed isAlwaysVisible={false} resizable={side.props} label="옆 칸 크기 조절" />
          {isSideShut ? <Stack hAlign="center" paddingBlock={2} width="var(--spacing-10)"><Button label="옆 칸 열기" tooltip="옆 칸 열기" size="sm" variant="ghost" onClick={openSide}>‹</Button></Stack> : null}
          {/* 접혀 있어도 도는 세션은 살아 있다 */}
          <LayoutPanel width={side.size} hasDivider={false} padding={4} label="화면 흐름 옆 칸" className="studio-map" style={isSideShut ? styles.hidden : undefined}>
            <Stack direction="vertical" gap={4}>
              {sessionPanel}
              {isSessionFront ? null : graph && hasProblem ? <ProblemDetail key={selected} graph={graph} index={problem!} urls={urls} onClose={() => select(undefined)} onSelect={select} isLogOpen={log === problem} onLog={() => setLog((l) => (l === problem ? undefined : problem))} />
                : graph && screen ? (
                  <ScreenDetail key={screen.id} graph={graph} screen={screen} image={urls[screen.id]} isBusy={isBusy} onClose={() => select(undefined)} onSelect={select} onProblem={pickProblem}
                    noSession={from && !from.ok ? from.reason : undefined} onSession={() => sessionFrom(from)}
                    onExplore={canExplore ? () => pressStart({ only: screen.id }) : undefined} onFlow={flow === screen.id ? undefined : () => showFlow(screen.id)}
                    test={tests?.states[screen.id]} onTrace={openTrace(screen.id)} />
                ) : base === 'explore' ? (
                  <>
                    <Exploring state={state} graph={graph} start={{ screens: before.ids.size, events: before.events, problems: before.problems }} only={before.only} isNew={before.isNew} avoid={avoidList(avoid).length} onClose={() => front('home')} onSelect={select} onProblem={pickProblem} />
                    {state.error ? <ProblemBanner problem={{ title: state.error.saved ? '탐색이 도중에 멈췄어요' : '탐색하지 못했어요', error: state.error.message }} {...(state.error.saved ? {} : { onRetry: () => pressStart(before.isNew ? { fresh: true } : before.only ? { only: before.only } : {}) })} onOpenSettings={onOpenSettings} /> : null}
                  </>
                ) : !graph ? <Text color="secondary">화면 흐름을 열면 다음에 할 일이 여기에 보여요</Text>
                  : isBig ? <WeakOverview graph={graph} weak={weak} filter={filter} onFilter={setFilter} onPick={showFlow} hasTests={!!tests} /> : <Overview graph={graph} onSelect={select} onProblem={pickProblem} />}
            </Stack>
          </LayoutPanel>
        </>
      }
    />
  );
}
