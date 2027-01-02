// Studio 작업 화면(studio 01): 맨 윗줄에 탭과 기기·앱, 왼쪽 기기(접을 수 있다), 가운데 탭의 내용, 오른쪽 Inspector(테스트 탭과 스텝을 고른 트레이스 탭에서만), 맨 아래 한 줄 상태와 펼쳐 보는 로그.
// 탐색과 세션은 지도 탭 안에 있다(MapTab).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Layout, LayoutContent, LayoutPanel, Stack, StackItem } from '@astryxdesign/core/Layout';
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Text } from '@astryxdesign/core/Text';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { AppShell } from '@astryxdesign/core/AppShell';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { DevicePhoneMobileIcon, Squares2X2Icon } from '@heroicons/react/24/outline';
import type { StudioApi, WorkerStatus } from '../../shared/studio-ipc.ts';
import { TAB_IDS, TAB_LABEL, type TabId } from '../../shared/commands.ts';
import { ActivityDot, type Activity } from './activity.tsx';
import { JOBS, LOG_MAX, LogView, StatusBar, type JobId, type LogEntry } from './StatusBar.tsx';
import { useCommands } from './useCommands.ts';
import { Toolbar } from './Toolbar.tsx';
import { DevicePanel } from './DevicePanel.tsx';
import { snapshotIntervalFor, useDeviceInUse, useOpenRequests, useSnapshot, useWindowActivity } from './useSnapshot.ts';
import { usePick } from './usePick.ts';
import type { SelectRequest } from './Toolbar.tsx';
import { Inspector } from './Inspector.tsx';
import type { JudgeTarget } from './SessionPanel.tsx';
import { MapTab } from './MapTab.tsx';
import { useTestResults } from './useMaps.ts';
import { TestsPanel } from './TestsPanel.tsx';
import { ImpactTab } from './ImpactTab.tsx';
import { TraceViewer } from './TraceViewer.tsx';
import { RecordingsPanel } from './RecordingsPanel.tsx';
import type { DevicePlatform } from '@sinclair/protocol';
import type { StudioSnapshot } from '../../shared/studio-ipc.ts';
import { findNode, locatorCandidates } from '../../shared/locators.ts';
import { parseLocatorQuery } from '../../shared/expect-judge.ts';

/** 접힌 패널 자리: 다시 여는 버튼 하나가 들어갈 폭 */
const STRIP_PX = 56;
const styles: Record<string, CSSProperties> = {
  strip: { paddingTop: 'var(--spacing-3)', flexShrink: 0 },
  contentFill: { height: '100%' },
  editorArea: { overflow: 'auto', minHeight: 0 },
  hidden: { display: 'none' },
  footer: { flexShrink: 0 },
};

/**
 * 접힌 패널 자리에 남는 띠. 접으면 경계선만 남아 되돌릴 곳이 보이지 않았다(더블클릭 한 번에 접힌다).
 * LayoutPanel 로 두면 옆의 ResizeHandle 이 접힌 패널로 보고 inert 로 만들어 누를 수 없다.
 */
function PanelStrip({ label, caption, icon, onOpen }: { label: string; caption: string; icon: typeof DevicePhoneMobileIcon; onOpen: () => void }) {
  return (
    <Stack direction="vertical" gap={1} hAlign="center" width={STRIP_PX} style={styles.strip}>
      <IconButton label={label} tooltip={label} size="sm" variant="secondary" icon={<Icon icon={icon} size="sm" />} onClick={onOpen} />
      <Text type="supporting" color="secondary">{caption}</Text>
    </Stack>
  );
}

/** 작업 프로세스 상태를 읽고 바뀔 때마다 갱신 */
function useWorkerStatus(api: StudioApi): WorkerStatus {
  const [status, setStatus] = useState<WorkerStatus>({ state: 'starting' });
  useEffect(() => {
    let alive = true;
    void api.getWorkerStatus().then((s) => { if (alive) setStatus(s); });
    const off = api.onWorkerStatus((s) => { if (alive) setStatus(s); });
    return () => { alive = false; off(); };
  }, [api]);
  return status;
}

const JOB_IDS = Object.keys(JOBS) as JobId[];
/** 하는 일들(탭의 점, 아래 상태 줄)과 있었던 일(로그). 끝난 일의 점은 그 탭을 열면 사라진다 */
function useActivities(openTab: TabId) {
  const [activities, setActivities] = useState<Partial<Record<JobId, Activity>>>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const reports = useMemo(() => {
    const last: Partial<Record<JobId, string | undefined>> = {};
    const reportOf = (job: JobId) => (a: Activity | undefined): void => {
      setActivities((s) => ({ ...s, [job]: a }));
      const key = a && `${a.state} ${a.text}`;
      if (a && key !== last[job]) setLog((l) => [...l, { n: (l.at(-1)?.n ?? 0) + 1, at: new Date().toTimeString().slice(0, 8), job, activity: a }].slice(-LOG_MAX));
      last[job] = key;
    };
    return { explore: reportOf('explore'), session: reportOf('session'), tests: reportOf('tests'), impact: reportOf('impact'), recordings: reportOf('recordings') };
  }, []);
  const [seen, setSeen] = useState<Partial<Record<JobId, Activity>>>({});
  useEffect(() => { setSeen((s) => ({ ...s, ...Object.fromEntries(JOB_IDS.flatMap((job) => (JOBS[job].tab === openTab && activities[job] ? [[job, activities[job]]] : []))) })); }, [openTab, activities]);
  const isLive = (a: Activity | undefined): boolean => a?.state === 'running' || a?.state === 'paused';
  // 멈춘 일(사람을 기다린다), 도는 일, 아직 안 본 끝난 일 순서
  const all = JOB_IDS.flatMap((job) => { const activity = activities[job]; return activity && (isLive(activity) || seen[job] !== activity) ? [{ job, activity }] : []; });
  const first = (among: typeof all) => among.find((x) => x.activity.state === 'paused') ?? among.find((x) => x.activity.state === 'running') ?? among[0];
  const dotOf = (tab: TabId): Activity | undefined => first(all.filter((x) => JOBS[x.job].tab === tab))?.activity;
  return { reports, log, dotOf, current: first(all) };
}

export function Workspace({ api }: { api: StudioApi }) {
  const worker = useWorkerStatus(api);
  const [centerTab, setCenterTab] = useState<TabId>('map');
  const { reports, log, dotOf, current } = useActivities(centerTab);
  // 알림의 '설정 열기': 설정 창은 툴바가 갖고 있다
  const [testRequest, setTestRequest] = useState<{ file: string; nonce: number }>();
  const [settingsRequest, setSettingsRequest] = useState(0);
  const openSettings = useCallback(() => setSettingsRequest((n) => n + 1), []);
  const [logOpen, setLogOpen] = useState(false);
  const tabShown: Record<TabId, boolean> = { map: true, impact: !!api.impact && !!api.graphs, tests: !!api.tests, trace: !!api.trace, recordings: !!api.recordings };
  const go = (t: TabId): void => { if (tabShown[t]) setCenterTab(t); };
  useCommands(api, true, Object.fromEntries(TAB_IDS.map((t) => [`tab:${t}`, () => go(t)])));
  // 고른 기기·앱(기기 화면·세션이 쓴다). 화면 폴링은 여기서 한 번 — Device 패널과 Inspector 가 같은 스냅샷을 본다
  const [deviceId, setDeviceId] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [platform, setPlatform] = useState<DevicePlatform>();
  const [appId, setAppId] = useState('');
  // 세션 중에는 화면 폴링을 멈추고 턴마다 한 번만 받는다(기기를 에이전트에게 양보)
  const [sessionBusy, setSessionBusy] = useState(false);
  // Studio 실행(studio-2 04)도 같은 기기를 쓰므로 그 동안 폴링을 멈춘다(실기에서 기기 줄을 다투면 수십 배 느려졌다)
  const [runBusy, setRunBusy] = useState(false);
  // 변경 영향 탭에서 돌리는 화면별 테스트도 같다
  const [impactBusy, setImpactBusy] = useState(false);
  // 녹화 재생(recording-edit 04)도 기기를 쓴다: 그동안 스냅샷 폴링을 멈춘다(같은 엔진·기기 줄을 다투지 않게)
  const [replayBusy, setReplayBusy] = useState(false);
  // 탐색(studio-graph)도 기기를 혼자 쓴다
  const [exploreBusy, setExploreBusy] = useState(false);
  const testResults = useTestResults();
  /** 테스트 탭에서 '지도에서 보기' */
  const [mapRequest, setMapRequest] = useState<{ graphId: string; screen: string; nonce: number }>();
  const showOnMap = (graphId: string, screen: string): void => { setMapRequest({ graphId, screen, nonce: Date.now() }); setCenterTab('map'); };
  const deviceBusy = sessionBusy || runBusy || impactBusy || replayBusy || exploreBusy;
  // Trace Viewer(06): 연 실행과 고른 스텝의 화면·트리 — 트레이스 탭에서는 Inspector 가 이 트리를 보인다(기기 화면은 라이브 그대로)
  const [traceRunId, setTraceRunId] = useState<string | undefined>();
  const openTrace = (r: string): void => { setTraceRunId(r); setCenterTab('trace'); };
  const [traceView, setTraceView] = useState<StudioSnapshot | undefined>();
  // 보지 않는 Studio 는 기기를 양보한다: 포커스 0.5초, 보이기만 3초, 가려지면 멈춤(돌아오면 곧바로 한 번)
  const activity = useWindowActivity();
  // 데몬의 Run 이 이 기기를 쓰는 중이면 화면을 10초마다만 받고 세션을 막는다(같은 기기 줄 경합)
  const deviceInUse = useDeviceInUse(api, deviceId);
  // 실시간 화면(live-stream 04)이 돌면 트리만 느리게
  const [liveOn, setLiveOn] = useState(false);
  const interval = snapshotIntervalFor(activity, deviceInUse, liveOn);
  const screen = useSnapshot(api, deviceId, { paused: deviceBusy || interval === undefined, ...(interval ? { intervalMs: interval } : {}) });
  const refreshScreen = screen.refresh;
  const onTurn = useCallback(() => refreshScreen(), [refreshScreen]);
  // 고른 요소: 기기의 지금 화면에서 고른 것과 트레이스의 지난 트리에서 고른 것은 따로다(번호가 겹쳐 지난 것이 기기 화면에 그려졌다)
  const onDevice = usePick(screen.snapshot), onTrace = usePick(traceView);
  const isTaken = deviceBusy || deviceInUse, clearPick = onDevice.clear;
  useEffect(() => { if (isTaken) clearPick(); }, [isTaken, clearPick]);
  /** 세션 칸의 '지금 화면 확인하기' 가 열려 있다 */
  const [isChecking, setIsChecking] = useState(false);
  // Console → Studio 열기 요청(studio-console 06): 그 기기를 고르고 목표·앱을 채운다(실행은 사람이)
  const [selectRequest, setSelectRequest] = useState<SelectRequest>();
  const [goalRequest, setGoalRequest] = useState<{ goal: string; label: string; nonce: number }>();
  useOpenRequests(api, (r) => {
    const nonce = Date.now();
    setSelectRequest({ deviceId: r.deviceId, ...(r.app ? { app: r.app } : {}), nonce });
    setCenterTab('map');
    setGoalRequest({ goal: r.goal ?? '', label: [r.from?.testId, r.from?.cycleId].filter(Boolean).join(' · ') || '케이스', nonce });
  });
  // 요소 판정 대상(studio 09): 고른 노드의, 지금 화면에서 하나로 정해지는 첫 locator 후보. 없으면 요소 판정을 할 수 없다
  const target = useMemo((): JudgeTarget | undefined => {
    const root = screen.snapshot?.root;
    const node = root && onDevice.ref ? findNode(root, onDevice.ref) : undefined;
    const c = root && node ? locatorCandidates(root, node).find((x) => x.count === 1) : undefined;
    const query = c ? parseLocatorQuery(c.query) : undefined; // 후보 질의는 문자열 값만이라 늘 통과한다
    if (!node || !c || !query) return undefined;
    const secure = !!node.states?.secure;
    return { query, code: c.code, ...(node.text && !secure ? { text: node.text } : {}), ...(node.value !== undefined && !secure ? { value: node.value } : {}) };
  }, [screen.snapshot, onDevice.ref]);

  // 기기 화면은 세로로 길다. 폰 하나가 다 보이는 폭이면 되고 나머지는 지도가 쓴다. Inspector 는 트리·속성이 읽힐 만큼
  const startPanel = useResizable({ defaultSize: 300, minSize: 240, maxSize: 560, collapsible: true, collapsedSize: 50 });
  const endPanel = useResizable({ defaultSize: 360, minSize: 220, maxSize: 560, collapsible: true, collapsedSize: 50 });
  const isNarrow = useMediaQuery('(max-width: 768px)');
  // Inspector(화면 트리·속성)는 테스트를 쓸 때 요소를 고르는 곳이라 테스트 탭에서만 보인다. 트레이스 탭은 기록된 트리를 볼 다른 곳이 없어,
  // 트리가 남은 스텝을 골랐을 때만 그 트리를 보인다(못 찾은 이유 확인). 나머지 탭은 그 폭을 쓴다
  const inspected = centerTab === 'trace' ? traceView : screen.snapshot;
  const showInspector = !isNarrow && (centerTab === 'tests' || (centerTab === 'trace' && !!traceView));
  const inspectedPick = centerTab === 'trace' ? onTrace : onDevice;
  // 기기 화면을 누르면서 고르는 것은 고른 요소를 보는 곳(트리, 요소 확인)이 열려 있을 때만. 그 밖에는 기기를 쓰려고 누른 것이다
  const canPick = !isTaken && ((centerTab === 'tests' && showInspector && !endPanel.isCollapsed) || (centerTab === 'map' && isChecking));

  // AppShell 이 뷰포트(100dvh)를 채우고, 그 안의 ide 레이아웃이 height fill 로 남은 높이를 채운다(루트에 높이가 없으면 내용만큼만 자란다)
  return (
    <AppShell height="fill" contentPadding={0} variant="section" mobileNav={false}
      topNav={<Toolbar api={api} tabs={
        <TabList value={centerTab} onChange={(t) => go(t as TabId)} size="sm">
          {TAB_IDS.filter((t) => tabShown[t]).map((t) => { const a = dotOf(t); return <Tab key={t} label={TAB_LABEL[t]} value={t} {...(a ? { endContent: <ActivityDot state={a.state} /> } : {})} />; })}
        </TabList>
      } onDeviceChange={(id, label, p) => { setDeviceId(id); setDeviceLabel(label ?? ''); setPlatform(p); }} onAppChange={setAppId} settingsRequest={settingsRequest} {...(selectRequest ? { selectRequest } : {})} />}>
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0}>
          <Layout
            height="fill"
            start={isNarrow ? undefined : (
              <>
                {startPanel.isCollapsed ? <PanelStrip label="기기 패널 열기" caption="기기" icon={DevicePhoneMobileIcon} onOpen={startPanel.expand} /> : (
                  <LayoutPanel width={startPanel.size} hasDivider={false} padding={0}>
                    <DevicePanel api={api} deviceId={deviceId} deviceLabel={deviceLabel} platform={platform} {...(screen.snapshot ? { snapshot: screen.snapshot } : {})} {...(screen.error ? { error: screen.error } : {})} onInput={screen.refresh} {...(onDevice.ref ? { selectedRef: onDevice.ref } : {})} {...(canPick ? { onSelectNode: onDevice.pick } : {})} onLeave={clearPick} usedBy={sessionBusy ? 'session' : runBusy || impactBusy ? 'tests' : replayBusy ? 'recordings' : exploreBusy ? 'explore' : undefined} inUse={deviceInUse} onLiveChange={setLiveOn} onCollapse={startPanel.collapse} />
                  </LayoutPanel>
                )}
                <ResizeHandle direction="horizontal" hasDivider isAlwaysVisible={false} resizable={startPanel.props} label="기기 패널 크기 조절" />
              </>
            )}
            content={
              <LayoutContent padding={0}>
                <Layout
                  height="fill"
                  content={
                    <LayoutContent padding={0}>
                      <Stack direction="vertical" style={styles.contentFill}>
                        {/* 탭을 바꿔도 세션(진행 중일 수 있음)·편집 중인 파일은 살아 있게 감추기만 한다 */}
                        {api.tests ? (
                          <StackItem size="fill" style={centerTab === 'tests' ? styles.editorArea : styles.hidden}>
                            <TestsPanel api={api} active={centerTab === 'tests'} deviceId={deviceId} onBusyChange={setRunBusy} onActivity={reports.tests} onResults={testResults.add} {...(api.graphs ? { onShowOnMap: showOnMap } : {})} openRequest={testRequest} onOpenSettings={openSettings} onOpenTrace={openTrace} />
                          </StackItem>
                        ) : null}
                        {tabShown.impact ? (
                          <StackItem size="fill" style={centerTab === 'impact' ? styles.editorArea : styles.hidden}>
                            <ImpactTab api={api} active={centerTab === 'impact'} deviceId={deviceId} deviceLabel={deviceLabel} appId={appId} isDeviceBusy={deviceInUse || sessionBusy || runBusy || replayBusy || exploreBusy} onBusyChange={setImpactBusy} onActivity={reports.impact}
                              onResults={testResults.add} onShowOnMap={showOnMap} onOpenTrace={openTrace} onOpenSettings={openSettings} />
                          </StackItem>
                        ) : null}
                        {api.trace ? (
                          <StackItem size="fill" style={centerTab === 'trace' ? styles.editorArea : styles.hidden}>
                            <TraceViewer api={api} runId={traceRunId} onStepView={setTraceView} />
                          </StackItem>
                        ) : null}
                        {api.recordings ? (
                          <StackItem size="fill" style={centerTab === 'recordings' ? styles.editorArea : styles.hidden}>
                            <RecordingsPanel api={api} active={centerTab === 'recordings'} deviceId={deviceId} appId={appId} onBusyChange={setReplayBusy} onActivity={reports.recordings} onOpenSettings={openSettings} />
                          </StackItem>
                        ) : null}
                        <StackItem size="fill" style={centerTab === 'map' ? styles.editorArea : styles.hidden}>
                          <MapTab api={api} active={centerTab === 'map'} deviceId={deviceId} deviceLabel={deviceLabel} appId={appId} deviceInUse={deviceInUse} isDeviceBusy={runBusy || impactBusy || replayBusy} onExploreBusy={setExploreBusy} onExploreActivity={reports.explore}
                            onOpenSettings={openSettings} onOpenTrace={openTrace} results={testResults.results} openRequest={mapRequest} isSessionRunning={sessionBusy} onChecking={setIsChecking}
                            session={{ onBusyChange: setSessionBusy, onActivity: reports.session, onOpenTest: (file) => { setTestRequest({ file, nonce: Date.now() }); go('tests'); }, onTurn, ...(goalRequest ? { goalRequest } : {}), ...(target ? { target } : {}) }} />
                        </StackItem>
                      </Stack>
                    </LayoutContent>
                  }
                  end={!showInspector ? undefined : (
                    <>
                      <ResizeHandle direction="horizontal" hasDivider isReversed isAlwaysVisible={false} resizable={endPanel.props} label="Inspector 크기 조절" />
                      {endPanel.isCollapsed ? <PanelStrip label="화면 트리 패널 열기" caption="트리" icon={Squares2X2Icon} onOpen={endPanel.expand} /> : (
                        <LayoutPanel width={endPanel.size} hasDivider={false} padding={4}>
                          <Inspector snapshot={inspected} selectedRef={inspectedPick.ref} onSelect={inspectedPick.pick} />
                        </LayoutPanel>
                      )}
                    </>
                  )}
                />
              </LayoutContent>
            }
          />
        </LayoutContent>
      }
      footer={
        <Stack direction="vertical" style={styles.footer}>
          {logOpen ? <LogView entries={log} worker={worker} /> : null}
          <StatusBar deviceLabel={deviceLabel} worker={worker} current={current} activeTab={centerTab} onGo={go} isLogOpen={logOpen} onToggleLog={() => setLogOpen((o) => !o)} />
        </Stack>
      }
    />
    </AppShell>
  );
}
