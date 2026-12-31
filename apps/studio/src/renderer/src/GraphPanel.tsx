// 그래프 탭(studio-graph 04): 탐색한 화면 그래프를 지도로. 목록에서 고르거나 CLI 가 만든 폴더를 연다. 지도는 Console 과 같은 부품(@sinclair/ui)이고, 여기서는 이 컴퓨터의 파일에서 읽어 준다.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ScreenGraphView } from '@sinclair/ui';
import { pathTo, restartScreen } from '@sinclair/screen-graph/path';
import '@sinclair/ui/screen-graph.css';
import './graph-panel.css';
import type { GraphScreen } from '@sinclair/protocol';
import type { GraphLoad, GraphSummaryView, StudioApi } from '../../shared/studio-ipc.ts';
import { ProblemBanner, type Problem } from './problem.tsx';
import { whenText } from './labels.ts';
import { avoidList, remembered } from './ExplorePanel.tsx';

export const graphLabel = (g: GraphSummaryView): string => `${g.app} · 화면 ${g.screens}개 · ${whenText(g.at)}`;
/** 그림을 한꺼번에 읽지 않는다(하나가 수 MB) */
const SHOTS_AT_ONCE = 4;

/** 연 그래프의 화면 그림을 하나씩 받아 주소로. 다른 그래프를 열면 앞의 것을 놓는다 */
function useShots(api: StudioApi, open: GraphLoad | undefined): Readonly<Record<string, string>> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    setUrls({});
    if (!open) return;
    let alive = true;
    const made: string[] = [];
    const waiting = open.graph.screens.filter((s) => s.screenshot).map((s) => s.id);
    const work = async (): Promise<void> => {
      for (let id = waiting.shift(); id !== undefined && alive; id = waiting.shift()) {
        const shot = await api.graphs!.shot(open.handle, id).catch(() => null); // 못 읽은 그림은 '그림 없음'
        if (!shot || !alive) continue;
        const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0))], { type: shot.type }));
        made.push(url);
        setUrls((u) => ({ ...u, [id]: url }));
      }
    };
    void Promise.all(Array.from({ length: SHOTS_AT_ONCE }, work));
    return () => { alive = false; for (const u of made) URL.revokeObjectURL(u); };
  }, [api, open]);
  return urls;
}

/** '여기서 세션 시작' 이 세션 탭에 넘기는 것 */
export interface SessionStart { handle: string; screen: string; title: string; appName: string; /** 가는 길에 누를 것의 이름, 순서대로. 필요할 때만 하는 준비는 뺀다 */ route: string[]; avoid: string[] }

/** openRequest: 탐색 탭의 '그래프 보기'. nonce 가 바뀔 때마다 그 그래프를 다시 연다(탐색이 더 나아갔을 수 있다) */
export function GraphPanel({ api, active, openRequest, onStartSession }: { api: StudioApi; active: boolean; openRequest?: { id: string; nonce: number } | undefined; /** 고른 화면에서 세션 시작(studio-graph 06). 없으면 버튼이 없다 */ onStartSession?: (s: SessionStart) => void }) {
  const graphs = api.graphs!;
  const [items, setItems] = useState<GraphSummaryView[]>([]);
  const [picked, setPicked] = useState('');
  const [open, setOpen] = useState<GraphLoad>();
  const [selected, setSelected] = useState<string>();
  const [problem, setProblem] = useState<Problem>();
  /** 늦게 온 앞의 답이 나중에 고른 것을 덮지 않게 */
  const turn = useRef(0);

  // 탭이 보일 때마다 다시 읽는다(그 사이 끝난 탐색)
  useEffect(() => { if (active) void graphs.list().then(setItems, (e: unknown) => setProblem({ title: '탐색한 그래프 목록을 읽지 못했어요', error: e })); }, [graphs, active, openRequest?.nonce]);
  const show = useCallback(async (id: string, load: () => Promise<GraphLoad | null>): Promise<void> => {
    const mine = ++turn.current;
    setProblem(undefined);
    try {
      const g = await load();
      if (!g || mine !== turn.current) return;
      setOpen(g); setPicked(id); setSelected(undefined);
    } catch (e) { if (mine === turn.current) setProblem({ title: '그래프를 열지 못했어요', error: e }); }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (openRequest) void show(openRequest.id, () => graphs.load(openRequest.id)); }, [openRequest?.nonce]);

  const urls = useShots(api, open);
  // 처음 그릴 때 자리를 잡으므로 탭이 보일 때 그리기 시작하고, 그 뒤로는 감추기만 한다(끌어 놓은 카드와 확대가 남게)
  const drawn = useRef<GraphLoad>(undefined);
  if (active) drawn.current = open;
  const imageUrl = useCallback((s: GraphScreen) => urls[s.id], [urls]);
  const loadLog = useCallback((problem: number) => (open ? graphs.log(open.handle, problem) : Promise.resolve(null)), [graphs, open]);
  const startHere = (s: GraphScreen): ReactNode => {
    if (!open || !onStartSession) return null;
    const { app } = open.graph;
    const avoid = avoidList(remembered(app.id ?? '')); // 탐색 탭에 적어 둔 것은 가는 길에도 누르지 않는다
    const found = app.id ? pathTo(open.graph, s.id, { from: restartScreen(open.graph), avoid }) : { ok: false as const, reason: '그래프에 앱 id가 없어요' };
    return (
      <Stack direction="vertical" gap={1}>
        <Button label="여기서 세션 시작" size="sm" variant="primary" isDisabled={!found.ok}
          onClick={() => { if (found.ok) onStartSession({ handle: open.handle, screen: s.id, title: s.title || s.id, appName: app.name ?? app.id!, route: found.path.steps.filter((x) => x.tool !== 'scrollIntoView' && x.setup !== 'ready').map((x) => x.label), avoid }); }} />
        {found.ok ? null : <Text type="supporting" color="secondary">여기서는 시작할 수 없어요: {found.reason}</Text>}
      </Stack>
    );
  };
  return (
    <Stack as="section" aria-label="그래프" direction="vertical" gap={0} height="100%">
      <Stack direction="horizontal" gap={2} padding={2}>
        <StackItem size="fill">
          <Selector label="탐색한 그래프" isLabelHidden size="sm" variant="secondary" placeholder={items.length ? '탐색한 그래프 고르기' : '탐색한 그래프가 없어요'}
            options={items.map((g) => ({ value: g.id, label: graphLabel(g) }))} value={picked} onChange={(id) => { if (id) void show(id, () => graphs.load(id)); }} isDisabled={!items.length} />
        </StackItem>
        <Button label="폴더 열기" size="sm" variant="secondary" onClick={() => void show('', () => graphs.openDir())} />
      </Stack>
      {problem ? <ProblemBanner problem={problem} /> : null}
      <StackItem size="fill">
        {!open ? <EmptyState title="그래프를 골라 주세요" description="탐색 탭에서 앱을 돌면 여기에 쌓여요. 다른 곳에서 탐색한 결과 폴더도 열 수 있어요" />
          : drawn.current === open ? <Stack className="studio-graph"><ScreenGraphView graph={open.graph} imageUrl={imageUrl} selected={selected} onSelect={setSelected} renderActions={startHere} loadLog={loadLog} /></Stack> : null}
      </StackItem>
    </Stack>
  );
}
